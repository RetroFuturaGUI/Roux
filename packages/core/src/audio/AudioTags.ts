import { open } from "node:fs/promises";
import type { AudioCodecLicense, AudioInfo } from "@retrofuturagui/roux-protocol";

//What the audio readers share: reading a file anywhere in it, the tags formats borrow from each other (ID3v2, Vorbis
//comments, FLAC's metadata blocks) and embedded pictures

//Reads pieces of an audio file wherever its headers point. A piece past the end comes back short
export interface AudioBytes
{
    readonly size: number;
    read(offset: number, length: number): Promise<Buffer>;
}

//What a reader finds in a file, before the project's build is asked whether it plays it
export type AudioHeader = Omit<AudioInfo, "plays" | "playNote" | "consoles" | "isOnlyForConsoles"> &
{
    isModule: boolean; //a tracker module, played through libopenmpt rather than a codec
    problem: string;   //why the library can't decode it in any build: "Encrypted…". "" when it can
};

//Upper-case names: TITLE, ARTIST, ALBUM, ENCODER, LOOPSTART
export type AudioTags = Map<string, string>;

const maximumCoverBytes = 2 * 1024 * 1024; //a bigger picture isn't sent to the page
export const maximumTagBytes = 16 * 1024 * 1024; //a tag holding more is read only this far

export async function withFileBytes<T>(file: string, use: (bytes: AudioBytes) => Promise<T>): Promise<T>
{
    const handle = await open(file, "r");

    try
    {
        const size = (await handle.stat()).size;

        return await use(
        {
            size: size,
            read: async (offset, length) =>
            {
                const buffer = Buffer.alloc(Math.max(0, Math.min(length, size - offset)));
                const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
                return buffer.subarray(0, bytesRead);
            }
        });
    }
    finally
    {
        await handle.close();
    }
}

export function bufferBytes(buffer: Buffer): AudioBytes
{
    return { size: buffer.length, read: async (offset, length) => buffer.subarray(offset, offset + length) };
}

export function emptyHeader(format: string, codec: string, codecLicense: AudioCodecLicense): AudioHeader
{
    return {
        format: format,
        codec: codec,
        codecLicense: codecLicense,
        seconds: 0,
        isEstimate: false,
        sampleRate: 0,
        channels: 0,
        bitsPerSample: 0,
        bitRate: 0,
        title: "",
        artist: "",
        album: "",
        loop: null,
        cover: "",
        details: [],
        previewType: "",
        isModule: false,
        problem: ""
    };
}

//Adds a line to the header's details, unless it has no value
export function addDetail(header: AudioHeader, name: string, value: string | number): void
{
    if ("" !== value && 0 !== value)
        header.details.push({ name: name, value: String(value) });
}

//Takes the title, artist and album where the header has none yet, and the loop the tags mark, as the library reads them
export function applyTags(header: AudioHeader, tags: AudioTags): void
{
    header.title ||= tags.get("TITLE") ?? "";
    header.artist ||= tags.get("ARTIST") ?? "";
    header.album ||= tags.get("ALBUM") ?? "";
    addDetail(header, "Encoder", tags.get("ENCODER") ?? "");
    header.loop ??= loopTags(tags);
}

//LOOPSTART with LOOPLENGTH or LOOPEND, in samples, as games tag Vorbis and Opus files
function loopTags(tags: AudioTags): AudioHeader["loop"]
{
    const number = (...names: string[]) =>
    {
        const value = names.map(name => tags.get(name)?.trim()).find(value => value && /^\d+$/.test(value));
        return undefined === value ? undefined : Number(value);
    };

    const start = number("LOOPSTART", "LOOP_START");

    if (undefined === start)
        return null;

    const length = number("LOOPLENGTH", "LOOP_LENGTH");

    if (undefined !== length)
        return { start: start, end: start + length, source: "LOOPSTART/LOOPLENGTH tags" };

    const end = number("LOOPEND", "LOOP_END");
    return undefined === end ? null : { start: start, end: end, source: "LOOPSTART/LOOPEND tags" };
}

//The picture as a data: URL, its type told by its own signature. "" for one the page can't show or too big to send
export function pictureUrl(bytes: Buffer): string
{
    const signatures: readonly (readonly [readonly number[], string])[] =
    [
        [[0xFF, 0xD8, 0xFF], "image/jpeg"],
        [[0x89, 0x50, 0x4E, 0x47], "image/png"],
        [[0x47, 0x49, 0x46, 0x38], "image/gif"],
        [[0x42, 0x4D], "image/bmp"]
    ];

    const isWebP = "RIFF" === bytes.toString("latin1", 0, 4) && "WEBP" === bytes.toString("latin1", 8, 12);
    const type = isWebP ? "image/webp" : signatures.find(([signature]) => signature.every((byte, index) => byte === bytes[index]))?.[1];

    if (!type || maximumCoverBytes < bytes.length)
        return "";

    return "data:" + type + ";base64," + bytes.toString("base64");
}

//Text up to its first zero byte, without trailing spaces. A tracker module's or an ID3v1 tag's fixed-size fields
export function fixedText(bytes: Buffer, start: number, end: number): string
{
    const field = bytes.subarray(start, end);
    const zero = field.indexOf(0);
    return field.toString("latin1", 0, 0 > zero ? field.length : zero).trimEnd();
}

//The size of the ID3v2 tag the bytes start with, its header and footer included. 0 without one
export function id3v2Size(header: Buffer): number
{
    if (10 > header.length || "ID3" !== header.toString("latin1", 0, 3))
        return 0;

    return 10 + syncsafe(header, 6) + (0 !== (header.readUInt8(5) & 0x10) ? 10 : 0);
}

const id3Names: Readonly<Record<string, string>> =
{
    TIT2: "TITLE", TT2: "TITLE",
    TPE1: "ARTIST", TP1: "ARTIST",
    TALB: "ALBUM", TAL: "ALBUM",
    TSSE: "ENCODER", TSS: "ENCODER"
};

//An ID3v2 tag's text frames by name, user-defined ones (TXXX) by their description, and its first picture
export function readId3v2(tag: Buffer): { tags: AudioTags; cover: string; version: number }
{
    const major = tag.readUInt8(3);
    const flags = tag.readUInt8(5);
    let body = tag.subarray(10, Math.min(tag.length, 10 + syncsafe(tag, 6)));

    //Versions before 4 escape the whole tag. 4 escapes frame by frame, which the frame's flags say
    if (4 > major && 0 !== (flags & 0x80))
        body = removeUnsynchronisation(body);

    const isShort = 2 === major;
    const headerLength = isShort ? 6 : 10;
    let at = 0 !== (flags & 0x40) ? (3 === major ? 4 + body.readUInt32BE(0) : 4 === major ? syncsafe(body, 0) : 0) : 0;
    const tags: AudioTags = new Map();
    let cover = "";

    while (at + headerLength <= body.length)
    {
        const id = body.toString("latin1", at, at + (isShort ? 3 : 4));

        //Padding, or a frame this tag got wrong
        if (!/^[A-Z0-9]{3,4}$/.test(id))
            break;

        const size = isShort ? body.readUIntBE(at + 3, 3) : 4 === major ? syncsafe(body, at + 4) : body.readUInt32BE(at + 4);
        const frameFlags = isShort ? 0 : body.readUInt8(at + 9);
        let frame = body.subarray(at + headerLength, at + headerLength + size);
        at += headerLength + size;

        if (4 === major && 0 !== (frameFlags & 0x02))
            frame = removeUnsynchronisation(frame);

        if (4 === major && 0 !== (frameFlags & 0x01))
            frame = frame.subarray(4); //the data length indicator

        const isPacked = 4 === major ? 0 !== (frameFlags & 0x0C) : 0 !== (frameFlags & 0xC0); //compressed or encrypted

        if (isPacked || 0 === frame.length)
            continue;

        const name = id3Names[id];

        if (name)
            tags.set(name, id3Strings(frame)[0] ?? "");
        else if ("TXXX" === id || "TXX" === id)
        {
            const [description, value] = id3Strings(frame);

            if (description)
                tags.set(description.toUpperCase(), value ?? "");
        }
        else if (("APIC" === id || "PIC" === id) && !cover)
            cover = pictureUrl(id3Picture(frame, "PIC" === id));
    }

    return { tags: tags, cover: cover, version: major };
}

//ID3v1's title, artist and album from a file's last 128 bytes. Empty when there is none
export function readId3v1(tail: Buffer): AudioTags
{
    const tags: AudioTags = new Map();

    if (128 !== tail.length || "TAG" !== tail.toString("latin1", 0, 3))
        return tags;

    tags.set("TITLE", fixedText(tail, 3, 33));
    tags.set("ARTIST", fixedText(tail, 33, 63));
    tags.set("ALBUM", fixedText(tail, 63, 93));
    return tags;
}

//A text frame's strings. Its encoding byte, then strings ended by a zero (two for UTF-16)
function id3Strings(frame: Buffer): string[]
{
    const encoding = frame.readUInt8(0);
    const isWide = 1 === encoding || 2 === encoding;
    const strings: string[] = [];
    let start = 1;

    for (let at = 1; at < frame.length; at += isWide ? 2 : 1)
    {
        if (0 === frame[at] && (!isWide || 0 === frame[at + 1]))
        {
            strings.push(id3Text(frame.subarray(start, at), encoding));
            start = at + (isWide ? 2 : 1);
        }
    }

    if (start < frame.length)
        strings.push(id3Text(frame.subarray(start), encoding));

    return strings;
}

//0 Latin-1, 1 UTF-16 with a byte order mark, 2 UTF-16 big-endian, 3 UTF-8
function id3Text(bytes: Buffer, encoding: number): string
{
    if (3 === encoding)
        return bytes.toString("utf8");

    if (0 === encoding)
        return bytes.toString("latin1");

    const isBigEndian = 2 === encoding || (0xFE === bytes[0] && 0xFF === bytes[1]);
    const text = bytes.subarray(1 === encoding && (0xFE === bytes[0] || 0xFF === bytes[0]) ? 2 : 0);
    return isBigEndian ? Buffer.from(text).swap16().toString("utf16le") : text.toString("utf16le");
}

//The image of an APIC frame: encoding, MIME type, picture type, description, then the image. Version 2's PIC has a
//three-letter format in place of the MIME type
function id3Picture(frame: Buffer, isShort: boolean): Buffer
{
    const encoding = frame.readUInt8(0);
    let at = isShort ? 4 : frame.indexOf(0, 1) + 1;
    at += 1; //the picture type

    if (1 === encoding || 2 === encoding)
    {
        while (at + 1 < frame.length && (0 !== frame[at] || 0 !== frame[at + 1]))
            at += 2;

        at += 2;
    }
    else
        at = frame.indexOf(0, at) + 1;

    return 0 < at ? frame.subarray(at) : Buffer.alloc(0);
}

function syncsafe(bytes: Buffer, at: number): number
{
    return (bytes.readUInt8(at) & 0x7F) << 21 | (bytes.readUInt8(at + 1) & 0x7F) << 14 | (bytes.readUInt8(at + 2) & 0x7F) << 7 | (bytes.readUInt8(at + 3) & 0x7F);
}

//FF 00 back to FF
function removeUnsynchronisation(bytes: Buffer): Buffer
{
    const result: number[] = [];

    for (let at = 0; at < bytes.length; ++at)
    {
        result.push(bytes[at]!);

        if (0xFF === bytes[at] && 0x00 === bytes[at + 1])
            ++at;
    }

    return Buffer.from(result);
}

//A Vorbis comment block, as Vorbis, Opus and FLAC carry it. The vendor, then KEY=value strings. A picture comes as
//METADATA_BLOCK_PICTURE (a FLAC picture block in base64)
export function readVorbisComments(bytes: Buffer, at: number): { vendor: string; tags: AudioTags; cover: string }
{
    const vendorLength = bytes.readUInt32LE(at);
    const vendor = bytes.toString("utf8", at + 4, at + 4 + vendorLength);
    let offset = at + 4 + vendorLength;
    const count = bytes.readUInt32LE(offset);
    offset += 4;
    const tags: AudioTags = new Map();
    let cover = "";

    for (let index = 0; index < count && offset + 4 <= bytes.length; ++index)
    {
        const length = bytes.readUInt32LE(offset);
        const comment = bytes.toString("utf8", offset + 4, offset + 4 + length);
        offset += 4 + length;
        const equals = comment.indexOf("=");

        if (0 >= equals)
            continue;

        const key = comment.slice(0, equals).toUpperCase();
        const value = comment.slice(equals + 1);

        if ("METADATA_BLOCK_PICTURE" === key)
            cover ||= flacPicture(Buffer.from(value, "base64"));
        else if ("COVERART" === key)
            cover ||= pictureUrl(Buffer.from(value, "base64"));
        else if (!tags.has(key))
            tags.set(key, value);
    }

    return { vendor: vendor, tags: tags, cover: cover };
}

//A FLAC PICTURE block's image. Its type, MIME type, description and size come first
export function flacPicture(block: Buffer): string
{
    let at = 4;
    at += 4 + block.readUInt32BE(at);
    at += 4 + block.readUInt32BE(at);
    at += 16;
    const length = block.readUInt32BE(at);
    return pictureUrl(block.subarray(at + 4, at + 4 + length));
}

//FLAC's STREAMINFO block, in native FLAC and in Ogg.
export function applyStreamInfo(header: AudioHeader, block: Buffer): void
{
    header.sampleRate = block.readUInt32BE(10) >>> 12;
    header.channels = ((block.readUInt8(12) >> 1) & 0x7) + 1;
    header.bitsPerSample = (((block.readUInt8(12) & 1) << 4) | (block.readUInt8(13) >> 4)) + 1;
    const totalSamples = (block.readUInt8(13) & 0x0F) * 2 ** 32 + block.readUInt32BE(14);

    if (0 < totalSamples && 0 < header.sampleRate)
        header.seconds = totalSamples / header.sampleRate;

    const minimumBlock = block.readUInt16BE(0);
    const maximumBlock = block.readUInt16BE(2);
    addDetail(header, "Block size", minimumBlock === maximumBlock ? String(minimumBlock) : minimumBlock + "–" + maximumBlock);
    const md5 = block.toString("hex", 18, 34);
    addDetail(header, "Audio MD5", /^0*$/.test(md5) ? "" : md5);
}