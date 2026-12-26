import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { blockCoverage, bufferSource, readCodePoints, readFontFaces, recognizedLicense, singleFace } from "../fonts/FontFile.js";
import { encodingCoverage } from "../fonts/Encodings.js";
import { bitmapEncodings } from "../project/Catalog.js";
import { FontSession } from "../fonts/FontSession.js";
import { subsetsOfBlock, type GoogleFonts } from "../fonts/GoogleFonts.js";
import type { InstalledFace, InstalledFonts } from "../fonts/InstalledFonts.js";
import { currentEnvironment } from "../setup/Environment.js";

const oflDescription = "This Font Software is licensed under the SIL Open Font License, Version 1.1.";

interface TestFace
{
    family: string;
    style: string;
    weight: number;
    selection: number; //OS/2 fsSelection: 1 italic, 0x200 oblique
    fsType?: number;
    description: string;
    ranges: [number, number][];
}

//A font file with the tables Roux reads. names, OS/2 and a format 4 character map
function fontFile(face: TestFace, base = 0): Buffer
{
    const names: [number, string][] = [[1, face.family], [2, face.style], [4, face.family + " " + face.style], [13, face.description]];
    const strings = names.map(([, text]) => Buffer.from(text, "utf16le").swap16());
    const name = Buffer.alloc(6 + 12 * names.length);
    name.writeUInt16BE(names.length, 2);
    name.writeUInt16BE(name.length, 4);
    let stringOffset = 0;

    names.forEach(([id], index) =>
    {
        const record = 6 + 12 * index;
        name.writeUInt16BE(3, record);
        name.writeUInt16BE(1, record + 2);
        name.writeUInt16BE(0x0409, record + 4);
        name.writeUInt16BE(id, record + 6);
        name.writeUInt16BE(strings[index]?.length ?? 0, record + 8);
        name.writeUInt16BE(stringOffset, record + 10);
        stringOffset += strings[index]?.length ?? 0;
    });

    const os2 = Buffer.alloc(78);
    os2.writeUInt16BE(face.weight, 4);
    os2.writeUInt16BE(face.fsType ?? 0, 8);
    os2.writeUInt16BE(face.selection, 62);

    //Each range a segment mapping to glyphs from 1 on, then the closing 0xFFFF segment
    const segments = [...face.ranges, [0xFFFF, 0xFFFF] as [number, number]];
    const map = Buffer.alloc(16 + 8 * segments.length);
    map.writeUInt16BE(4, 0);
    map.writeUInt16BE(map.length, 2);
    map.writeUInt16BE(2 * segments.length, 6);
    let glyph = 1;

    segments.forEach(([first, last], index) =>
    {
        map.writeUInt16BE(last, 14 + 2 * index);
        map.writeUInt16BE(first, 16 + 2 * segments.length + 2 * index);
        map.writeUInt16BE(0xFFFF === first ? 1 : (glyph - first) & 0xFFFF, 16 + 4 * segments.length + 2 * index);
        glyph += last - first + 1;
    });

    const cmap = Buffer.concat([Buffer.from([0, 0, 0, 1, 0, 3, 0, 1, 0, 0, 0, 12]), map]);
    return sfnt([["OS/2", os2], ["cmap", cmap], ["name", Buffer.concat([name, ...strings])]], base);
}

//The tables behind a header and table records, at offsets counted from base (a collection's start)
function sfnt(tables: [string, Buffer][], base: number): Buffer
{
    const header = Buffer.alloc(12 + 16 * tables.length);
    header.writeUInt32BE(0x00010000, 0);
    header.writeUInt16BE(tables.length, 4);
    let offset = base + header.length;
    const bodies: Buffer[] = [];

    tables.forEach(([tag, body], index) =>
    {
        const padded = Buffer.alloc((body.length + 3) & ~3);
        body.copy(padded);
        header.write(tag, 12 + 16 * index, 4, "latin1");
        header.writeUInt32BE(offset, 12 + 16 * index + 8);
        header.writeUInt32BE(body.length, 12 + 16 * index + 12);
        bodies.push(padded);
        offset += padded.length;
    });

    return Buffer.concat([header, ...bodies]);
}

function collection(faces: TestFace[]): Buffer
{
    const header = Buffer.alloc(12 + 4 * faces.length);
    header.write("ttcf", 0, "latin1");
    header.writeUInt32BE(0x00010000, 4);
    header.writeUInt32BE(faces.length, 8);
    const files: Buffer[] = [];
    let offset = header.length;

    faces.forEach((face, index) =>
    {
        header.writeUInt32BE(offset, 12 + 4 * index);
        const file = fontFile(face, offset);
        files.push(file);
        offset += file.length;
    });

    return Buffer.concat([header, ...files]);
}

const boldItalic: TestFace = { family: "Roux Test", style: "Bold Italic", weight: 700, selection: 1, description: oflDescription, ranges: [[0x41, 0x5A], [0x61, 0x7A], [0x3042, 0x3042]] };
const regular: TestFace = { family: "Roux Test", style: "Regular", weight: 400, selection: 0, description: oflDescription, ranges: [[0x20, 0x7E]] };
const other: TestFace = { family: "Other Face", style: "Oblique", weight: 3, selection: 0x200, fsType: 2, description: "All other use is prohibited.", ranges: [[0x20, 0x7E]] };

test("reads a font's names, CSS weight, slant, license and the Unicode blocks it draws", async () =>
{
    const faces = await readFontFaces(bufferSource(fontFile(boldItalic)));
    assert.equal(faces.length, 1);
    assert.equal(faces[0]?.family, "Roux Test");
    assert.equal(faces[0]?.style, "Bold Italic");
    assert.equal(faces[0]?.weight, "700");
    assert.equal(faces[0]?.slant, "italic");
    assert.equal(faces[0]?.license.name, "SIL Open Font License");
    assert.equal(faces[0]?.license.isBundlable, true);

    const ranges = await readCodePoints(bufferSource(fontFile(boldItalic)), 0);
    assert.deepEqual(ranges, [[0x41, 0x5A], [0x61, 0x7A], [0x3042, 0x3042]]);
    assert.deepEqual(blockCoverage(ranges), [{ block: "Basic Latin", covered: 52, drawable: 95 }, { block: "Hiragana", covered: 1, drawable: 93 }]);
    assert.deepEqual(await readFontFaces(bufferSource(Buffer.from("not a font at all"))), [], "a file that isn't a font has no faces");
});

test("reads each face of a collection, and cuts one out as a font of its own", async () =>
{
    const file = collection([regular, other]);
    const faces = await readFontFaces(bufferSource(file));
    assert.deepEqual(faces.map(face => [face.faceIndex, face.family, face.weight, face.slant]), [[0, "Roux Test", "400", "normal"], [1, "Other Face", "300", "oblique"]], "an old weight class of 1 to 9 counts hundreds");
    assert.equal(faces[1]?.license.embedding, "restricted");
    assert.equal(faces[1]?.license.isBundlable, false);

    const single = await singleFace(bufferSource(file), 1);
    assert.ok(single);
    assert.deepEqual((await readFontFaces(bufferSource(single))).map(face => face.fullName), ["Other Face Oblique"]);
    assert.deepEqual(await readCodePoints(bufferSource(single), 0), [[0x20, 0x7E]]);
});

test("counts a license only when the font is under it, never for restricted terms that quote one", () =>
{
    assert.equal(recognizedLicense(oflDescription, ""), "SIL Open Font License");
    assert.equal(recognizedLicense("", "https://openfontlicense.org"), "SIL Open Font License", "the license's own address is enough");
    assert.equal(recognizedLicense("Licensed under the Apache License, Version 2.0", ""), "Apache License");
    //As Arial's description reads: Microsoft's terms, then the MIT license of a part of its Hebrew layout.
    const arial = "You may use this font as permitted by the license terms of the Microsoft product. Any other use is prohibited. The following license, based on the MIT license, applies to the OpenType Layout logic. Permission is hereby granted, free of charge, to deal in the Software without restriction.";
    assert.equal(recognizedLicense(arial, ""), "");
    assert.equal(recognizedLicense("Copyright Some Foundry. All rights reserved.", "https://some.foundry/eula"), "");
    assert.equal(recognizedLicense("", ""), "", "a font naming no license has none");
    assert.equal(recognizedLicense("Bitstream Vera Fonts Copyright. Permission is hereby granted, free of charge, to any person obtaining a copy of the fonts accompanying this license (\"Fonts\")", ""), "Bitstream Vera License");
});

//A project with a font in its asset folder, and an installed family of two files. One of them already in the project..
function fontProject(): { folder: string; installedFolder: string; session: FontSession }
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-fonts-"));
    const installedFolder = path.join(folder, "System");
    mkdirSync(path.join(folder, "Resources", "Fonts", "Roux Test"), { recursive: true });
    mkdirSync(installedFolder);
    writeFileSync(path.join(folder, "Resources", "Fonts", "Roux Test", "RouxTest-Regular.ttf"), fontFile(regular));
    writeFileSync(path.join(folder, "Resources", "Fonts", "Notes.txt"), "not a font");
    writeFileSync(path.join(installedFolder, "other.ttf"), fontFile(other));
    writeFileSync(path.join(installedFolder, "otherb.ttf"), fontFile({ ...other, style: "Bold", weight: 700 }));

    const installedFaces: InstalledFace[] =
    [
        { family: "Other Face", style: "Oblique", weight: 300, slant: "oblique", path: path.join(installedFolder, "other.ttf"), faceIndex: 0 },
        { family: "Other Face", style: "Bold", weight: 700, slant: "normal", path: path.join(installedFolder, "otherb.ttf"), faceIndex: 0 }
    ];
    const installed = { list: async () => ({ faces: installedFaces, problem: "" }), forget: () => undefined } as unknown as InstalledFonts;
    const google = { catalog: async () => [] } as unknown as GoogleFonts;
    return { folder: folder, installedFolder: installedFolder, session: new FontSession(folder, async () => ["Resources"], currentEnvironment(), installed, google) };
}

test("lists the project's fonts by family with their folder, and the installed ones by family", async () =>
{
    const { folder, session } = fontProject();

    try
    {
        const project = await session.list("project");
        assert.deepEqual(project.families, [{ family: "Roux Test", folder: "Resources/Fonts/Roux Test", styles: [{ name: "Regular", weight: "400", slant: "normal" }] }]);

        const installed = await session.list("installed");
        assert.deepEqual(installed.families.map(family => [family.family, family.styles.map(style => style.weight + " " + style.slant)]), [["Other Face", ["300 oblique", "700 normal"]]]);
        assert.deepEqual((await session.coverage("project", "Roux Test")).blocks, [{ block: "Basic Latin", covered: 95, drawable: 95 }]);
        assert.deepEqual(await session.license("project", "Roux Test"), { name: "SIL Open Font License", isBundlable: true, description: oflDescription, url: "", vendor: "", designer: "", copyright: "", trademark: "", embedding: "installable" });
        assert.equal((await session.license("installed", "Other Face")).embedding, "restricted", "an installed family's license is read from its regular face's file");
        assert.ok((await session.sample("project", "Roux Test")).data, "a small font is sent whole for its sample");
        await assert.rejects(session.coverage("project", "Missing"), /isn't a listed font family/);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("finds the families drawing at least half of every block searched for", async () =>
{
    const { folder, session } = fontProject();

    try
    {
        assert.deepEqual((await session.covering("project", ["Basic Latin"])).matches, [{ family: "Roux Test", blocks: [{ block: "Basic Latin", covered: 95, drawable: 95 }] }]);
        assert.deepEqual((await session.covering("installed", ["Basic Latin", "Thai"])).matches, [], "every block has to be drawn");
        await assert.rejects(session.covering("project", ["Thia"]), /no Unicode block named Thia/);
        assert.ok(session.blocks().blocks.includes("Thai") && !session.blocks().blocks.includes("High Surrogates"), "only blocks a font can draw are offered");
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("offers font set blocks the project's files and the installed styles, and tells how much of its block each draws", async () =>
{
    const { folder, session } = fontProject();

    try
    {
        const file = "Fonts/Roux Test/RouxTest-Regular.ttf";
        assert.deepEqual((await session.faces("project")).faces, [{ family: "Roux Test", style: "Regular", face: 0, file: file }], "relative to the asset folder");
        assert.deepEqual((await session.faces("installed")).faces, [{ family: "Other Face", style: "Bold", face: 0 }, { family: "Other Face", style: "Oblique", face: 0 }], "by family and style, not by path");

        assert.deepEqual(await session.blockCoverage({ block: "Basic Latin", file: file }), { block: "Basic Latin", covered: 95, drawable: 95 });
        assert.equal((await session.blockCoverage({ block: "Hiragana", file: file })).covered, 0, "a block the font doesn't reach");
        assert.equal((await session.blockCoverage({ block: "Basic Latin", family: "other face", style: "bold" })).block, "Basic Latin", "names match without case");

        //The license of the very font a bitmap font is baked from
        const licenses = await Promise.all([{ file: file }, { family: "Other Face", style: "Bold" }].map(font => session.sourceLicense(font)));
        assert.deepEqual(licenses.map(license => [license.name, license.isBundlable, license.embedding]), [["SIL Open Font License", true, "installable"], ["", false, "restricted"]]);
        await assert.rejects(session.sourceLicense({ family: "Missing Face" }), /is neither installed/);

        await assert.rejects(session.blockCoverage({ block: "Basic Latin", file: "../System/other.ttf" }), /isn't in an asset folder/);
        assert.deepEqual(await session.blockCoverage({ block: "Basic Latin", family: "Roux Test" }), { block: "Basic Latin", covered: 95, drawable: 95 }, "a character set's project family, by its name.");

        //A block's font and the set's fallbacks together, a character two of them draw counted once
        writeFileSync(path.join(folder, "Resources", "Fonts", "low.ttf"), fontFile({ ...regular, family: "Low", ranges: [[0x20, 0x4F]] }));
        writeFileSync(path.join(folder, "Resources", "Fonts", "middle.ttf"), fontFile({ ...regular, family: "Middle", ranges: [[0x30, 0x5F]] }));
        assert.equal((await session.blockCoverage({ block: "Basic Latin", file: "Fonts/low.ttf" })).covered, 48);
        assert.equal((await session.blockCoverage({ block: "Basic Latin", file: "Fonts/low.ttf" }, [{}, { file: "Fonts/middle.ttf" }])).covered, 64, "a fallback waiting for its font draws nothing.");
        await assert.rejects(session.blockCoverage({ block: "Basic Latin", file: "Fonts/low.ttf" }, [{ family: "Missing Face" }]), /Missing Face is neither installed/);
        await assert.rejects(session.blockCoverage({ block: "Basic Latin", family: "Missing Face" }), /is neither installed on this computer nor in the project/);
        await assert.rejects(session.blockCoverage({ block: "Basic Latin", family: "Other Face", style: "Italic" }), /Other Face Italic is neither installed/);
        await assert.rejects(session.blockCoverage({ block: "Basic Latin" }), /has no font yet/);
        await assert.rejects(session.blockCoverage({ block: "Klingon", file: file }), /no Unicode block named Klingon/);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("names the Google Fonts subsets holding a block", () =>
{
    assert.deepEqual(subsetsOfBlock("Thai"), ["thai"]);
    assert.deepEqual(subsetsOfBlock("Ethiopic Extended"), ["ethiopic"]);
    assert.deepEqual(subsetsOfBlock("Old Italic"), ["old-italic"]);
    assert.deepEqual(subsetsOfBlock("Latin-1 Supplement"), ["latin"]);
    assert.deepEqual(subsetsOfBlock("Cyrillic Extended-A"), ["cyrillic-ext"]);
    assert.ok(subsetsOfBlock("Hiragana").includes("japanese"));
    assert.ok(subsetsOfBlock("CJK Unified Ideographs").includes("korean"));
    assert.deepEqual(subsetsOfBlock("Hangul Syllables"), ["korean"]);
});

test("exports an installed family with its license into Resources/Fonts/<Family>, asking about taken names", async () =>
{
    const { folder, session } = fontProject();
    const destination = path.join(folder, "Resources", "Fonts", "Other Face");

    try
    {
        await session.list("installed");
        const first = await session.prepareExport("installed", "Other Face");
        assert.equal(first.destination, "Resources/Fonts/Other Face");
        assert.deepEqual(first.files, [{ name: "other.ttf", isTaken: false }, { name: "otherb.ttf", isTaken: false }, { name: "License.txt", isTaken: false }]);
        assert.equal(first.license.isBundlable, false, "its license restricts it, so the page asks before exporting");
        assert.equal(first.license.embedding, "restricted");

        assert.deepEqual((await session.export("installed", "Other Face", {})).saved, ["Resources/Fonts/Other Face/other.ttf", "Resources/Fonts/Other Face/otherb.ttf", "Resources/Fonts/Other Face/License.txt"]);
        assert.match(readFileSync(path.join(destination, "License.txt"), "utf8"), /^Other Face\n\nLicense: All other use is prohibited\.\n$/);

        const second = await session.prepareExport("installed", "Other Face");
        assert.ok(second.files.every(file => file.isTaken));
        const saved = (await session.export("installed", "Other Face", { "other.ttf": "replace", "otherb.ttf": "skip" })).saved;
        assert.deepEqual(saved, ["Resources/Fonts/Other Face/other.ttf", "Resources/Fonts/Other Face/License 2.txt"], "a taken name nobody decided on is kept beside the one there");
        assert.deepEqual(readdirSync(destination).sort(), ["License 2.txt", "License.txt", "other.ttf", "otherb.ttf"]);

        await assert.rejects(session.prepareExport("project", "Roux Test"), /Only installed fonts are exported/);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});
test("tells how much of each Unicode block a bitmap platform's encoding stores", () =>
{
    const coverage = (encoding: string, block: string) => encodingCoverage(encoding).find(entry => entry.block === block);

    assert.deepEqual(coverage("ASCII", "Basic Latin"), { block: "Basic Latin", covered: 95, drawable: 95 });
    assert.equal(coverage("ASCII", "Latin-1 Supplement")?.covered, 0);
    assert.equal(coverage("Latin1", "Latin-1 Supplement")?.covered, 96); //0x80-0x9F are controls

    //JIS X 0208 moves \ to 0x815F and has no ~, and adds the yen sign and the overline as single bytes
    assert.equal(coverage("ShiftJIS-CP932", "Basic Latin")?.covered, 95);
    assert.equal(coverage("ShiftJIS-X0208", "Basic Latin")?.covered, 94);
    assert.equal(coverage("ShiftJIS-CP932", "Latin-1 Supplement")?.covered, 8);
    assert.equal(coverage("ShiftJIS-X0208", "Latin-1 Supplement")?.covered, 12);

    //All of the hiragana but vu, the small ka and ke, the two combining sound marks and the digraph yori. CP932's
    //user-defined area is the private use area
    assert.equal(coverage("ShiftJIS-CP932", "Hiragana")?.covered, 87);
    assert.equal(coverage("ShiftJIS-CP932", "Private Use Area")?.covered, 1880);
    assert.equal(coverage("ShiftJIS-X0208", "Private Use Area")?.covered, 0);
    assert.equal(coverage("ShiftJIS-X0208", "CJK Unified Ideographs")?.covered, 6356);

    //The upper half of an ISO part without its signs, spaces and gaps. A name without a table would store nothing
    assert.equal(coverage("ISO8859-11", "Thai")?.covered, 87);
    assert.equal(coverage("ISO8859-5", "Cyrillic")?.covered, 92);
    assert.equal(coverage("ISO8859-7", "Greek and Coptic")?.covered, 72);
    assert.equal(coverage("KS-X-1001", "Hangul Syllables")?.covered, 2350);
    assert.equal(coverage("GB2312", "CJK Unified Ideographs")?.covered, 6763);
    assert.equal(coverage("Big5", "CJK Unified Ideographs")?.covered, 13061); //its 13053 without two that Unicode keeps elsewhere, and 10 among its symbols

    for (const encoding of bitmapEncodings)
        assert.ok(94 <= (coverage(encoding, "Basic Latin")?.covered ?? 0), encoding);
});
