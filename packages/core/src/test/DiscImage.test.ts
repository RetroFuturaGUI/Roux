import { test } from "node:test";
import assert from "node:assert/strict";
import type { DiscSettings } from "@retrofuturagui/roux-protocol";
import { makeBanner, rgb5a3 } from "../disc/Banner.js";
import { makeDiscImage, type DiscContents } from "../disc/DiscImage.js";
import { readPng } from "../disc/PngImage.js";
import { testPng } from "./TestPng.js";

const noText = { shortName: "", longName: "", shortMaker: "", longMaker: "", description: "" };
const disc: DiscSettings = { system: "", game: "Ma", region: "p", publisher: "my", consoleRegion: "", number: 1, version: 2, bannerImage: "", texts: [] };

//A .dol with a text and a data section, and what it clears
function program(change: { dataAddress?: number; dataSize?: number; clearedSize?: number; sizeInFile?: number } = {}): Buffer
{
    const { dataAddress = 0x80004000, dataSize = 0x40, clearedSize = 0x1000, sizeInFile = dataSize } = change;
    const file = Buffer.alloc(0x100 + 0x20 + sizeInFile, 0xAB);
    file.fill(0, 0, 0x100);
    file.writeUInt32BE(0x100, 0x00);
    file.writeUInt32BE(0x80003100, 0x48);
    file.writeUInt32BE(0x20, 0x90);
    file.writeUInt32BE(0x120, 0x1C);
    file.writeUInt32BE(dataAddress, 0x64);
    file.writeUInt32BE(dataSize, 0xAC);
    file.writeUInt32BE(dataAddress + dataSize, 0xD8);
    file.writeUInt32BE(clearedSize, 0xDC);
    file.writeUInt32BE(0x80003100, 0xE0);
    return file;
}

function apploader(): Buffer
{
    const file = Buffer.alloc(0x120, 0xCD);
    file.writeUInt32BE(0x100, 0x14);
    return file;
}

const contents = (change: Partial<DiscContents> = {}): DiscContents => ({ disc: disc, title: "MyApp", program: program(), apploader: apploader(), banner: makeBanner(disc, undefined, "MyApp", []), ...change });

function imageOf(change: Partial<DiscContents> = {}): Buffer
{
    const result = makeDiscImage(contents(change));
    assert.ok("image" in result, "problem" in result ? result.problem : "");
    return result.image;
}

const text = (bytes: Buffer, offset: number, size: number, encoding = "windows-1252") => new TextDecoder(encoding).decode(bytes.subarray(offset, offset + size)).replace(/\0+$/, "");

test("reads every kind of PNG", () =>
{
    const [width, height] = [13, 11]; //so the last interlaced passes and the last byte of a row are cut short
    const pixels = (kind: Parameters<typeof testPng>[3], values: (x: number, y: number) => number[]) => Buffer.from(readPng(testPng(width, height, values, kind))?.pixels ?? []);
    const expected = (color: (x: number, y: number) => number[]) => Buffer.from(Array.from({ length: width * height }, (_, index) => color(index % width, Math.floor(index / width))).flat());

    for (const isInterlaced of [false, true])
    {
        const color = (x: number, y: number) => [x * 19, y * 23, (x * y * 7) % 256, 255 - x * 11];
        assert.deepEqual(pixels({ isInterlaced }, color), expected(color));
        assert.deepEqual(pixels({ isInterlaced, depth: 16 }, (x, y) => color(x, y).map(value => value * 257)), expected(color));

        //One color stands for transparent
        const clear = Buffer.from([0, 19, 0, 23, 0, 7]);
        assert.deepEqual(pixels({ isInterlaced, colorType: 2, transparency: clear }, (x, y) => color(x, y).slice(0, 3)), expected((x, y) => [...color(x, y).slice(0, 3), 1 === x && 1 === y ? 0 : 255]));
        assert.deepEqual(pixels({ isInterlaced, colorType: 4 }, (x, y) => [x * 19, y * 23]), expected((x, y) => [x * 19, x * 19, x * 19, y * 23]));

        for (const depth of [1, 2, 4, 8, 16])
        {
            const most = (1 << depth) - 1;
            const gray = (x: number, y: number) => (x * 5 + y * 3) % (most + 1);
            assert.deepEqual(pixels({ isInterlaced, colorType: 0, depth }, (x, y) => [gray(x, y)]), expected((x, y) => [...Array<number>(3).fill(Math.round(gray(x, y) * 255 / most)), 255]), "gray of " + depth + " bits");
        }

        for (const depth of [1, 2, 4, 8])
        {
            const count = Math.min(16, 1 << depth);
            const palette = Buffer.from(Array.from({ length: count * 3 }, (_, index) => index * 5));
            const place = (x: number, y: number) => (x + y) % count;
            assert.deepEqual(pixels({ isInterlaced, colorType: 3, depth, palette, transparency: Buffer.from([40]) }, (x, y) => [place(x, y)]),
                expected((x, y) => [place(x, y) * 15, place(x, y) * 15 + 5, place(x, y) * 15 + 10, 0 === place(x, y) ? 40 : 255]), "palette of " + depth + " bits");
        }
    }

    const whole = testPng(8, 8, () => [1, 2, 3, 4]);
    assert.equal(readPng(Buffer.from("GIF89a")), undefined);
    assert.equal(readPng(whole.subarray(0, 33)), undefined, "without its data");
    assert.equal(readPng(whole.subarray(0, whole.length - 30)), undefined, "cut off");
    assert.equal(readPng(testPng(8, 8, () => [0], { colorType: 3 })), undefined, "without its palette");
});

test("stores the banner's picture as the graphics chip reads it", () =>
{
    assert.deepEqual([rgb5a3(255, 255, 255, 255), rgb5a3(255, 0, 0, 255), rgb5a3(0, 255, 0, 255), rgb5a3(0, 0, 255, 255)], [0xFFFF, 0xFC00, 0x83E0, 0x801F]);
    assert.deepEqual([rgb5a3(255, 0, 0, 0), rgb5a3(255, 255, 255, 128), rgb5a3(0, 0, 255, 36)], [0x0F00, 0x4FFF, 0x100F]);

    //Every pixel told apart by its place: 5 bits of its column and 5 of its row, the column's rest in blue
    const picture = readPng(testPng(96, 32, (x, y) => [Math.round((x % 32) * 255 / 31), Math.round(y * 255 / 31), Math.round((x >> 5) * 255 / 31), 255]));
    const banner = makeBanner(disc, picture, "MyApp", []);

    for (const [x, y] of [[0, 0], [3, 0], [0, 1], [4, 0], [95, 0], [0, 4], [50, 17], [95, 31]] as const)
    {
        const tile = Math.floor(y / 4) * 24 + Math.floor(x / 4);
        assert.equal(banner.readUInt16BE(0x20 + tile * 32 + (y % 4 * 4 + x % 4) * 2), 0x8000 | (x % 32) << 10 | y << 5 | x >> 5, x + ", " + y);
    }

    assert.ok(makeBanner(disc, undefined, "MyApp", []).subarray(0x20, 0x1820).every((byte, index) => (index % 2 ? 0 : 0x80) === byte), "black without a picture");
});

test("gives the banner one language or six, each text at its place", () =>
{
    const texts = [{ ...noText, language: "English", shortName: "MyApp", longMaker: "Café", description: "One\nTwo" }, { ...noText, language: "Dutch", shortName: "MijnApp" }, { ...noText, language: "Japanese", shortName: "アプリ" }];
    const europe = makeBanner({ ...disc, texts: texts }, undefined, "Project", ["Your Name"]);
    assert.deepEqual([europe.length, text(europe, 0, 4)], [0x1FA0, "BNR2"]);

    const at = (language: number) => [[0, 32], [32, 32], [64, 64], [128, 64], [192, 128]].map(([offset = 0, size = 0]) => text(europe, 0x1820 + language * 0x140 + offset, size));
    assert.deepEqual(at(0), ["MyApp", "Your Name", "Project", "Café", "One\nTwo"]);
    assert.deepEqual(at(1), at(0), "German takes the English");
    assert.deepEqual(at(5), ["MijnApp", "Your Name", "Project", "Café", "One\nTwo"]);

    const america = makeBanner({ ...disc, region: "E", texts: texts }, undefined, "Project", ["Your Name"]);
    assert.deepEqual([america.length, text(america, 0, 4), text(america, 0x1820, 32)], [0x1960, "BNR1", "MyApp"]);

    const japan = makeBanner({ ...disc, region: "K", texts: texts.map(entry => ({ ...entry, longMaker: "" })) }, undefined, "Project", ["Your Name"]);
    assert.deepEqual([japan.length, text(japan, 0, 4), text(japan, 0x1820, 32, "shift_jis")], [0x1960, "BNR1", "アプリ"]);

    assert.throws(() => makeBanner({ ...disc, texts: [{ ...noText, language: "English", shortName: "x".repeat(32) }] }, undefined, "MyApp", []), /doesn't fit/);
});

test("puts a disc's parts where the console looks for them", () =>
{
    const image = imageOf();
    assert.equal(text(image, 0, 6), "GMapmy");
    assert.deepEqual([image[6], image[7], image.readUInt32BE(0x1C), text(image, 0x20, 0x3E0)], [1, 2, 0xC2339F3D, "MyApp"]);
    assert.equal(image.length % 0x800, 0);
    assert.deepEqual(image.subarray(0x2440, 0x2440 + 0x120), apploader());

    const [programOffset, tableOffset, tableSize] = [image.readUInt32BE(0x420), image.readUInt32BE(0x424), image.readUInt32BE(0x428)];
    assert.ok(0x2440 + 0x120 <= programOffset && 0 === programOffset % 0x20);
    assert.deepEqual(image.subarray(programOffset, programOffset + program().length), program());
    assert.ok(programOffset + program().length <= tableOffset && 0 === tableOffset % 4);
    assert.equal(image.readUInt32BE(0x42C), tableSize);

    //The root, then the banner, whose name is the first one
    const table = image.subarray(tableOffset, tableOffset + tableSize);
    assert.deepEqual([table.readUInt32BE(0), table.readUInt32BE(8), table.readUInt32BE(12), table.at(-1)], [0x01000000, 2, 0, 0]);
    assert.equal(table.subarray(24).toString("latin1"), "opening.bnr\0\0");
    const [place, size] = [table.readUInt32BE(16), table.readUInt32BE(20)];
    assert.ok(tableOffset + tableSize <= place && 0 === place % 0x20);
    assert.deepEqual(image.subarray(place, place + size), contents().banner);

    //The console's region, from the letter or as the project names it
    const region = (letter: string, consoleRegion = "") => imageOf({ disc: { ...disc, region: letter, consoleRegion: consoleRegion } }).readUInt32BE(0x458);
    assert.deepEqual([region("J"), region("K"), region("E"), region("p"), region("t"), region("t", "Japan")], [0, 0, 1, 2, 1, 0]);
    assert.equal(text(imageOf({ disc: { ...disc, system: "D" } }), 0, 1), "D");
});

test("refuses a program or an apploader the console couldn't load", () =>
{
    const problem = (change: Partial<DiscContents>) =>
    {
        const result = makeDiscImage(contents(change));
        return "problem" in result ? result.problem : "";
    };

    //The apploader's own memory begins at 0x81200000. What the program only clears may lie there
    assert.equal(problem({ program: program({ dataAddress: 0x81200000 - 0x40 }) }), "");
    assert.match(problem({ program: program({ dataAddress: 0x81200000 - 0x20 }) }), /too big for a disc by 1 KB: it reaches 0x81200020/);
    assert.match(problem({ program: program({ clearedSize: 0x01800000 }) }), /more memory than the console has/);
    assert.match(problem({ program: program({ dataAddress: 0x80004010 }) }), /aligned to 32 bytes/);
    assert.match(problem({ program: program({ dataSize: 0x400, sizeInFile: 0x40 }) }), /isn't a \.dol/);
    assert.match(problem({ program: Buffer.from("not a program") }), /isn't a \.dol/);
    assert.match(problem({ program: Buffer.alloc(0x200) }), /isn't a \.dol/);
    assert.match(problem({ apploader: apploader().subarray(0, 0x80) }), /apploader is damaged/);
});
