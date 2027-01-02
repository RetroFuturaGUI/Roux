import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { audioVerdict, readAudioHeader, type AudioBuildSettings } from "../audio/AudioFile.js";
import { bufferBytes, type AudioHeader } from "../audio/AudioTags.js";
import { AssetSession } from "../project/Assets.js";

//Audio files built in memory, each with answers known from how it was built. The headers Roux reads, and no audio

const royaltyFreeOnly: AudioBuildSettings = { hasTrackerModules: true, allowsNonRoyaltyFreeCodecs: false };

const read = (file: Buffer) => readAudioHeader(bufferBytes(file));
const ascii = (text: string) => Buffer.from(text, "latin1");
const zeros = (length: number) => Buffer.alloc(length);

function u8(value: number): Buffer
{
    return Buffer.from([value]);
}

function le16(value: number): Buffer
{
    const bytes = Buffer.alloc(2);
    bytes.writeUInt16LE(value);
    return bytes;
}

function be16(value: number): Buffer
{
    const bytes = Buffer.alloc(2);
    bytes.writeUInt16BE(value);
    return bytes;
}

function le32(value: number): Buffer
{
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(value);
    return bytes;
}

function be32(value: number): Buffer
{
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(value);
    return bytes;
}

function le64(value: number): Buffer
{
    const bytes = Buffer.alloc(8);
    bytes.writeBigUInt64LE(BigInt(value));
    return bytes;
}

function be64(value: number): Buffer
{
    const bytes = Buffer.alloc(8);
    bytes.writeBigUInt64BE(BigInt(value));
    return bytes;
}

function fixed(text: string, length: number): Buffer
{
    const bytes = Buffer.alloc(length);
    bytes.write(text, "latin1");
    return bytes;
}

function riffChunk(id: string, ...body: Buffer[]): Buffer
{
    const joined = Buffer.concat(body);
    return Buffer.concat([ascii(id), le32(joined.length), joined, zeros(joined.length & 1)]);
}

function aiffChunk(id: string, ...body: Buffer[]): Buffer
{
    const joined = Buffer.concat(body);
    return Buffer.concat([ascii(id), be32(joined.length), joined, zeros(joined.length & 1)]);
}

//An MP4 box, and one with a version and flags.
function box(type: string, ...body: Buffer[]): Buffer
{
    const joined = Buffer.concat(body);
    return Buffer.concat([be32(8 + joined.length), ascii(type), joined]);
}

function fullBox(type: string, ...body: Buffer[]): Buffer
{
    return box(type, zeros(4), ...body);
}

//A Matroska element: its id as written, then its size as an eight-byte variable-size integer.
function ebml(id: number, ...body: Buffer[]): Buffer
{
    const joined = Buffer.concat(body);
    const idLength = 0x100 > id ? 1 : 0x10000 > id ? 2 : 0x1000000 > id ? 3 : 4;
    const idBytes = Buffer.alloc(idLength);
    idBytes.writeUIntBE(id, 0, idLength);
    const size = Buffer.alloc(8);
    size.writeBigUInt64BE(BigInt(joined.length));
    size[0] = 0x01;
    return Buffer.concat([idBytes, size, joined]);
}

function float64(value: number): Buffer
{
    const bytes = Buffer.alloc(8);
    bytes.writeDoubleBE(value);
    return bytes;
}

//An Ogg page holding one packet.
function oggPage(packet: Buffer, granule: number, sequence: number, headerType = 0): Buffer
{
    const lacing = [...Array(Math.floor(packet.length / 255)).fill(255), packet.length % 255];
    const granuleBytes = Buffer.alloc(8);
    granuleBytes.writeBigInt64LE(BigInt(granule));
    return Buffer.concat([ascii("OggS"), u8(0), u8(headerType), granuleBytes, le32(7), le32(sequence), zeros(4), u8(lacing.length), Buffer.from(lacing), packet]);
}

function vorbisComments(vendor: string, ...comments: string[]): Buffer
{
    return Buffer.concat([le32(vendor.length), ascii(vendor), le32(comments.length), ...comments.map(comment => Buffer.concat([le32(Buffer.byteLength(comment)), Buffer.from(comment)]))]);
}

function detail(header: AudioHeader, name: string): string | undefined
{
    return header.details.find(entry => entry.name === name)?.value;
}

test("reads a WAV file's format, length, INFO title and smpl loop", async () =>
{
    const format = Buffer.concat([le16(1), le16(2), le32(44100), le32(176400), le16(4), le16(16)]);
    const sampler = Buffer.concat([zeros(28), le32(1), le32(0), le32(0), le32(0), le32(1000), le32(40999), le32(0), le32(0)]);
    const info = riffChunk("LIST", ascii("INFO"), riffChunk("INAM", ascii("Theme\0")));
    const body = Buffer.concat([ascii("WAVE"), riffChunk("fmt ", format), riffChunk("data", zeros(176400)), info, riffChunk("smpl", sampler)]);
    const header = await read(Buffer.concat([ascii("RIFF"), le32(body.length), body]));

    assert.equal(header.format, "WAV");
    assert.equal(header.codec, "PCM 16-bit");
    assert.equal(header.seconds, 1);
    assert.equal(header.sampleRate, 44100);
    assert.equal(header.channels, 2);
    assert.equal(header.bitRate, 1411200);
    assert.equal(header.title, "Theme");
    assert.deepEqual(header.loop, { start: 1000, end: 41000, source: "WAV smpl chunk" }, "the smpl chunk's end is the last sample that plays");
    assert.equal(header.previewType, "audio/wav");
});

test("reads an AIFF file's extended sample rate, name and sustain loop between markers", async () =>
{
    //22050 as an 80-bit extended number: exponent 14, the mantissa's top bit first
    const rate = Buffer.concat([be16(16383 + 14), be32(22050 * 2 ** 17), be32(0)]);
    const marker = (id: number, position: number) => Buffer.concat([be16(id), be32(position), u8(0), u8(0)]);
    const instrument = Buffer.concat([zeros(8), be16(1), be16(1), be16(2), zeros(6)]);
    const body = Buffer.concat(
    [
        ascii("AIFF"),
        aiffChunk("COMM", be16(1), be32(22050), be16(16), rate),
        aiffChunk("NAME", ascii("Bell")),
        aiffChunk("MARK", be16(2), marker(1, 100), marker(2, 2000)),
        aiffChunk("INST", instrument),
        aiffChunk("SSND", zeros(8 + 44100))
    ]);
    const header = await read(Buffer.concat([ascii("FORM"), be32(body.length), body]));

    assert.equal(header.format, "AIFF");
    assert.equal(header.codec, "PCM big-endian 16-bit");
    assert.equal(header.sampleRate, 22050);
    assert.equal(header.seconds, 1);
    assert.equal(header.title, "Bell");
    assert.deepEqual(header.loop, { start: 100, end: 2000, source: "AIFF INST sustain loop" });
});

test("reads a FLAC file's STREAMINFO and Vorbis comments", async () =>
{
    const packed = Buffer.alloc(8);
    packed.writeBigUInt64BE((48000n << 44n) | (1n << 41n) | (23n << 36n) | 96000n);
    const streamInfo = Buffer.concat([be16(4096), be16(4096), zeros(6), packed, zeros(16)]);
    const comments = vorbisComments("roux", "TITLE=Waves", "artist=Roux");
    const header = await read(Buffer.concat([ascii("fLaC"), u8(0), Buffer.from([0, 0, 34]), streamInfo, u8(0x84), Buffer.from([0, 0, comments.length]), comments, zeros(1000)]));

    assert.equal(header.format, "FLAC");
    assert.equal(header.seconds, 2);
    assert.equal(header.sampleRate, 48000);
    assert.equal(header.channels, 2);
    assert.equal(header.bitsPerSample, 24);
    assert.equal(header.title, "Waves");
    assert.equal(header.artist, "Roux", "comment names are case-insensitive");
    assert.equal(detail(header, "Vendor"), "roux");
    assert.equal(detail(header, "Audio MD5"), undefined, "an encoder that computed no MD5 leaves zeros");
});

test("reads Ogg Opus and Vorbis: the stream's headers, its comments' loop and the last page's granule position", async () =>
{
    const opusHead = Buffer.concat([ascii("OpusHead"), u8(1), u8(2), le16(312), le32(44100), le16(0), u8(0)]);
    const opusTags = Buffer.concat([ascii("OpusTags"), vorbisComments("roux", "LOOPSTART=48000", "LOOPLENGTH=96000")]);
    const opus = await read(Buffer.concat([oggPage(opusHead, 0, 0, 2), oggPage(opusTags, 0, 1), oggPage(zeros(300), 312 + 3 * 48000, 2, 4)]));

    assert.equal(opus.format, "Opus");
    assert.equal(opus.seconds, 3, "the granule position counts the pre-skip too");
    assert.equal(opus.sampleRate, 48000);
    assert.deepEqual(opus.loop, { start: 48000, end: 144000, source: "LOOPSTART/LOOPLENGTH tags" });
    assert.equal(detail(opus, "Input sample rate"), "44100");
    assert.equal(opus.previewType, "audio/ogg; codecs=opus");

    const identification = Buffer.concat([ascii("\x01vorbis"), le32(0), u8(2), le32(44100), le32(0), le32(160000), le32(0), u8(0xB8), u8(1)]);
    const comment = Buffer.concat([ascii("\x03vorbis"), vorbisComments("roux", "TITLE=Tide"), u8(1)]);
    const vorbis = await read(Buffer.concat([oggPage(identification, 0, 0, 2), oggPage(comment, 0, 1), oggPage(zeros(600), 88200, 2, 4)]));

    assert.equal(vorbis.format, "Ogg Vorbis");
    assert.equal(vorbis.seconds, 2);
    assert.equal(vorbis.bitRate, 160000, "the nominal bit rate");
    assert.equal(vorbis.title, "Tide");
    assert.equal(detail(vorbis, "Block sizes"), "256 / 2048");
});

test("reads an MP3's ID3v2.4 title, its Xing frame count and LAME's delay and padding, and estimates one without", async () =>
{
    const title = Buffer.concat([u8(3), ascii("Run")]);
    const frames = Buffer.concat([ascii("TIT2"), be32(title.length), zeros(2), title]);
    const tag = Buffer.concat([ascii("ID3"), u8(4), u8(0), u8(0), be32(frames.length), frames]);

    //MPEG 1 layer III, 128 kbit/s, 44.1 kHz, stereo: 417 bytes a frame, Xing after 32 bytes of side information
    const frameHeader = Buffer.from([0xFF, 0xFB, 0x90, 0x00]);
    const lame = Buffer.concat([ascii("LAME3.100"), zeros(12), Buffer.from([0x24, 0x03, 0xE8])]);
    const xing = Buffer.concat([ascii("Xing"), be32(3), be32(100), be32(41700), lame]);
    const first = Buffer.concat([frameHeader, zeros(32), xing]);
    const frame = Buffer.concat([first, zeros(417 - first.length)]);
    const second = Buffer.concat([frameHeader, zeros(413)]);
    const header = await read(Buffer.concat([tag, frame, second]));

    assert.equal(header.format, "MP3");
    assert.equal(header.title, "Run");
    assert.equal(header.sampleRate, 44100);
    assert.equal(header.seconds, (100 * 1152 - 576 - 1000) / 44100);
    assert.equal(header.isEstimate, false);
    assert.equal(detail(header, "LAME tag"), "LAME3.100");
    assert.equal(detail(header, "VBR header"), "Xing (VBR)");
    assert.equal(detail(header, "ID3v2 version"), "2.4");

    //Without a frame count, the duration follows from the bit rate
    const plain = await read(Buffer.concat([frameHeader, zeros(413), frameHeader, zeros(413)]));
    assert.equal(plain.isEstimate, true);
    assert.equal(plain.seconds, 834 * 8 / 128000);
    assert.equal(plain.bitRate, 128000);
});

test("reads ADTS AAC, whose codec needs a patent licence, and asks the project's codec setting about it", async () =>
{
    const frame = Buffer.concat([Buffer.from([0xFF, 0xF1, 0x50, 0x80, 25, 0x1F, 0xFC]), zeros(193)]);
    const header = await read(Buffer.concat(Array(10).fill(frame)));

    assert.equal(header.format, "ADTS");
    assert.equal(header.codec, "AAC LC");
    assert.equal(header.channels, 2);
    assert.equal(header.isEstimate, true);
    assert.equal(header.seconds, 10 * 1024 / 44100);

    const refused = audioVerdict(header, royaltyFreeOnly);
    assert.equal(refused.plays, false);
    assert.match(refused.playNote, /patent licence/);

    const allowed = audioVerdict(header, { hasTrackerModules: true, allowsNonRoyaltyFreeCodecs: true });
    assert.equal(allowed.plays, true);
    assert.match(allowed.playNote, /taking on its patent licences/);
});

test("reads an M4A's sound track, its esds bit rate and iTunes title", async () =>
{
    const handler = fullBox("hdlr", zeros(4), ascii("soun"), zeros(13));
    const mdhd = fullBox("mdhd", zeros(8), be32(44100), be32(88200), zeros(4));
    const esds = fullBox("esds",
        Buffer.from([0x03, 25]), be16(1), u8(0),
        Buffer.from([0x04, 17, 0x40, 0x15]), zeros(3), be32(128000), be32(128000),
        Buffer.from([0x05, 2, 0x12, 0x10]));
    const entry = box("mp4a", zeros(6), be16(1), be16(0), zeros(6), be16(2), be16(16), zeros(4), be32(44100 * 65536), esds);
    const track = box("trak", box("mdia", handler, mdhd, box("minf", box("stbl", fullBox("stsd", be32(1), entry)))));
    const items = box("ilst", box("©nam", box("data", be32(1), zeros(4), ascii("Song"))));
    const moov = box("moov", track, box("udta", fullBox("meta", fullBox("hdlr", zeros(4), ascii("mdir"), zeros(13)), items)));
    const header = await read(Buffer.concat([box("ftyp", ascii("M4A "), zeros(4)), box("mdat", zeros(64)), moov]));

    assert.equal(header.format, "M4A");
    assert.equal(header.codec, "AAC LC");
    assert.equal(header.codecLicense, "patented");
    assert.equal(header.seconds, 2);
    assert.equal(header.channels, 2);
    assert.equal(header.bitRate, 128000);
    assert.equal(header.title, "Song");
    assert.equal(header.previewType, "audio/mp4; codecs=\"mp4a.40.2\"");
    assert.equal(detail(header, "Brand"), "M4A");
});

test("reads WebM's Info, its audio track and the tags after a cluster", async () =>
{
    const header = await read(Buffer.concat(
    [
        ebml(0x1A45DFA3, ebml(0x4282, ascii("webm"))),
        ebml(0x18538067,
            ebml(0x1549A966, ebml(0x2AD7B1, Buffer.from([0x0F, 0x42, 0x40])), ebml(0x4489, float64(5000))),
            ebml(0x1654AE6B, ebml(0xAE, ebml(0x83, u8(2)), ebml(0x86, ascii("A_OPUS")), ebml(0xE1, ebml(0xB5, float64(48000)), ebml(0x9F, u8(2))))),
            ebml(0x1F43B675, zeros(100)),
            ebml(0x1254C367, ebml(0x7373, ebml(0x67C8, ebml(0x45A3, ascii("TITLE")), ebml(0x4487, ascii("Night"))))))
    ]));

    assert.equal(header.format, "WebM");
    assert.equal(header.codec, "Opus");
    assert.equal(header.seconds, 5);
    assert.equal(header.sampleRate, 48000);
    assert.equal(header.channels, 2);
    assert.equal(header.title, "Night");
    assert.equal(header.previewType, "audio/webm; codecs=opus");
});

test("reads CRI's ADX and HCA headers, their loops, and what keeps them from decoding", async () =>
{
    const adxHeader = Buffer.alloc(0x40);
    adxHeader.writeUInt16BE(0x8000, 0);
    adxHeader.writeUInt16BE(0x3C, 2);
    Buffer.from([3, 18, 4, 2]).copy(adxHeader, 4);
    adxHeader.writeUInt32BE(44100, 8);
    adxHeader.writeUInt32BE(441000, 12);
    adxHeader.writeUInt8(3, 0x12);
    adxHeader.writeUInt32BE(1, 0x18);
    adxHeader.writeUInt32BE(1000, 0x1C);
    adxHeader.writeUInt32BE(400000, 0x24);
    ascii("(c)CRI").copy(adxHeader, 0x3A);
    const adx = await read(Buffer.concat([adxHeader, zeros(100)]));

    assert.equal(adx.format, "ADX");
    assert.equal(adx.seconds, 10);
    assert.deepEqual(adx.loop, { start: 1000, end: 400000, source: "ADX header" });
    assert.equal(adx.problem, "");
    assert.equal(audioVerdict(adx, royaltyFreeOnly).plays, false, "ADX isn't on the royalty-free list");
    assert.equal(audioVerdict(adx, { hasTrackerModules: true, allowsNonRoyaltyFreeCodecs: true }).plays, true);

    //An encrypted HCA masks its chunk names' top bits
    const masked = (name: string) => Buffer.from([...ascii(name)].map(byte => byte | 0x80));
    const chunks = Buffer.concat(
    [
        masked("fmt\0"), u8(2), Buffer.from([0x00, 0xBB, 0x80]), be32(100), be16(0), be16(0),
        masked("comp"), be16(0x200), zeros(10),
        masked("loop"), be32(10), be32(49), be16(0), be16(0),
        masked("ciph"), be16(56)
    ]);
    const hca = await read(Buffer.concat([masked("HCA\0"), be16(0x0200), be16(8 + chunks.length + 2), chunks, zeros(2)]));

    assert.equal(hca.format, "HCA");
    assert.equal(hca.seconds, 100 * 1024 / 48000);
    assert.deepEqual(hca.loop, { start: 10240, end: 51200, source: "HCA header" });
    assert.equal(detail(hca, "Version"), "2.0");
    const verdict = audioVerdict(hca, { hasTrackerModules: true, allowsNonRoyaltyFreeCodecs: true });
    assert.equal(verdict.plays, false, "no setting decodes it without the game's key");
    assert.match(verdict.playNote, /game's key/);
});

test("reads tracker modules' titles, trackers and channels, which play when the project has TrackerModules", async () =>
{
    const it = Buffer.alloc(0xC0);
    ascii("IMPM").copy(it);
    fixed("Space Debris", 26).copy(it, 4);
    it.writeUInt16LE(10, 0x20);
    it.writeUInt16LE(0x5130, 0x28);
    it.fill(32, 0x40, 0x48);
    it.fill(160, 0x48, 0x80);
    const impulse = await read(it);

    assert.equal(impulse.isModule, true);
    assert.equal(impulse.codec, "Impulse Tracker");
    assert.equal(impulse.title, "Space Debris");
    assert.equal(detail(impulse, "Tracker"), "OpenMPT");
    assert.equal(detail(impulse, "Channels"), "8", "channels with 128 or more are switched off");
    assert.equal(audioVerdict(impulse, royaltyFreeOnly).plays, true);

    const without = audioVerdict(impulse, { hasTrackerModules: false, allowsNonRoyaltyFreeCodecs: true });
    assert.equal(without.plays, false);
    assert.match(without.playNote, /TrackerModules/);

    const xm = await read(Buffer.concat([ascii("Extended Module: "), fixed("Bounce", 20), u8(0x1A), fixed("FastTracker v2.00", 20), le16(0x104), le32(276), le16(12), le16(0), le16(6), le16(4), le16(2), zeros(200)]));
    assert.equal(xm.codec, "FastTracker 2");
    assert.equal(xm.title, "Bounce");
    assert.equal(detail(xm, "Channels"), "6");

    const s3m = Buffer.alloc(0x60);
    fixed("Second Reality", 28).copy(s3m);
    ascii("SCRM").copy(s3m, 0x2C);
    s3m.writeUInt16LE(0x1320, 0x28);
    Buffer.from([0, 1, 2, 3]).copy(s3m, 0x40);
    s3m.fill(255, 0x44, 0x60);
    const scream = await read(s3m);
    assert.equal(scream.codec, "Scream Tracker 3");
    assert.equal(detail(scream, "Tracker"), "Scream Tracker 3.20");
    assert.equal(detail(scream, "Channels"), "4");

    const mod = Buffer.alloc(1084 + 1024);
    fixed("drum loop", 20).copy(mod);
    mod.writeUInt8(2, 950);
    mod.writeUInt8(3, 953);
    ascii("M.K.").copy(mod, 1080);
    const pro = await read(mod);
    assert.equal(pro.codec, "ProTracker");
    assert.equal(detail(pro, "Patterns"), "4");
    assert.equal(detail(pro, "Channels"), "4");
});

test("reads WavPack, CAF and WMA headers", async () =>
{
    const wavPack = Buffer.concat([ascii("wvpk"), le32(100), le16(0x410), zeros(2), le32(88200), le32(0), le32(0), le32(1 | (9 << 23)), zeros(80)]);
    const wv = await read(wavPack);
    assert.equal(wv.format, "WavPack");
    assert.equal(wv.seconds, 2);
    assert.equal(wv.bitsPerSample, 16);
    assert.equal(wv.channels, 2);

    const description = Buffer.concat([float64(48000), ascii("lpcm"), be32(0), be32(4), be32(1), be32(2), be32(16)]);
    const caf = await read(Buffer.concat([ascii("caff"), be16(1), be16(0), ascii("desc"), be64(32), description, ascii("data"), be64(4 + 192000), zeros(4 + 192000)]));
    assert.equal(caf.format, "CAF");
    assert.equal(caf.codec, "PCM 16-bit");
    assert.equal(caf.seconds, 1);

    const guid = (text: string) =>
    {
        const bytes = Buffer.from(text.replace(/-/g, ""), "hex");
        return Buffer.concat([bytes.subarray(0, 4).reverse(), bytes.subarray(4, 6).reverse(), bytes.subarray(6, 8).reverse(), bytes.subarray(8)]);
    };
    const object = (id: string, ...body: Buffer[]) => Buffer.concat([guid(id), le64(24 + Buffer.concat(body).length), ...body]);
    const fileProperties = object("8CABDCA1-A947-11CF-8EE4-00C00C205365", zeros(40), le64(5e7), zeros(8), le64(3000), zeros(16));
    const waveFormat = Buffer.concat([le16(0x161), le16(2), le32(44100), le32(16000), le16(0), le16(16)]);
    const stream = object("B7DC0791-A9B7-11CF-8EE6-00C00C205365", guid("F8699E40-5B4D-11CF-A8FD-00805F5C442B"), zeros(16), zeros(8), le32(waveFormat.length), le32(0), zeros(2), zeros(4), waveFormat);
    const title = Buffer.from("Sky\0", "utf16le");
    const author = Buffer.from("Band\0", "utf16le");
    const content = object("75B22633-668E-11CF-A6D9-00AA0062CE6C", le16(title.length), le16(author.length), le16(0), le16(0), le16(0), title, author);
    const children = Buffer.concat([fileProperties, stream, content]);
    const wma = await read(Buffer.concat([guid("75B22630-668E-11CF-A6D9-00AA0062CE6C"), le64(30 + children.length), le32(3), zeros(2), children]));
    assert.equal(wma.format, "WMA");
    assert.equal(wma.codec, "Windows Media Audio 2");
    assert.equal(wma.seconds, 2, "the play duration less the preroll");
    assert.equal(wma.bitRate, 128000);
    assert.equal(wma.title, "Sky");
    assert.equal(wma.artist, "Band");
});

test("says so for a file it doesn't know, or one cut short", async () =>
{
    const unknown = await read(ascii("just some text, no audio at all"));
    assert.equal(unknown.format, "");
    assert.equal(audioVerdict(unknown, royaltyFreeOnly).plays, false);

    const cut = await read(Buffer.concat([ascii("RIFF"), le32(100), ascii("WAVE"), ascii("fmt "), le32(16), le16(1)]));
    assert.equal(audioVerdict(cut, royaltyFreeOnly).plays, false);
});

test("the audio view lists audio files, reads one and sends it in pieces, and takes added ones into Audio/", async () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-audio-"));

    try
    {
        mkdirSync(path.join(folder, "Assets", "Audio"), { recursive: true });
        mkdirSync(path.join(folder, "Assets", "Images"), { recursive: true });
        const opus = Buffer.concat([oggPage(Buffer.concat([ascii("OpusHead"), u8(1), u8(2), le16(0), le32(48000), le16(0), u8(0)]), 0, 0, 2), oggPage(Buffer.concat([ascii("OpusTags"), vorbisComments("roux")]), 0, 1), oggPage(zeros(100), 96000, 2, 4)]);
        writeFileSync(path.join(folder, "Assets", "Audio", "Theme.ogg"), opus);
        writeFileSync(path.join(folder, "Assets", "Images", "Logo.png"), Buffer.from([137, 80, 78, 71]));
        mkdirSync(path.join(folder, "RetroFuturaGUI", "Resources", "Audio"), { recursive: true });
        writeFileSync(path.join(folder, "RetroFuturaGUI", "Resources", "Audio", "Click.wav"), "");
        const session = new AssetSession(folder, async () => ["Assets"], async () => ({ ...royaltyFreeOnly, platforms: ["Windows"] }));

        const list = await session.list("audio");
        assert.equal(list.destination, "Assets/Audio");
        assert.ok(list.extensions.includes(".ogg") && !list.extensions.includes(".png"), "audio only");
        assert.deepEqual(list.sections.map(section => section.files.map(file => file.reference)), [["Assets.Audio.Theme.ogg"], ["RetroFuturaGUI.Audio.Click.wav"]]);

        const info = await session.audioInfo("Assets", "Audio/Theme.ogg");
        assert.equal(info.format, "Opus");
        assert.equal(info.seconds, 2);
        assert.equal(info.plays, true);
        assert.deepEqual([info.isOnlyForConsoles, info.consoles], [false, []]);
        assert.ok(!("isModule" in info) && !("problem" in info), "the page gets the verdict, not the reader's own fields");

        //A console plays MP3 only, whatever the computers play
        const onConsole = new AssetSession(folder, async () => ["Assets"], async () => ({ ...royaltyFreeOnly, platforms: ["Windows", "GameCube"] }));
        const both = await onConsole.audioInfo("Assets", "Audio/Theme.ogg");
        assert.deepEqual([both.plays, both.isOnlyForConsoles, both.consoles], [true, false, [{ platform: "GameCube", plays: false, playNote: "The GameCube plays only MP3 files so far, and this file holds Opus. Save it as an MP3 to hear it there." }]]);

        const piece = await session.read("Assets", "Audio/Theme.ogg", 0);
        assert.equal(piece.size, opus.length);
        assert.deepEqual(Buffer.from(piece.data, "base64"), opus);
        await assert.rejects(session.audioInfo("Assets", "Images/Logo.png"), /isn't an audio file/);
        await assert.rejects(session.read("Assets", "../Assets/Audio/Theme.ogg", 0), /isn't in an asset folder/);

        assert.deepEqual(await session.clashes(["Theme.ogg", "New.ogg"], "audio"), { clashes: ["Theme.ogg"] });
        await assert.rejects(session.uploadStart("Logo.png", "keepBoth", "audio"), /isn't an audio file the library loads/);
        const { uploadId, savedAs } = await session.uploadStart("Theme.ogg", "keepBoth", "audio");
        assert.equal(savedAs, "Assets/Audio/Theme 2.ogg");
        await session.uploadChunk(uploadId, opus.toString("base64"));
        await session.uploadEnd(uploadId);
        assert.equal((await session.list("audio")).sections[0]!.files.length, 2);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});
