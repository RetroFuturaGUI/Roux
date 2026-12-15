import type { AudioCodecLicense } from "@retrofuturagui/roux-protocol";
import { addDetail, applyStreamInfo, applyTags, emptyHeader, maximumTagBytes, readId3v1, readId3v2, readVorbisComments, pictureUrl, type AudioBytes, type AudioHeader, type AudioTags } from "./AudioTags.js";

//The formats that are a stream of frames or pages, or a box tree: MPEG audio (MP3, MP2), ADTS AAC, Ogg, MP4, and Matroska

const searchBytes = 64 * 1024; //how far into a file the first MPEG frame is looked for, and how much of its end is read for Ogg's last page

//kbit/s by MPEG version 1 or 2 (2.5 too) and layer, by the header's index
const mpegBitRates: Readonly<Record<string, readonly number[]>> =
{
    "1-1": [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
    "1-2": [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
    "1-3": [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
    "2-1": [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
    "2-2": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
    "2-3": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
};

const mpegSampleRates: Readonly<Record<string, readonly number[]>> = { "1": [44100, 48000, 32000], "2": [22050, 24000, 16000], "2.5": [11025, 12000, 8000] };
const channelModes = ["Stereo", "Joint Stereo", "Dual Channel", "Mono"];
const adtsSampleRates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

//AAC's audio object types, as MPEG-4 numbers them.
const aacProfiles: Readonly<Record<number, string>> = { 1: "Main", 2: "LC", 3: "SSR", 4: "LTP", 5: "HE-AAC", 23: "LD", 29: "HE-AAC v2", 39: "ELD", 42: "xHE-AAC" };

interface MpegFrame
{
    version: string; //"1", "2" or "2.5"
    layer: number;
    bitRate: number; //bits per second
    sampleRate: number;
    samples: number; //per frame
    length: number;  //in bytes
    channelMode: number;
}

//An MPEG audio frame header at the offset, or undefined when the bytes there aren't one
function mpegFrame(bytes: Buffer, at: number): MpegFrame | undefined
{
    if (at + 4 > bytes.length || 0xFF !== bytes[at] || 0xE0 !== (bytes[at + 1]! & 0xE0))
        return undefined;

    const versionBits = (bytes[at + 1]! >> 3) & 3;
    const layerBits = (bytes[at + 1]! >> 1) & 3;
    const bitRateIndex = bytes[at + 2]! >> 4;
    const rateIndex = (bytes[at + 2]! >> 2) & 3;

    if (1 === versionBits || 0 === layerBits || 0 === bitRateIndex || 15 === bitRateIndex || 3 === rateIndex)
        return undefined;

    const version = 3 === versionBits ? "1" : 2 === versionBits ? "2" : "2.5";
    const layer = 4 - layerBits;
    const bitRate = mpegBitRates[("1" === version ? "1" : "2") + "-" + layer]![bitRateIndex]! * 1000;
    const sampleRate = mpegSampleRates[version]![rateIndex]!;
    const samples = 1 === layer ? 384 : 3 === layer && "1" !== version ? 576 : 1152;
    const padding = (bytes[at + 2]! >> 1) & 1;
    const length = 1 === layer ? (Math.floor(12 * bitRate / sampleRate) + padding) * 4 : Math.floor(samples / 8 * bitRate / sampleRate) + padding;
    return { version: version, layer: layer, bitRate: bitRate, sampleRate: sampleRate, samples: samples, length: length, channelMode: bytes[at + 3]! >> 6 };
}

interface AdtsFrame
{
    profile: number; //the audio object type
    sampleRate: number;
    channels: number;
    length: number;
}

function adtsFrame(bytes: Buffer, at: number): AdtsFrame | undefined
{
    if (at + 7 > bytes.length || 0xFF !== bytes[at] || 0xF0 !== (bytes[at + 1]! & 0xF6))
        return undefined;

    const rateIndex = (bytes[at + 2]! >> 2) & 0xF;
    const length = ((bytes[at + 3]! & 3) << 11) | (bytes[at + 4]! << 3) | (bytes[at + 5]! >> 5);

    if (adtsSampleRates.length <= rateIndex || 7 > length)
        return undefined;

    return { profile: (bytes[at + 2]! >> 6) + 1, sampleRate: adtsSampleRates[rateIndex]!, channels: ((bytes[at + 2]! & 1) << 2) | (bytes[at + 3]! >> 6), length: length };
}

//MPEG audio (MP3, MP2) or ADTS AAC, after an ID3v2 tag of tagSize bytes. undefined when no frame starts near the
//start, so the file is no audio Roux knows
export async function readMpegAudio(bytes: AudioBytes, tagSize: number): Promise<AudioHeader | undefined>
{
    const window = await bytes.read(tagSize, searchBytes);

    //A frame counts once the next one follows it, so a stray FF in a tag's padding isn't taken for one
    for (let at = 0; at + 4 <= window.length; ++at)
    {
        if (0xFF !== window[at])
            continue;

        const frame = mpegFrame(window, at);

        if (frame && (at + frame.length + 4 > window.length || mpegFrame(window, at + frame.length)?.layer === frame.layer))
            return readMp3(bytes, tagSize, window, at, frame);

        const adts = adtsFrame(window, at);

        if (adts && (at + adts.length + 7 > window.length || adtsFrame(window, at + adts.length)))
            return readAdts(bytes, tagSize, window, at, adts);
    }

    return undefined;
}

async function readMp3(bytes: AudioBytes, tagSize: number, window: Buffer, at: number, frame: MpegFrame): Promise<AudioHeader>
{
    const name = "MP" + frame.layer;
    const header = emptyHeader(name, name, 1 === frame.layer ? "other" : "free");
    header.previewType = "audio/mpeg";
    header.sampleRate = frame.sampleRate;
    header.channels = 3 === frame.channelMode ? 1 : 2;
    addDetail(header, "MPEG version", frame.version);
    addDetail(header, "Channel mode", channelModes[frame.channelMode]!);

    if (tagSize)
    {
        const tag = readId3v2(await bytes.read(0, Math.min(tagSize, maximumTagBytes)));
        applyTags(header, tag.tags);
        header.cover = tag.cover;
        addDetail(header, "ID3v2 version", "2." + tag.version);
    }

    const tail = await bytes.read(bytes.size - 128, 128);
    const id3v1 = readId3v1(tail);
    applyTags(header, id3v1);
    addDetail(header, "ID3v1", 0 < id3v1.size ? "yes" : "");

    //Xing (VBR) or Info (CBR) after the side information, or VBRI at a fixed place. The frame count, so the duration
    const isMono = 3 === frame.channelMode;
    const xingAt = at + 4 + ("1" === frame.version ? (isMono ? 17 : 32) : (isMono ? 9 : 17));
    const xingName = window.toString("latin1", xingAt, xingAt + 4);
    let frames = 0;
    let streamBytes = 0;
    let delay = 0;
    let padding = 0;

    if ("Xing" === xingName || "Info" === xingName)
    {
        const flags = window.readUInt32BE(xingAt + 4);
        let field = xingAt + 8;

        if (0 !== (flags & 1))
        {
            frames = window.readUInt32BE(field);
            field += 4;
        }

        if (0 !== (flags & 2))
        {
            streamBytes = window.readUInt32BE(field);
            field += 4;
        }

        field += (0 !== (flags & 4) ? 100 : 0) + (0 !== (flags & 8) ? 4 : 0);
        const encoder = window.toString("latin1", field, field + 9);

        //LAME's tag, which Lavc and others write too. The encoder, then 12 bits of delay and 12 of padding
        if (/^[A-Za-z]{4}/.test(encoder) && field + 24 <= window.length)
        {
            addDetail(header, "LAME tag", encoder.replace(/[\0\s]+$/, ""));
            delay = (window[field + 21]! << 4) | (window[field + 22]! >> 4);
            padding = ((window[field + 22]! & 0xF) << 8) | window[field + 23]!;
        }

        addDetail(header, "VBR header", "Xing" === xingName ? "Xing (VBR)" : "Info (CBR)");
    }
    else if ("VBRI" === window.toString("latin1", at + 36, at + 40))
    {
        streamBytes = window.readUInt32BE(at + 46);
        frames = window.readUInt32BE(at + 50);
        addDetail(header, "VBR header", "VBRI (VBR)");
    }

    addDetail(header, "Encoder delay", delay);
    addDetail(header, "Padding", padding);

    if (0 < frames)
    {
        header.seconds = Math.max(0, frames * frame.samples - delay - padding) / frame.sampleRate;
        header.bitRate = 0 < streamBytes && 0 < header.seconds ? Math.round(streamBytes * 8 / header.seconds) : 0;
    }
    else
    {
        //No frame count. The duration follows from the bit rate, as FFmpeg guesses it
        const audioBytes = bytes.size - tagSize - at - (0 < id3v1.size ? 128 : 0);
        header.seconds = audioBytes * 8 / frame.bitRate;
        header.bitRate = frame.bitRate;
        header.isEstimate = true;
    }

    return header;
}

async function readAdts(bytes: AudioBytes, tagSize: number, window: Buffer, at: number, frame: AdtsFrame): Promise<AudioHeader>
{
    const header = emptyHeader("ADTS", "AAC " + (aacProfiles[frame.profile] ?? frame.profile), "patented");
    header.previewType = "audio/aac";
    header.sampleRate = frame.sampleRate;
    header.channels = frame.channels;

    if (tagSize)
        applyTags(header, readId3v2(await bytes.read(0, Math.min(tagSize, maximumTagBytes))).tags);

    //ADTS states no duration. The frames in the first piece give their average size, and so their count
    let count = 0;
    let offset = at;

    for (let next = adtsFrame(window, offset); next; next = adtsFrame(window, offset))
    {
        ++count;
        offset += next.length;
    }

    const frames = (bytes.size - tagSize - at) / ((offset - at) / count);
    header.seconds = frames * 1024 / frame.sampleRate;
    header.isEstimate = true;
    return header;
}

//The first stream's first packets, its headers. Vorbis's identification and comments, OpusHead and OpusTags, or Ogg
//FLAC's STREAMINFO and the blocks after it. The duration is the last page's granule position
export async function readOgg(bytes: AudioBytes): Promise<AudioHeader>
{
    const packets: Buffer[] = [];
    let pieces: Buffer[] = [];
    let piecesLength = 0;
    let serial = -1;
    let offset = 0;

    for (let page = 0; 3 > packets.length && 1024 > page && offset + 27 <= bytes.size; ++page)
    {
        const head = await bytes.read(offset, 27 + 255);

        if ("OggS" !== head.toString("latin1", 0, 4) || 27 > head.length)
            break;

        const segments = head.readUInt8(26);
        const lacing = head.subarray(27, 27 + segments);
        const bodyLength = lacing.reduce((sum, value) => sum + value, 0);
        const pageSerial = head.readUInt32LE(14);
        const body = await bytes.read(offset + 27 + segments, bodyLength);
        offset += 27 + segments + bodyLength;
        serial = -1 === serial ? pageSerial : serial;

        if (pageSerial !== serial)
            continue;

        let at = 0;

        for (const value of lacing)
        {
            pieces.push(body.subarray(at, at + value));
            piecesLength += value;
            at += value;

            if (255 > value)
            {
                packets.push(Buffer.concat(pieces));
                pieces = [];
                piecesLength = 0;
            }
        }

        if (maximumTagBytes < piecesLength)
            break; //a comment packet holding a huge picture
    }

    const first = packets[0] ?? Buffer.alloc(0);
    const second = packets[1] ?? Buffer.alloc(0);
    let header: AudioHeader;
    let granuleToSeconds: (granule: number) => number;

    if ("\x01vorbis" === first.toString("latin1", 0, 7))
    {
        header = emptyHeader("Ogg Vorbis", "Vorbis", "free");
        header.previewType = "audio/ogg; codecs=vorbis";
        header.channels = first.readUInt8(11);
        header.sampleRate = first.readUInt32LE(12);
        const nominal = first.readInt32LE(20);
        header.bitRate = 0 < nominal ? nominal : 0;
        addDetail(header, "Block sizes", (1 << (first.readUInt8(28) & 0xF)) + " / " + (1 << (first.readUInt8(28) >> 4)));

        if ("\x03vorbis" === second.toString("latin1", 0, 7))
            applyComments(header, readVorbisComments(second, 7));

        granuleToSeconds = granule => granule / header.sampleRate;
    }
    else if ("OpusHead" === first.toString("latin1", 0, 8))
    {
        header = emptyHeader("Opus", "Opus", "free");
        header.previewType = "audio/ogg; codecs=opus";
        header.channels = first.readUInt8(9);
        header.sampleRate = 48000; //Opus always decodes at 48 kHz
        const preSkip = first.readUInt16LE(10);
        addDetail(header, "Input sample rate", first.readUInt32LE(12));
        addDetail(header, "Pre-skip", preSkip);
        addDetail(header, "Output gain", 0 === first.readInt16LE(16) ? "" : (first.readInt16LE(16) / 256).toFixed(2) + " dB");

        if ("OpusTags" === second.toString("latin1", 0, 8))
            applyComments(header, readVorbisComments(second, 8));

        granuleToSeconds = granule => (granule - preSkip) / 48000;
    }
    else if ("\x7FFLAC" === first.toString("latin1", 0, 5) && "fLaC" === first.toString("latin1", 9, 13))
    {
        header = emptyHeader("FLAC", "FLAC", "free");
        header.previewType = "audio/ogg; codecs=flac";
        addDetail(header, "Container", "Ogg");
        applyStreamInfo(header, first.subarray(17));

        //The metadata blocks follow one per packet. The comments come first
        if (4 === (second.readUInt8(0) & 0x7F))
            applyComments(header, readVorbisComments(second, 4));

        granuleToSeconds = granule => granule / header.sampleRate;
    }
    else
    {
        return emptyHeader("Ogg", "", "other");
    }

    const granule = await lastGranule(bytes, serial);

    if (0 < granule && 0 < header.sampleRate)
        header.seconds = Math.max(0, granuleToSeconds(granule));

    return header;
}

function applyComments(header: AudioHeader, comments: { vendor: string; tags: AudioTags; cover: string }): void
{
    applyTags(header, comments.tags);
    header.cover ||= comments.cover;
    addDetail(header, "Vendor", comments.vendor);
}

//The granule position of the stream's last page, which counts the samples up to its end. 0 when it isn't found
async function lastGranule(bytes: AudioBytes, serial: number): Promise<number>
{
    const start = Math.max(0, bytes.size - searchBytes);
    const tail = await bytes.read(start, searchBytes);

    for (let at = tail.lastIndexOf("OggS"); 0 <= at; at = 0 < at ? tail.lastIndexOf("OggS", at - 1) : -1)
    {
        if (at + 27 > tail.length || tail.readUInt32LE(at + 14) !== serial)
            continue;

        const granule = tail.readBigInt64LE(at + 6);

        if (0n <= granule)
            return Number(granule);
    }

    return 0;
}

//An MP4 box's type and contents
interface Box
{
    type: string;
    body: Buffer;
}

function* boxes(buffer: Buffer): Generator<Box>
{
    let at = 0;

    while (at + 8 <= buffer.length)
    {
        let length = buffer.readUInt32BE(at);
        let headerLength = 8;

        if (1 === length && at + 16 <= buffer.length)
        {
            length = Number(buffer.readBigUInt64BE(at + 8));
            headerLength = 16;
        }
        else if (0 === length)
            length = buffer.length - at;

        if (length < headerLength || at + length > buffer.length)
            return;

        yield { type: buffer.toString("latin1", at + 4, at + 8), body: buffer.subarray(at + headerLength, at + length) };
        at += length;
    }
}

//The box at the end of the path of types, the first of each
function findBox(buffer: Buffer, ...path: string[]): Buffer | undefined
{
    let found: Buffer | undefined = buffer;

    for (const type of path)
    {
        found = [...boxes(found)].find(box => box.type === type)?.body;

        if (!found)
            return undefined;
    }

    return found;
}

//M4A: the sound track's sample description, its duration and iTunes' tags. The moov box is read whole, wherever it is
export async function readMp4(bytes: AudioBytes): Promise<AudioHeader>
{
    let moov: Buffer | undefined;
    let brand = "";

    for (let offset = 0, index = 0; !moov && 256 > index && offset + 8 <= bytes.size; ++index)
    {
        const head = await bytes.read(offset, 16);
        const type = head.toString("latin1", 4, 8);
        let length = head.readUInt32BE(0);
        let headerLength = 8;

        if (1 === length)
        {
            length = Number(head.readBigUInt64BE(8));
            headerLength = 16;
        }
        else if (0 === length)
            length = bytes.size - offset;

        if ("ftyp" === type)
            brand = (await bytes.read(offset + headerLength, 4)).toString("latin1").trim();
        else if ("moov" === type)
            moov = await bytes.read(offset + headerLength, Math.min(length - headerLength, 4 * maximumTagBytes));

        if (length < headerLength)
            break;

        offset += length;
    }

    const header = emptyHeader("M4A", "", "other");
    addDetail(header, "Brand", brand);

    if (!moov)
        return header;

    const track = [...boxes(moov)].filter(box => "trak" === box.type).map(box => box.body)
        .find(trak => "soun" === findBox(trak, "mdia", "hdlr")?.toString("latin1", 8, 12));

    if (track)
        applyMp4Track(header, track);

    const meta = findBox(moov, "udta", "meta");

    //meta is a full box in MP4, its version and flags before its children, but not in QuickTime files
    const items = meta ? findBox(0 === meta.readUInt32BE(0) ? meta.subarray(4) : meta, "ilst") : undefined;

    if (items)
        applyItunesTags(header, items);

    return header;
}

function applyMp4Track(header: AudioHeader, track: Buffer): void
{
    const mdhd = findBox(track, "mdia", "mdhd");

    if (mdhd)
    {
        const isLong = 1 === mdhd.readUInt8(0);
        const timescale = mdhd.readUInt32BE(isLong ? 20 : 12);
        const duration = isLong ? Number(mdhd.readBigUInt64BE(24)) : mdhd.readUInt32BE(16);
        header.seconds = 0 < timescale ? duration / timescale : 0;
        header.sampleRate = timescale;
    }

    //stsd is a full box with an entry count. Its entry: 8 bytes of reserved fields and data reference, then the
    //sound description: version, revision, vendor, channels, sample size, compression, packet size, 16.16 rate
    const stsd = findBox(track, "mdia", "minf", "stbl", "stsd");
    const entry = stsd ? [...boxes(stsd.subarray(8))][0] : undefined;

    if (!entry)
        return;

    const version = entry.body.readUInt16BE(8);
    header.channels = entry.body.readUInt16BE(16);
    header.bitsPerSample = entry.body.readUInt16BE(18);
    header.sampleRate = entry.body.readUInt32BE(24) >>> 16 || header.sampleRate;
    const children = entry.body.subarray(28 + (1 === version ? 16 : 2 === version ? 36 : 0));
    const esds = findBox(children, "esds") ?? findBox(children, "wave", "esds");
    const codecs: Readonly<Record<string, readonly [string, AudioCodecLicense, string]>> =
    {
        alac: ["ALAC", "free", "alac"],
        fLaC: ["FLAC", "free", "flac"],
        Opus: ["Opus", "free", "opus"],
        "ac-3": ["AC-3", "other", "ac-3"],
        "ec-3": ["E-AC-3", "other", "ec-3"],
        lpcm: ["PCM", "free", ""],
        sowt: ["PCM", "free", ""],
        twos: ["PCM", "free", ""]
    };

    if ("mp4a" === entry.type && esds)
    {
        const config = readEsds(esds);
        const isAac = 0x40 === config.objectType || (0x66 <= config.objectType && 0x68 >= config.objectType);
        const isMp3 = 0x69 === config.objectType || 0x6B === config.objectType;
        header.codec = isAac ? ("AAC " + (aacProfiles[config.audioObjectType] ?? "")).trim() : isMp3 ? "MP3" : "MPEG-4 audio 0x" + config.objectType.toString(16);
        header.codecLicense = isAac ? "patented" : isMp3 ? "free" : "other";
        header.bitRate = config.averageBitRate;
        header.bitsPerSample = 0;
        header.previewType = isAac ? "audio/mp4; codecs=\"mp4a.40." + (config.audioObjectType || 2) + "\"" : isMp3 ? "audio/mp4; codecs=\"mp3\"" : "audio/mp4";
    }
    else
    {
        const [codec, license, mime] = codecs[entry.type] ?? [entry.type, "other", ""];
        header.codec = codec;
        header.codecLicense = license;
        header.previewType = mime ? "audio/mp4; codecs=\"" + mime + "\"" : "audio/mp4";

        if ("PCM" !== codec && "ALAC" !== codec)
            header.bitsPerSample = 0;
    }
}

//The MPEG-4 descriptors in esds. ES, then the decoder's configuration (the object type, the average bit rate), then
//its specific information, which starts with AAC's audio object type
function readEsds(body: Buffer): { objectType: number; audioObjectType: number; averageBitRate: number }
{
    let at = 4;
    const descriptor = () =>
    {
        const tag = body.readUInt8(at++);
        let length = 0;

        for (let index = 0; 4 > index; ++index)
        {
            const byte = body.readUInt8(at++);
            length = (length << 7) | (byte & 0x7F);

            if (0 === (byte & 0x80))
                break;
        }

        return { tag: tag, length: length };
    };

    let current = descriptor();

    if (3 === current.tag)
    {
        at += 2;
        const flags = body.readUInt8(at++);
        at += (0 !== (flags & 0x80) ? 2 : 0);
        at += (0 !== (flags & 0x40) ? 1 + body.readUInt8(at) : 0);
        at += (0 !== (flags & 0x20) ? 2 : 0);
        current = descriptor();
    }

    if (4 !== current.tag)
        return { objectType: 0, audioObjectType: 0, averageBitRate: 0 };

    const objectType = body.readUInt8(at);
    const averageBitRate = body.readUInt32BE(at + 9);
    at += 13;
    let audioObjectType = 0;

    if (at < body.length && 5 === descriptor().tag)
    {
        audioObjectType = body.readUInt8(at) >> 3;

        if (31 === audioObjectType)
            audioObjectType = 32 + (((body.readUInt8(at) & 7) << 3) | (body.readUInt8(at + 1) >> 5));
    }

    return { objectType: objectType, audioObjectType: audioObjectType, averageBitRate: averageBitRate };
}

const itunesNames: Readonly<Record<string, string>> = { "©nam": "TITLE", "©ART": "ARTIST", "©alb": "ALBUM", "©too": "ENCODER" };

//ilst's items each holding a data box. Its type and locale, then the value. Freeform items (----) name themselves
function applyItunesTags(header: AudioHeader, items: Buffer): void
{
    const tags: AudioTags = new Map();

    for (const item of boxes(items))
    {
        const value = findBox(item.body, "data")?.subarray(8);

        if (!value)
            continue;

        if ("covr" === item.type)
            header.cover ||= pictureUrl(value);
        else if ("----" === item.type)
        {
            const name = findBox(item.body, "name")?.subarray(4).toString("utf8");

            if (name)
                tags.set(name.toUpperCase(), value.toString("utf8"));
        }
        else if (itunesNames[item.type])
            tags.set(itunesNames[item.type]!, value.toString("utf8"));
    }

    applyTags(header, tags);

    //iTunes' gapless playback: " 00000000 00000840 000001CA 0000000000ACE5F6 …" in hex
    const smpb = tags.get("ITUNSMPB")?.trim().split(/\s+/);

    if (smpb && 4 <= smpb.length)
    {
        addDetail(header, "Encoder delay", parseInt(smpb[1]!, 16));
        addDetail(header, "Padding", parseInt(smpb[2]!, 16));
    }
}

//A Matroska element. Its id (with its length marker), and its size, -1 when unknown
interface Element
{
    id: number;
    size: number;
    headerLength: number;
}

//An EBML variable-size integer. The leading zeros of its first byte say how many bytes follow
function variableInteger(bytes: Buffer, at: number, keepMarker: boolean): { value: number; length: number } | undefined
{
    const first = bytes[at];

    if (undefined === first || 0 === first)
        return undefined;

    let length = 1;

    while (0 === (first & (0x80 >> (length - 1))))
        ++length;

    let value = keepMarker ? first : first & (0xFF >> length);
    let isAllOnes = value === (0xFF >> length);

    for (let index = 1; index < length; ++index)
    {
        const byte = bytes[at + index];

        if (undefined === byte)
            return undefined;

        value = value * 256 + byte;
        isAllOnes &&= 0xFF === byte;
    }

    return { value: !keepMarker && isAllOnes ? -1 : value, length: length };
}

function element(bytes: Buffer, at: number): Element | undefined
{
    const id = variableInteger(bytes, at, true);
    const size = id ? variableInteger(bytes, at + id.length, false) : undefined;
    return id && size ? { id: id.value, size: size.value, headerLength: id.length + size.length } : undefined;
}

//The children of an element's body, with their bodies
function* elements(body: Buffer): Generator<{ id: number; body: Buffer }>
{
    for (let at = 0, found = element(body, 0); found; found = element(body, at))
    {
        const end = -1 === found.size ? body.length : at + found.headerLength + found.size;
        yield { id: found.id, body: body.subarray(at + found.headerLength, end) };
        at = end;
    }
}

function elementNumber(body: Buffer): number
{
    return body.reduce((value, byte) => value * 256 + byte, 0);
}

function elementFloat(body: Buffer): number
{
    return 4 === body.length ? body.readFloatBE(0) : 8 === body.length ? body.readDoubleBE(0) : 0;
}

const matroskaCodecs: readonly (readonly [RegExp, string, AudioCodecLicense])[] =
[
    [/^A_OPUS/, "Opus", "free"],
    [/^A_VORBIS/, "Vorbis", "free"],
    [/^A_FLAC/, "FLAC", "free"],
    [/^A_MPEG\/L3/, "MP3", "free"],
    [/^A_MPEG\/L2/, "MP2", "free"],
    [/^A_AAC/, "AAC", "patented"],
    [/^A_PCM\/FLOAT/, "PCM float", "free"],
    [/^A_PCM/, "PCM", "free"],
    [/^A_ALAC/, "ALAC", "free"],
    [/^A_WAVPACK/, "WavPack", "free"],
    [/^A_E?AC3/, "AC-3", "other"],
    [/^A_DTS/, "DTS", "other"]
];

//WebM and MKA. The segment's Info (duration, applications), Tracks (the first audio track) and Tags. Clusters are
//stepped over by their size, so tags after them are found too
export async function readMatroska(bytes: AudioBytes): Promise<AudioHeader>
{
    const head = await bytes.read(0, 64);
    const ebml = element(head, 0);
    const docType = ebml ? [...elements(await bytes.read(ebml.headerLength, ebml.size))].find(child => 0x4282 === child.id)?.body.toString("latin1") ?? "" : "";
    const header = emptyHeader("webm" === docType ? "WebM" : "Matroska", "", "other");
    const segmentAt = ebml ? ebml.headerLength + ebml.size : 0;
    const segment = element(await bytes.read(segmentAt, 16), 0);

    if (!segment || 0x18538067 !== segment.id)
        return header;

    let timecodeScale = 1000000;
    let duration = 0;
    const tags: AudioTags = new Map();
    const end = -1 === segment.size ? bytes.size : Math.min(bytes.size, segmentAt + segment.headerLength + segment.size);

    for (let at = segmentAt + segment.headerLength, index = 0; at < end && 4096 > index; ++index)
    {
        const child = element(await bytes.read(at, 16), 0);

        if (!child || -1 === child.size)
            break; //a cluster of unknown size: a live stream's, which runs to the end

        const bodyAt = at + child.headerLength;
        at = bodyAt + child.size;

        if (0x1549A966 === child.id)
        {
            for (const info of elements(await bytes.read(bodyAt, Math.min(child.size, maximumTagBytes))))
            {
                if (0x2AD7B1 === info.id)
                    timecodeScale = elementNumber(info.body);
                else if (0x4489 === info.id)
                    duration = elementFloat(info.body);
                else if (0x4D80 === info.id)
                    addDetail(header, "Muxing application", info.body.toString("utf8"));
                else if (0x5741 === info.id)
                    addDetail(header, "Writing application", info.body.toString("utf8"));
                else if (0x7BA9 === info.id)
                    tags.set("TITLE", info.body.toString("utf8"));
            }
        }
        else if (0x1654AE6B === child.id)
            applyMatroskaTrack(header, await bytes.read(bodyAt, Math.min(child.size, maximumTagBytes)));
        else if (0x1254C367 === child.id)
            readMatroskaTags(await bytes.read(bodyAt, Math.min(child.size, maximumTagBytes)), tags);
    }

    header.seconds = duration * timecodeScale / 1e9;
    applyTags(header, tags);
    return header;
}

function applyMatroskaTrack(header: AudioHeader, tracks: Buffer): void
{
    for (const entry of elements(tracks))
    {
        const fields = [...elements(entry.body)];

        if (0xAE !== entry.id || 2 !== elementNumber(fields.find(field => 0x83 === field.id)?.body ?? Buffer.alloc(0)))
            continue;

        const codecId = fields.find(field => 0x86 === field.id)?.body.toString("latin1") ?? "";
        const [, codec, license] = matroskaCodecs.find(([pattern]) => pattern.test(codecId)) ?? [undefined, codecId, "other" as const];
        header.codec = codec;
        header.codecLicense = license;
        header.previewType = "Opus" === codec || "Vorbis" === codec ? "audio/webm; codecs=" + codec.toLowerCase() : "";

        for (const audio of elements(fields.find(field => 0xE1 === field.id)?.body ?? Buffer.alloc(0)))
        {
            if (0xB5 === audio.id)
                header.sampleRate = Math.round(elementFloat(audio.body));
            else if (0x9F === audio.id)
                header.channels = elementNumber(audio.body);
            else if (0x6264 === audio.id)
                header.bitsPerSample = elementNumber(audio.body);
        }

        return;
    }
}

//Tag, SimpleTag, TagName and TagString
function readMatroskaTags(body: Buffer, tags: AudioTags): void
{
    for (const tag of elements(body))
    {
        for (const simple of elements(tag.body))
        {
            if (0x67C8 !== simple.id)
                continue;

            const fields = [...elements(simple.body)];
            const name = fields.find(field => 0x45A3 === field.id)?.body.toString("utf8");
            const value = fields.find(field => 0x4487 === field.id)?.body.toString("utf8");

            if (name && undefined !== value && !tags.has(name.toUpperCase()))
                tags.set(name.toUpperCase(), value);
        }
    }
}