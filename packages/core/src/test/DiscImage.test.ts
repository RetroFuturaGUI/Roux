import { test } from "node:test";
import assert from "node:assert/strict";
import type { DiscSettings } from "@retrofuturagui/roux-protocol";
import { makeBanner, rgb5a3 } from "../disc/Banner.js";
import { makeDiscImage, makeFilesImage, discSize, type DiscContents, type DiscImage } from "../disc/DiscImage.js";
import { readPng } from "../disc/PngImage.js";
import { testApploader as apploader, testProgram as program } from "./TestDisc.js";
import { testPng } from "./TestPng.js";

const noText = { shortName: "", longName: "", shortMaker: "", longMaker: "", description: "" };
const disc: DiscSettings = { system: "", game: "Ma", region: "p", publisher: "my", consoleRegion: "", number: 1, version: 2, edge: "", layout: [] };

const contents = (change: Partial<DiscContents> = {}): DiscContents => ({ disc: disc, title: "MyApp", program: program(), apploader: apploader(), banner: makeBanner(undefined, "Europe", undefined, "MyApp", []), files: [], ...change });

function bytesOf(image: DiscImage): Buffer
{
    const bytes = Buffer.alloc(image.size);

    for (const { place, contents } of image.parts)
    {
        assert.ok(contents instanceof Uint8Array);
        bytes.set(contents, place);
    }

    return bytes;
}

function imageOf(change: Partial<DiscContents> = {}): Buffer
{
    const result = makeDiscImage(contents(change));
    assert.ok("image" in result, "problem" in result ? result.problem : "");
    return bytesOf(result.image);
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
    const banner = makeBanner(undefined, "Europe", picture, "MyApp", []);

    for (const [x, y] of [[0, 0], [3, 0], [0, 1], [4, 0], [95, 0], [0, 4], [50, 17], [95, 31]] as const)
    {
        const tile = Math.floor(y / 4) * 24 + Math.floor(x / 4);
        assert.equal(banner.readUInt16BE(0x20 + tile * 32 + (y % 4 * 4 + x % 4) * 2), 0x8000 | (x % 32) << 10 | y << 5 | x >> 5, x + ", " + y);
    }

    assert.ok(makeBanner(undefined, "Europe", undefined, "MyApp", []).subarray(0x20, 0x1820).every((byte, index) => (index % 2 ? 0 : 0x80) === byte), "black without a picture");
});

test("gives the banner one language or six, each text at its place", () =>
{
    const texts = [{ ...noText, language: "English", shortName: "MyApp", longMaker: "Café", description: "One\nTwo" }, { ...noText, language: "Dutch", shortName: "MijnApp" }, { ...noText, language: "Japanese", shortName: "アプリ" }];
    const europe = makeBanner({ image: "", texts: texts }, "Europe", undefined, "Project", ["Your Name"]);
    assert.deepEqual([europe.length, text(europe, 0, 4)], [0x1FA0, "BNR2"]);

    const at = (language: number) => [[0, 32], [32, 32], [64, 64], [128, 64], [192, 128]].map(([offset = 0, size = 0]) => text(europe, 0x1820 + language * 0x140 + offset, size));
    assert.deepEqual(at(0), ["MyApp", "Your Name", "Project", "Café", "One\nTwo"]);
    assert.deepEqual(at(1), at(0), "German takes the English");
    assert.deepEqual(at(5), ["MijnApp", "Your Name", "Project", "Café", "One\nTwo"]);

    const america = makeBanner({ image: "", texts: texts }, "America", undefined, "Project", ["Your Name"]);
    assert.deepEqual([america.length, text(america, 0, 4), text(america, 0x1820, 32)], [0x1960, "BNR1", "MyApp"]);

    const japan = makeBanner({ image: "", texts: texts.map(entry => ({ ...entry, longMaker: "" })) }, "Japan", undefined, "Project", ["Your Name"]);
    assert.deepEqual([japan.length, text(japan, 0, 4), text(japan, 0x1820, 32, "shift_jis")], [0x1960, "BNR1", "アプリ"]);

    assert.throws(() => makeBanner({ image: "", texts: [{ ...noText, language: "English", shortName: "x".repeat(32) }] }, "Europe", undefined, "MyApp", []), /doesn't fit/);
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

//Every file by its path read as the library does (source/Libogc/DiscFileTable.cpp)
function filesOn(image: Buffer): Record<string, string>
{
    const table = image.subarray(image.readUInt32BE(0x424), image.readUInt32BE(0x424) + image.readUInt32BE(0x428));
    const count = table.readUInt32BE(8);
    const files: Record<string, string> = {};
    const folders = [{ index: 0, end: count, path: "" }];

    for (let entry = 1; count > entry; ++entry)
    {
        while ((folders.at(-1)?.end ?? 0) <= entry)
            folders.pop();

        const [kindAndName, first, second] = [0, 4, 8].map(offset => table.readUInt32BE(entry * 12 + offset)) as [number, number, number];
        const start = count * 12 + (kindAndName & 0xFFFFFF);
        const name = (folders.at(-1)?.path ?? "") + table.toString("latin1", start, table.indexOf(0, start));

        if (0 === kindAndName >>> 24)
        {
            assert.equal(first % 4, 0);
            files[name] = image.toString("latin1", first, first + second);
            continue;
        }

        assert.equal(first, folders.at(-1)?.index, name + " knows the folder it's in");
        folders.push({ index: entry, end: second, path: name + "/" });
    }

    return files;
}

test("keeps the files beside the app in their folders", () =>
{
    const named = (name: string) => ({ name: name, contents: Buffer.from("in " + name) });
    const files = ["Assets/App.txt", "Assets/Ship/Hull.gx", "Resources/BG.gx", "Assets/Ship/Crew/Names.txt", "Assets/Empty.txt", "Assets/Z.txt"].map(named);
    const expected = Object.fromEntries(files.map(file => [file.name, file.contents.toString()]));
    const { "opening.bnr": banner, ...others } = filesOn(imageOf({ files: files }));
    assert.deepEqual(others, expected);
    assert.equal(banner, Buffer.from(contents().banner).toString("latin1"));

    const alone = makeFilesImage("MyApp", files);
    assert.ok("image" in alone);
    const image = bytesOf(alone.image);
    assert.deepEqual([filesOn(image), image.readUInt32BE(0x1C), image.readUInt32BE(0x420)], [expected, 0xC2339F3D, 0]);

    const problem = (...names: string[]) => { const made = makeFilesImage("MyApp", names.map(named)); return "problem" in made ? made.problem : ""; };
    assert.match(problem("Assets/../App.txt"), /names a folder outside/);
    assert.match(problem("Assets/" + "x".repeat(130)), /too long/);

    //The files are never read here, so the sizes can be anything
    const sized = (size: number) => makeFilesImage("MyApp", [{ name: "Assets/Big", contents: { file: "Big", size: size } }]);
    assert.ok("image" in sized(1459978240 - 0x2800));
    const big = sized(1459978240);
    assert.match("problem" in big ? big.problem : "", /too big for a disc by 1 MB\. It holds 1392 MB/);
    const many = makeFilesImage("MyApp", Array.from({ length: 20000 }, (_, index) => named("Assets/A file with a longer name " + index)));
    assert.match("problem" in many ? many.problem : "", /too many files for a disc/);
});

test("places the files in their order, behind the program or up to the disc's outer edge", () =>
{
    const files = ["Assets/App.txt", "Resources/BG.gx", "Assets/Ship/Ship.plgn", "Resources/Logo.gx", "Assets/Ship/Hull.gx"].map((name, index) => ({ name: name, contents: { file: name, size: 1000 * (index + 1) } }));
    const placed = (edge: string, given: DiscContents["files"] = files) =>
    {
        const made = makeDiscImage(contents({ disc: { ...disc, edge: edge }, files: given }));
        assert.ok("image" in made, "problem" in made ? made.problem : "");
        const parts = made.image.parts.slice(3); //behind the header, the apploader and the program
        const table = parts[0]?.contents;
        assert.ok(table instanceof Uint8Array);
        return { size: made.image.size, table: Buffer.from(table), parts: parts.slice(1).map(part => ({ place: part.place, name: part.contents instanceof Uint8Array ? "opening.bnr" : part.contents.file, size: part.contents instanceof Uint8Array ? part.contents.length : part.contents.size })) };
    };

    for (const edge of ["", "Inner", "Outer"])
    {
        const { table, parts, size } = placed(edge);
        assert.deepEqual(parts.map(part => part.name), ["opening.bnr", ...files.map(file => file.name)]);
        assert.ok(parts.every((part, index) => 0 === part.place % 0x100 && part.place + part.size <= (parts[index + 1]?.place ?? size)), "none lies in another");

        //The list names the same places
        const count = table.readUInt32BE(8);
        const entries = Array.from({ length: count }, (_, index) => [0, 4, 8].map(offset => table.readUInt32BE(index * 12 + offset))).filter(([kind = 0]) => 0 === kind >>> 24);
        assert.deepEqual(entries.map(([, place, length]) => place + " " + length).sort(), parts.map(part => part.place + " " + part.size).sort());
    }

    const [inner, outer] = [placed("Inner"), placed("Outer")];
    assert.ok(inner.size < 1024 * 1024);
    assert.equal(outer.size, discSize);
    assert.deepEqual(outer.parts.slice(0, 2), inner.parts.slice(0, 2), "what's read at the start stays beside the program");
    assert.ok(discSize - 0x100 < (outer.parts.at(-1)?.place ?? 0) + 5000 && (outer.parts[2]?.place ?? 0) > discSize - 16 * 1024);
    assert.ok(placed("Outer", files.slice(0, 1)).size < 1024 * 1024, "without other files the image stays small");

    //A full disc takes the same files at either edge
    const filled = (edge: string, size: number) => "image" in makeDiscImage(contents({ disc: { ...disc, edge: edge }, files: [{ name: "Assets/Big", contents: { file: "Big", size: size } }] }));
    assert.deepEqual([filled("Inner", discSize - 0x10000), filled("Outer", discSize - 0x10000), filled("Inner", discSize - 0x1000), filled("Outer", discSize - 0x1000)], [true, true, false, false]);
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

    //The file table and the 8 KB from 0x440 of the disc lie at the end of memory. The program clears from 0x80004040 here
    const free = 0x81800000 - 0x40 - 0x2000 - 0x80004040;
    assert.equal(problem({ program: program({ clearedSize: free }) }), "");
    assert.match(problem({ program: program({ clearedSize: free + 0x20 }) }), /needs 1 KB more memory/);
    assert.match(problem({ program: program({ dataAddress: 0x80004010 }) }), /aligned to 32 bytes/);
    assert.match(problem({ program: program({ dataSize: 0x400, sizeInFile: 0x40 }) }), /isn't a \.dol/);
    assert.match(problem({ program: Buffer.from("not a program") }), /isn't a \.dol/);
    assert.match(problem({ program: Buffer.alloc(0x200) }), /isn't a \.dol/);
    assert.match(problem({ apploader: apploader().subarray(0, 0x80) }), /apploader is damaged/);
});
