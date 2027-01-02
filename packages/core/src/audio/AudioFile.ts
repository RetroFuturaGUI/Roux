import type { AudioCodecLicense, AudioInfo } from "@retrofuturagui/roux-protocol";
import { readMatroska, readMp4, readMpegAudio, readOgg } from "./AudioStreams.js";
import { addDetail, applyStreamInfo, applyTags, emptyHeader, fixedText, flacPicture, id3v2Size, maximumTagBytes, readId3v2, readVorbisComments, type AudioBytes, type AudioHeader, type AudioTags } from "./AudioTags.js";

/*
  What an audio file says about itself, when read from its headers by Roux for the Assets tab's audio view. The format is
  told by the file's signature (never its extension) as the library's AudioMetadataReader does. Roux reads only the
  headers. What plays is decided by the codec, as the library's DecodingPolicy.hpp lists them
*/

//The files the audio view lists and takes: what the library's media player and file explorer open as audio
export const audioExtensions: readonly string[] =
[
    ".mp3", ".mp2", ".flac", ".wav", ".ogg", ".oga", ".opus", ".m4a", ".aac", ".wma", ".aif", ".aiff", ".aifc", ".caf", ".wv",
    ".mka", ".adx", ".ahx", ".hca", ".mod", ".xm", ".s3m", ".it"
];

//How the project builds the library (Project.bechaml). With tracker modules (Features), and whether it decodes
//codecs that aren't royalty-free (AllowNonRoyaltyFreeCodecs)
export interface AudioBuildSettings
{
    hasTrackerModules: boolean;
    allowsNonRoyaltyFreeCodecs: boolean;
}

const maximumChunkBytes = 4 * 1024 * 1024; //a RIFF, AIFF or CAF chunk other than the audio is read this far

//WAV's format tags. The codec, how its patents stand, and whether its samples have a bit depth
const waveCodecs: Readonly<Record<number, readonly [string, AudioCodecLicense, boolean]>> =
{
    0x0001: ["PCM", "free", true],
    0x0002: ["Microsoft ADPCM", "free", false],
    0x0003: ["PCM float", "free", true],
    0x0006: ["A-law", "free", true],
    0x0007: ["µ-law", "free", true],
    0x0011: ["IMA ADPCM", "free", false],
    0x0050: ["MP2", "free", false],
    0x0055: ["MP3", "free", false],
    0x00FF: ["AAC", "patented", false],
    0x0160: ["Windows Media Audio 1", "other", false],
    0x0161: ["Windows Media Audio 2", "other", false],
    0x0162: ["Windows Media Audio Pro", "other", false],
    0x0163: ["Windows Media Audio Lossless", "other", false],
    0x1610: ["AAC", "patented", false],
    0x2000: ["AC-3", "other", false]
};

//The header of the file, or one with an empty format when Roux doesn't know it
export async function readAudioHeader(bytes: AudioBytes): Promise<AudioHeader>
{
    const head = await bytes.read(0, 64 * 1024);
    const ascii = (start: number, end: number) => head.toString("latin1", start, end);
    let header: AudioHeader | undefined;

    try
    {
        if (("RIFF" === ascii(0, 4) || "RF64" === ascii(0, 4) || "BW64" === ascii(0, 4)) && "WAVE" === ascii(8, 12))
            header = await readWave(bytes);
        else if ("FORM" === ascii(0, 4) && ("AIFF" === ascii(8, 12) || "AIFC" === ascii(8, 12)))
            header = await readAiff(bytes);
        else if ("caff" === ascii(0, 4))
            header = await readCaf(bytes);
        else if ("OggS" === ascii(0, 4))
            header = await readOgg(bytes);
        else if ("wvpk" === ascii(0, 4))
            header = readWavPack(head);
        else if ("ftyp" === ascii(4, 8))
            header = await readMp4(bytes);
        else if (4 <= head.length && 0x1A45DFA3 === head.readUInt32BE(0))
            header = await readMatroska(bytes);
        else if (head.subarray(0, 16).equals(asfGuids.header))
            header = await readAsf(bytes);
        else if ("IMPM" === ascii(0, 4))
            header = readImpulseTracker(head);
        else if ("Extended Module: " === ascii(0, 17))
            header = readFastTracker(head);
        else if ("SCRM" === ascii(0x2C, 0x30))
            header = readScreamTracker(head);
        else if (isAdx(head))
            header = readAdx(head);
        else if ("HCA\0" === hcaName(head, 0))
            header = readHca(head);
        else if (0 < proTrackerChannels(ascii(1080, 1084)))
            header = readProTracker(head);
        else
        {
            //FLAC and MPEG audio may follow an ID3v2 tag
            const tagSize = id3v2Size(head);
            header = "fLaC" === (await bytes.read(tagSize, 4)).toString("latin1") ? await readFlac(bytes, tagSize) : await readMpegAudio(bytes, tagSize);
        }
    }
    catch (error)
    {
        //A header cut short reads past its buffer. What was read until then stays unsaid; the format is still known
        if (!(error instanceof RangeError))
            throw error;

        header ??= emptyHeader("", "", "other");
        header.problem ||= "Its header is cut short or damaged.";
    }

    if (!header)
        return emptyHeader("", "", "other");

    if (!header.bitRate && 0 < header.seconds && !header.isModule)
        header.bitRate = Math.round(bytes.size * 8 / header.seconds);

    return header;
}

//Whether the project's build plays the file, and if not, why. As the library's Decoder decides. A royalty-free codec
//always, any other only with AllowNonRoyaltyFreeCodecs, a tracker module with TrackerModules
export function audioVerdict(header: AudioHeader, settings: AudioBuildSettings): Pick<AudioInfo, "plays" | "playNote">
{
    if (!header.format)
        return { plays: false, playNote: "Roux doesn't know this file's format, so it can't say whether the app plays it." };

    if (header.isModule)
    {
        return settings.hasTrackerModules
            ? { plays: true, playNote: "" }
            : { plays: false, playNote: "Tracker modules play through libopenmpt, which the project leaves out: add TrackerModules to its Features." };
    }

    if (header.problem)
        return { plays: false, playNote: header.problem };

    if ("free" === header.codecLicense)
        return { plays: true, playNote: "" };

    const isPatented = "patented" === header.codecLicense;

    if (!settings.allowsNonRoyaltyFreeCodecs)
    {
        return {
            plays: false,
            playNote: isPatented
                ? header.codec + " needs a paid patent licence to ship a decoder, so the project's build, which keeps to royalty-free codecs, won't decode it."
                : (header.codec || "Its codec") + " isn't among the royalty-free codecs the project's build decodes."
        };
    }

    return {
        plays: true,
        playNote: isPatented
            ? "The project allows codecs that aren't royalty-free: shipping " + header.codec + " means taking on its patent licences."
            : "Plays because the project allows codecs that aren't royalty-free."
    };
}

//The same for a console, where RetroFuturaGUI decodes MP3 and nothing else so far
export function consoleVerdict(header: AudioHeader, platform: string): Pick<AudioInfo, "plays" | "playNote">
{
    if ("MP3" === header.format && !header.problem)
        return { plays: true, playNote: "" };

    const reason = !header.format ? ", and this file isn't one" : "MP3" === header.format ? ", and this one can't be read" : ", and this file holds " + header.format;
    return { plays: false, playNote: "The " + platform + " plays only MP3 files so far" + reason + ". Save it as an MP3 to hear it there." };
}

//Walks a RIFF, AIFF or CAF file's chunks from the offset: each one's id and where its body lies. A body over
//maximumChunkBytes is read only that far, the audio's own chunk isn't read at all
async function* chunks(bytes: AudioBytes, offset: number, isBigEndian: boolean, audioChunk: string): AsyncGenerator<{ id: string; size: number; body: Buffer }>
{
    for (let index = 0; 256 > index && offset + 8 <= bytes.size; ++index)
    {
        const head = await bytes.read(offset, 8);
        const id = head.toString("latin1", 0, 4);
        const size = isBigEndian ? head.readUInt32BE(4) : head.readUInt32LE(4);
        const body = id === audioChunk ? Buffer.alloc(0) : await bytes.read(offset + 8, Math.min(size, maximumChunkBytes));
        yield { id: id, size: size, body: body };
        offset += 8 + size + (size & 1);
    }
}

async function readWave(bytes: AudioBytes): Promise<AudioHeader>
{
    const header = emptyHeader("WAV", "", "other");
    let formatTag = -1;
    let byteRate = 0;
    let blockAlign = 0;
    let dataSize = 0;
    let longDataSize = 0;
    let factSamples = 0;
    const tags: AudioTags = new Map();

    for await (const chunk of chunks(bytes, 12, false, "data"))
    {
        const body = chunk.body;

        if ("fmt " === chunk.id)
        {
            formatTag = body.readUInt16LE(0);
            header.channels = body.readUInt16LE(2);
            header.sampleRate = body.readUInt32LE(4);
            byteRate = body.readUInt32LE(8);
            blockAlign = body.readUInt16LE(12);
            header.bitsPerSample = body.readUInt16LE(14);

            //WAVE_FORMAT_EXTENSIBLE: the real tag starts its sub-format's GUID
            if (0xFFFE === formatTag && 26 <= body.length)
                formatTag = body.readUInt16LE(24);
        }
        else if ("ds64" === chunk.id)
            longDataSize = Number(body.readBigUInt64LE(8)); //RF64 states a data chunk over 4 GB here
        else if ("data" === chunk.id)
            dataSize = 0xFFFFFFFF === chunk.size && longDataSize ? longDataSize : chunk.size;
        else if ("fact" === chunk.id)
            factSamples = body.readUInt32LE(0);
        else if ("LIST" === chunk.id && "INFO" === body.toString("latin1", 0, 4))
            readRiffInfo(body, tags);
        else if ("id3 " === chunk.id || "ID3 " === chunk.id)
            applyTags(header, readId3v2(body).tags);
        else if ("smpl" === chunk.id && 1 <= body.readUInt32LE(28))
        {
            //The smpl chunk's end is the last sample that still plays
            header.loop = { start: body.readUInt32LE(44), end: body.readUInt32LE(48) + 1, source: "WAV smpl chunk" };
        }

        if ("data" === chunk.id && 0xFFFFFFFF === chunk.size)
            break; //an RF64 data chunk's size isn't in its header, so nothing after it can be found
    }

    const [codec, license, hasDepth] = waveCodecs[formatTag] ?? ["format 0x" + formatTag.toString(16).padStart(4, "0"), "other" as const, false];
    header.codec = hasDepth ? codec + " " + header.bitsPerSample + "-bit" : codec;
    header.codecLicense = license;
    header.bitRate = byteRate * 8;
    header.previewType = 1 === formatTag || 3 === formatTag ? "audio/wav" : "";
    addDetail(header, "Block align", blockAlign);

    if (!hasDepth)
        header.bitsPerSample = 0;

    if (hasDepth && 0 < blockAlign && 0 < header.sampleRate)
        header.seconds = dataSize / blockAlign / header.sampleRate;
    else if (0 < factSamples && 0 < header.sampleRate)
        header.seconds = factSamples / header.sampleRate;
    else if (0 < byteRate)
    {
        header.seconds = dataSize / byteRate;
        header.isEstimate = true;
    }

    applyTags(header, tags);
    return header;
}

//LIST INFO's sub-chunks: INAM, IART, IPRD, ISFT, each a zero-ended string
function readRiffInfo(body: Buffer, tags: AudioTags): void
{
    const names: Readonly<Record<string, string>> = { INAM: "TITLE", IART: "ARTIST", IPRD: "ALBUM", ISFT: "ENCODER" };

    for (let at = 4; at + 8 <= body.length;)
    {
        const id = body.toString("latin1", at, at + 4);
        const size = body.readUInt32LE(at + 4);
        const name = names[id];

        if (name)
            tags.set(name, body.toString("utf8", at + 8, at + 8 + size).replace(/\0+$/, ""));

        at += 8 + size + (size & 1);
    }
}

//AIFF-C's compression types
const aiffCodecs: Readonly<Record<string, readonly [string, AudioCodecLicense, boolean]>> =
{
    NONE: ["PCM big-endian", "free", true],
    twos: ["PCM big-endian", "free", true],
    sowt: ["PCM", "free", true],
    "raw ": ["PCM unsigned", "free", true],
    in24: ["PCM big-endian", "free", true],
    in32: ["PCM big-endian", "free", true],
    fl32: ["PCM float", "free", true],
    FL32: ["PCM float", "free", true],
    fl64: ["PCM float", "free", true],
    FL64: ["PCM float", "free", true],
    ulaw: ["µ-law", "free", false],
    ULAW: ["µ-law", "free", false],
    alaw: ["A-law", "free", false],
    ALAW: ["A-law", "free", false],
    ima4: ["IMA ADPCM", "free", false]
};

async function readAiff(bytes: AudioBytes): Promise<AudioHeader>
{
    const header = emptyHeader("AIFF", "", "other");
    const isAifc = "AIFC" === (await bytes.read(8, 4)).toString("latin1");
    let compression = "NONE";
    let frames = 0;
    const markers = new Map<number, number>();
    let sustain: [number, number, number] | undefined; //play mode, start marker, end marker
    const tags: AudioTags = new Map();

    for await (const chunk of chunks(bytes, 12, true, "SSND"))
    {
        const body = chunk.body;

        if ("COMM" === chunk.id)
        {
            header.channels = body.readInt16BE(0);
            frames = body.readUInt32BE(2);
            header.bitsPerSample = body.readInt16BE(6);
            header.sampleRate = extended80(body, 8);

            if (isAifc && 22 <= body.length)
            {
                compression = body.toString("latin1", 18, 22);
                addDetail(header, "Compression", body.toString("latin1", 23, 23 + body.readUInt8(22)));
            }
        }
        else if ("NAME" === chunk.id)
            tags.set("TITLE", body.toString("latin1").replace(/\0+$/, ""));
        else if ("AUTH" === chunk.id)
            tags.set("ARTIST", body.toString("latin1").replace(/\0+$/, ""));
        else if ("ID3 " === chunk.id || "id3 " === chunk.id)
            applyTags(header, readId3v2(body).tags);
        else if ("MARK" === chunk.id)
        {
            //Each marker: its id, its place in sample frames, and a name padded to an even length
            for (let index = 0, at = 2; index < body.readUInt16BE(0) && at + 7 <= body.length; ++index)
            {
                markers.set(body.readUInt16BE(at), body.readUInt32BE(at + 2));
                const nameLength = body.readUInt8(at + 6);
                at += 6 + 1 + nameLength + ((1 + nameLength) & 1);
            }
        }
        else if ("INST" === chunk.id && 14 <= body.length)
            sustain = [body.readInt16BE(8), body.readUInt16BE(10), body.readUInt16BE(12)];
    }

    const [codec, license, hasDepth] = aiffCodecs[compression] ?? [compression, "other" as const, false];
    header.codec = hasDepth ? codec + " " + header.bitsPerSample + "-bit" : codec;
    header.codecLicense = license;
    header.previewType = "audio/aiff";
    addDetail(header, "Kind", isAifc ? "AIFF-C" : "");

    if (!hasDepth)
        header.bitsPerSample = 0;

    if (0 < header.sampleRate)
        header.seconds = frames / header.sampleRate;

    //The sustain loop, between two markers, as the library takes it
    if (sustain && 0 !== sustain[0] && markers.has(sustain[1]) && markers.has(sustain[2]))
        header.loop = { start: markers.get(sustain[1])!, end: markers.get(sustain[2])!, source: "AIFF INST sustain loop" };

    applyTags(header, tags);
    return header;
}

//An 80-bit IEEE extended number, as AIFF stores its sample rate
function extended80(bytes: Buffer, at: number): number
{
    const exponent = (bytes.readUInt16BE(at) & 0x7FFF) - 16383;
    const mantissa = bytes.readUInt32BE(at + 2) * 2 ** 32 + bytes.readUInt32BE(at + 6);
    return Math.round(mantissa * 2 ** (exponent - 63));
}

//Core Audio Format's codecs, by their format id
const cafCodecs: Readonly<Record<string, readonly [string, AudioCodecLicense]>> =
{
    lpcm: ["PCM", "free"],
    alac: ["ALAC", "free"],
    "aac ": ["AAC", "patented"],
    ima4: ["IMA ADPCM", "free"],
    ulaw: ["µ-law", "free"],
    alaw: ["A-law", "free"],
    ".mp3": ["MP3", "free"],
    ".mp2": ["MP2", "free"],
    opus: ["Opus", "free"],
    flac: ["FLAC", "free"]
};

//CAF's chunks have 64-bit sizes: desc (the format), pakt (the frame count), info (tags) and data
async function readCaf(bytes: AudioBytes): Promise<AudioHeader>
{
    const header = emptyHeader("CAF", "", "other");
    header.previewType = "audio/x-caf";
    let format = "";
    let bytesPerPacket = 0;
    let dataSize = 0;
    let validFrames = 0;
    const tags: AudioTags = new Map();

    for (let offset = 8, index = 0; 256 > index && offset + 12 <= bytes.size; ++index)
    {
        const head = await bytes.read(offset, 12);
        const id = head.toString("latin1", 0, 4);
        const declared = Number(head.readBigInt64BE(4));
        const size = 0 > declared ? bytes.size - offset - 12 : declared;
        const body = "data" === id ? Buffer.alloc(0) : await bytes.read(offset + 12, Math.min(size, maximumChunkBytes));

        if ("desc" === id)
        {
            header.sampleRate = Math.round(body.readDoubleBE(0));
            format = body.toString("latin1", 8, 12);
            bytesPerPacket = body.readUInt32BE(16);
            header.channels = body.readUInt32BE(24);
            header.bitsPerSample = body.readUInt32BE(28);
        }
        else if ("pakt" === id)
            validFrames = Number(body.readBigInt64BE(8));
        else if ("data" === id)
            dataSize = size - 4; //an edit count comes first
        else if ("info" === id)
        {
            const strings = body.subarray(4).toString("utf8").split("\0");

            for (let at = 0; at + 1 < strings.length; at += 2)
                tags.set(strings[at]!.toUpperCase(), strings[at + 1]!);
        }

        offset += 12 + size;
    }

    const [codec, license] = cafCodecs[format] ?? [format, "other" as const];
    header.codec = "PCM" === codec ? codec + " " + header.bitsPerSample + "-bit" : codec;
    header.codecLicense = license;

    if ("PCM" !== codec && "ALAC" !== codec)
        header.bitsPerSample = 0;

    if (0 < header.sampleRate)
        header.seconds = "lpcm" === format && 0 < bytesPerPacket ? dataSize / bytesPerPacket / header.sampleRate : validFrames / header.sampleRate;

    applyTags(header, tags);
    return header;
}

//Native FLAC after an ID3v2 tag of tagSize bytes. Its metadata blocks, STREAMINFO first
async function readFlac(bytes: AudioBytes, tagSize: number): Promise<AudioHeader>
{
    const header = emptyHeader("FLAC", "FLAC", "free");
    header.previewType = "audio/flac";

    if (tagSize)
        applyTags(header, readId3v2(await bytes.read(0, Math.min(tagSize, maximumTagBytes))).tags);

    let offset = tagSize + 4;

    for (let index = 0; 256 > index && offset + 4 <= bytes.size; ++index)
    {
        const blockHeader = await bytes.read(offset, 4);
        const type = blockHeader.readUInt8(0) & 0x7F;
        const length = blockHeader.readUIntBE(1, 3);

        if (0 === type)
            applyStreamInfo(header, await bytes.read(offset + 4, length));
        else if (4 === type)
        {
            const comments = readVorbisComments(await bytes.read(offset + 4, length), 0);
            applyTags(header, comments.tags);
            header.cover ||= comments.cover;
            addDetail(header, "Vendor", comments.vendor);
        }
        else if (6 === type && !header.cover)
            header.cover = flacPicture(await bytes.read(offset + 4, length));

        offset += 4 + length;

        if (0 !== (blockHeader.readUInt8(0) & 0x80))
            break; //the last block
    }

    if (0 < header.seconds)
        header.bitRate = Math.round((bytes.size - offset) * 8 / header.seconds);

    return header;
}

//WavPack's first block header. The total samples and the flags holding the sample size, mono and the rate's index
function readWavPack(head: Buffer): AudioHeader
{
    const flags = head.readUInt32LE(24);
    const isHybrid = 0 !== (flags & 0x08);
    const header = emptyHeader("WavPack", isHybrid ? "WavPack (hybrid, lossy)" : "WavPack", "free");
    const rates = [6000, 8000, 9600, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000, 64000, 88200, 96000, 192000];
    header.sampleRate = rates[(flags >> 23) & 0xF] ?? 0;
    header.bitsPerSample = 0 !== (flags & 0x80) ? 32 : ((flags & 3) + 1) * 8;
    header.channels = 0 !== (flags & 0x04) ? 1 : 2;
    const totalSamples = head.readUInt32LE(12);

    if (0xFFFFFFFF !== totalSamples && 0 < header.sampleRate)
        header.seconds = totalSamples / header.sampleRate;

    addDetail(header, "Version", "0x" + head.readUInt16LE(8).toString(16));
    return header;
}

//ADX starts 80 00, then the offset of "(c)CRI", which ends the header
function isAdx(head: Buffer): boolean
{
    if (0x14 > head.length || 0x8000 !== head.readUInt16BE(0))
        return false;

    const dataOffset = head.readUInt16BE(2) + 4;
    return "(c)CRI" === head.toString("latin1", dataOffset - 6, dataOffset);
}

//CRI's ADX, and AHX in the same header, as the library's AudioMetadataReader reads them
function readAdx(head: Buffer): AudioHeader
{
    const encodingType = head.readUInt8(0x04);
    const isAhx = 0x10 === encodingType || 0x11 === encodingType;
    const header = emptyHeader(isAhx ? "AHX" : "ADX", isAhx ? "CRI AHX" : "CRI ADX", "other");
    const blockSize = head.readUInt8(0x05);
    header.channels = head.readUInt8(0x07);
    header.sampleRate = head.readUInt32BE(0x08);
    const totalSamples = head.readUInt32BE(0x0C);
    const version = head.readUInt8(0x12);
    const flags = head.readUInt8(0x13);
    const isEncrypted = 0x08 === flags || 0x09 === flags;
    const dataOffset = head.readUInt16BE(0x02) + 4;
    addDetail(header, "Version", version);
    addDetail(header, "Encoding type", encodingType);
    addDetail(header, "Block size", blockSize);
    addDetail(header, "Bits per sample", head.readUInt8(0x06));

    if (0 < header.sampleRate)
        header.seconds = totalSamples / header.sampleRate;

    if (isAhx)
        header.problem = "The library reads AHX's header, but doesn't decode its audio yet.";
    else if (isEncrypted)
        header.problem = "It's encrypted (type " + flags + "): without the game's key it decodes to noise.";
    else if (3 !== encodingType || 18 !== blockSize || 4 !== head.readUInt8(0x06))
        header.problem = "FFmpeg decodes only standard ADX (type 3, 18-byte blocks, 4 bits); this is type " + encodingType + ".";

    //The loop block: version 3's at 0x14, version 4's after the decoder history, each long enough only when the header is
    let loopsOffset = 0;

    if (3 === version)
        loopsOffset = dataOffset >= 6 + 0x14 + 0x18 ? 0x14 : 0;
    else if (4 === version)
    {
        const historySize = 1 < header.channels ? 4 * header.channels : 8;
        const ainfOffset = 0x18 + historySize + 4;
        const ainfSize = "AINF" === head.toString("latin1", ainfOffset, ainfOffset + 4) ? head.readUInt32BE(ainfOffset + 4) : 0;
        loopsOffset = dataOffset >= 6 + ainfSize + 0x18 + historySize + 0x18 ? 0x18 + historySize : 0;
    }

    if (0 < loopsOffset && loopsOffset + 0x18 <= head.length && 0 !== head.readUInt32BE(loopsOffset + 0x04))
        header.loop = { start: head.readUInt32BE(loopsOffset + 0x08), end: head.readUInt32BE(loopsOffset + 0x10), source: "ADX header" };

    return header;
}

//HCA masks its chunk names' top bits when encrypted
function hcaName(bytes: Buffer, at: number): string
{
    return at + 4 <= bytes.length ? String.fromCharCode(...bytes.subarray(at, at + 4).map(byte => byte & 0x7F)) : "";
}

//CRI's HCA: fmt (channels, rate, blocks), comp or dec (the block size), then loop, ciph and comm, as the library reads them
function readHca(head: Buffer): AudioHeader
{
    const header = emptyHeader("HCA", "CRI HCA", "other");
    const version = head.readUInt16BE(4);
    const headerSize = Math.min(head.readUInt16BE(6), head.length);
    addDetail(header, "Version", (version >> 8) + "." + (version & 0xFF));

    if ("fmt\0" !== hcaName(head, 8) || 24 > headerSize)
    {
        header.problem = "Its header has no fmt chunk.";
        return header;
    }

    header.channels = head.readUInt8(12);
    header.sampleRate = head.readUIntBE(13, 3);
    const blocks = head.readUInt32BE(16);
    addDetail(header, "Encoder delay", head.readUInt16BE(20));
    addDetail(header, "Padding", head.readUInt16BE(22));

    //Every block decodes to 1024 samples, the encoder's delay and padding kept, as FFmpeg decodes them
    if (0 < header.sampleRate)
        header.seconds = blocks * 1024 / header.sampleRate;

    let offset = 24;
    let blockSize = 0;

    if ("comp" === hcaName(head, offset) || "dec\0" === hcaName(head, offset))
    {
        blockSize = head.readUInt16BE(offset + 4);
        offset += "comp" === hcaName(head, offset) ? 16 : 12;
    }

    addDetail(header, "Block size", blockSize);

    if (0 < blockSize && 0 < header.sampleRate)
        header.bitRate = Math.round(blockSize * 8 * header.sampleRate / 1024);

    let cipher = 0;

    while (offset + 4 <= headerSize)
    {
        const name = hcaName(head, offset);

        if ("vbr\0" === name || "rva\0" === name)
            offset += 8;
        else if ("ath\0" === name)
            offset += 6;
        else if ("loop" === name && offset + 16 <= headerSize)
        {
            const startBlock = head.readUInt32BE(offset + 4);
            const endBlock = head.readUInt32BE(offset + 8);

            //The end block is the last that plays, its padding the samples of it after the loop
            if (endBlock >= startBlock)
                header.loop = { start: startBlock * 1024 + head.readUInt16BE(offset + 12), end: (endBlock + 1) * 1024 - head.readUInt16BE(offset + 14), source: "HCA header" };

            offset += 16;
        }
        else if ("ciph" === name && offset + 6 <= headerSize)
        {
            cipher = head.readUInt16BE(offset + 4);
            offset += 6;
        }
        else if ("comm" === name && offset + 5 <= headerSize)
        {
            const length = Math.min(head.readUInt8(offset + 4), headerSize - offset - 5);
            addDetail(header, "Comment", fixedText(head, offset + 5, offset + 5 + length));
            offset += 5 + length;
        }
        else
            break; //the padding, or a chunk the library doesn't know either
    }

    addDetail(header, "Cipher", 0 === cipher ? "" : 1 === cipher ? "1 (fixed table)" : String(cipher));

    if (56 === cipher)
        header.problem = "It's encrypted with a key (cipher 56): it plays only with the game's key, given to OpenAudioFile as an HcaKey.";

    return header;
}

function moduleHeader(codec: string, title: string): AudioHeader
{
    const header = emptyHeader("Tracker module", codec, "free");
    header.isModule = true;
    header.title = title;
    return header;
}

//Impulse Tracker. The counts after the title, the tracker that saved it, and 64 channel pans, 128 and over switched off
function readImpulseTracker(head: Buffer): AudioHeader
{
    const header = moduleHeader("Impulse Tracker", fixedText(head, 4, 30));
    const tracker = head.readUInt16LE(0x28);
    const trackers: Readonly<Record<number, string>> = { 0x0: "Impulse Tracker " + ((tracker >> 8) & 0xF) + "." + (tracker & 0xFF).toString(16).padStart(2, "0"), 0x1: "Schism Tracker", 0x5: "OpenMPT" };
    addDetail(header, "Tracker", trackers[tracker >> 12] ?? "");
    addDetail(header, "Channels", [...head.subarray(0x40, 0x80)].filter(pan => 128 > pan).length);
    addDetail(header, "Orders", head.readUInt16LE(0x20));
    addDetail(header, "Instruments", head.readUInt16LE(0x22));
    addDetail(header, "Samples", head.readUInt16LE(0x24));
    addDetail(header, "Patterns", head.readUInt16LE(0x26));
    return header;
}

function readFastTracker(head: Buffer): AudioHeader
{
    const header = moduleHeader("FastTracker 2", fixedText(head, 17, 37));
    addDetail(header, "Tracker", fixedText(head, 38, 58));
    addDetail(header, "Channels", head.readUInt16LE(68));
    addDetail(header, "Orders", head.readUInt16LE(64));
    addDetail(header, "Patterns", head.readUInt16LE(70));
    addDetail(header, "Instruments", head.readUInt16LE(72));
    return header;
}

//Scream Tracker 3: 32 channel settings, 16 and over unused
function readScreamTracker(head: Buffer): AudioHeader
{
    const header = moduleHeader("Scream Tracker 3", fixedText(head, 0, 28));
    const tracker = head.readUInt16LE(0x28);
    const trackers: Readonly<Record<number, string>> = { 0x1: "Scream Tracker " + ((tracker >> 8) & 0xF) + "." + (tracker & 0xFF).toString(16).padStart(2, "0"), 0x3: "Impulse Tracker", 0x5: "OpenMPT" };
    addDetail(header, "Tracker", trackers[tracker >> 12] ?? "");
    addDetail(header, "Channels", [...head.subarray(0x40, 0x60)].filter(setting => 16 > setting).length);
    addDetail(header, "Orders", head.readUInt16LE(0x20));
    addDetail(header, "Instruments", head.readUInt16LE(0x22));
    addDetail(header, "Patterns", head.readUInt16LE(0x24));
    return header;
}

//A ProTracker module's channel count, by the signature at 1080. 0 for none
function proTrackerChannels(signature: string): number
{
    if (["M.K.", "M!K!", "M&K!", "N.T.", "FLT4", "4CHN"].includes(signature))
        return 4;

    if (["FLT8", "8CHN", "OKTA", "OCTA", "CD81"].includes(signature))
        return 8;

    const counted = /^(\d)CHN$/.exec(signature) ?? /^(\d\d)C[HN]$/.exec(signature);
    return counted ? Number(counted[1]) : 0;
}

function readProTracker(head: Buffer): AudioHeader
{
    const header = moduleHeader("ProTracker", fixedText(head, 0, 20));
    addDetail(header, "Channels", proTrackerChannels(head.toString("latin1", 1080, 1084)));
    addDetail(header, "Orders", head.readUInt8(950));
    addDetail(header, "Patterns", Math.max(...head.subarray(952, 1080)) + 1);
    addDetail(header, "Samples", 31);
    return header;
}

//A GUID as ASF stores it: the first three groups little-endian.
function guid(text: string): Buffer
{
    const bytes = Buffer.from(text.replace(/-/g, ""), "hex");
    return Buffer.concat([bytes.subarray(0, 4).reverse(), bytes.subarray(4, 6).reverse(), bytes.subarray(6, 8).reverse(), bytes.subarray(8)]);
}

const asfGuids =
{
    header: guid("75B22630-668E-11CF-A6D9-00AA0062CE6C"),
    fileProperties: guid("8CABDCA1-A947-11CF-8EE4-00C00C205365"),
    streamProperties: guid("B7DC0791-A9B7-11CF-8EE6-00C00C205365"),
    audioMedia: guid("F8699E40-5B4D-11CF-A8FD-00805F5C442B"),
    contentDescription: guid("75B22633-668E-11CF-A6D9-00AA0062CE6C")
};

//WMA: the header object's children. File properties (the play duration, less the preroll), the audio stream's
//WAVEFORMATEX and the content description (title, author)
async function readAsf(bytes: AudioBytes): Promise<AudioHeader>
{
    const header = emptyHeader("WMA", "", "other");
    header.previewType = "audio/x-ms-wma";
    const size = Number((await bytes.read(16, 8)).readBigUInt64LE(0));
    const objects = await bytes.read(0, Math.min(size, maximumChunkBytes));

    for (let at = 30; at + 24 <= objects.length;)
    {
        const id = objects.subarray(at, at + 16);
        const length = Number(objects.readBigUInt64LE(at + 16));

        if (24 > length)
            break;

        if (id.equals(asfGuids.fileProperties))
            header.seconds = Math.max(0, Number(objects.readBigUInt64LE(at + 64)) / 1e7 - Number(objects.readBigUInt64LE(at + 80)) / 1000);
        else if (id.equals(asfGuids.streamProperties) && objects.subarray(at + 24, at + 40).equals(asfGuids.audioMedia))
        {
            const format = at + 78;
            const formatTag = objects.readUInt16LE(format);
            const [codec, license] = waveCodecs[formatTag] ?? ["format 0x" + formatTag.toString(16).padStart(4, "0"), "other" as const];
            header.codec = codec;
            header.codecLicense = license;
            header.channels = objects.readUInt16LE(format + 2);
            header.sampleRate = objects.readUInt32LE(format + 4);
            header.bitRate = objects.readUInt32LE(format + 8) * 8;
        }
        else if (id.equals(asfGuids.contentDescription))
        {
            const titleLength = objects.readUInt16LE(at + 24);
            const authorLength = objects.readUInt16LE(at + 26);
            const text = (start: number, length: number) => objects.toString("utf16le", start, start + length).replace(/\0+$/, "");
            header.title = text(at + 34, titleLength);
            header.artist = text(at + 34 + titleLength, authorLength);
        }

        at += length;
    }

    return header;
}