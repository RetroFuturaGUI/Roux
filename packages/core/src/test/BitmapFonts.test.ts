import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { crc32, inflateSync } from "node:zlib";
import type { BitmapFontRecipe } from "@retrofuturagui/roux-protocol";
import { parseBechaml } from "../bechaml/Parser.js";
import { BitmapFonts } from "../fonts/BitmapFonts.js";
import type { Bake } from "../fonts/FontCartographer.js";
import { i4ToPng } from "../fonts/I4Texture.js";
import { bitmapFontText, readBitmapFont } from "../project/BitmapFontFile.js";
import { bitmapEncodings } from "../project/Catalog.js";

const recipe: BitmapFontRecipe =
{
    size: 16,
    encoding: "ShiftJIS-CP932",
    format: "PNG",
    bitDepth: 4,
    blocks: [{ block: "Basic Latin", file: "Fonts/Arial/arial.ttf" }, { block: "Hiragana", family: "Yu Gothic", style: "Regular", face: 1 }],
    fallbacks: [{ family: "Segoe UI Symbol" }]
};

//Stands in for FontCartographer: writes a table with the job's name, size and encoding, and pageCount pages
function fakeBaker(pageCount: () => number, jobs: string[]): Bake
{
    return async job =>
    {
        jobs.push(job);
        const setting = (key: string) => new RegExp("^" + key + " (.+)$", "m").exec(job)?.[1] ?? "";
        const pages = Array.from({ length: pageCount() }, (_, index) => setting("Name") + "_" + index + (setting("Format").startsWith("I4") ? ".i4" : ".png"));

        for (const page of pages)
            writeFileSync(path.join(setting("Output"), page), "pixels");

        writeFileSync(path.join(setting("Output"), setting("Name") + ".txt"), ["FontCartographer 1", "Name " + setting("Name"), "Size " + setting("Size"), "Encoding " + setting("Encoding"), "Format " + setting("Format").replace("I4 4", "I4"), "Pages " + pages.length,
            ...pages.map((page, index) => "Page " + index + " 64 64 " + page), "Glyphs 1", "# code codePoint page x y width height bearingX bearingY advance", "65 65 0 0 0 8 8 0 8 8", ""].join("\n"));
        return { warnings: ["No font has a glyph for U+3040."], problem: "" };
    };
}

async function withProject(run: (fonts: BitmapFonts, folder: string, jobs: string[], setPages: (count: number) => void) => Promise<void>): Promise<void>
{
    const project = mkdtempSync(path.join(os.tmpdir(), "roux-bitmap-"));
    const jobs: string[] = [];
    let pageCount = 2;
    const fonts = new BitmapFonts(project, async () => ["Resources"], async (font, owner) =>
    {
        if ("Missing" === font.family)
            throw new Error("Missing isn't installed, for " + owner + ".");

        return { file: "C:\\Fonts\\" + (font.file ?? font.family) + ".ttf", faceIndex: font.face ?? 0 };
    }, fakeBaker(() => pageCount, jobs));

    try
    {
        await run(fonts, path.join(project, "Resources", "Fonts", "Bitmap", "Text"), jobs, count => { pageCount = count; });
    }
    finally
    {
        rmSync(project, { recursive: true, force: true });
    }
}

test("writes a bitmap font's recipe and reads it back, keeping comments while its blocks stay", () =>
{
    const written = bitmapFontText(recipe);
    assert.ok("text" in written);
    assert.equal(written.text, "<BitmapFont Size=16 Encoding=\"ShiftJIS-CP932\" Format=\"PNG\" BitDepth=4>\n    <Block File=\"Fonts/Arial/arial.ttf\">\"Basic Latin\"</Block>\n"
        + "    <Block Family=\"Yu Gothic\" Style=\"Regular\" Face=1>\"Hiragana\"</Block>\n    <Fallback Family=\"Segoe UI Symbol\"/>\n</BitmapFont>\n");
    assert.deepEqual(readBitmapFont(parseBechaml(written.text), "Text.bechaml"), { recipe: recipe, problems: [] });

    const commented = written.text.replace("    <Fallback", "    //For the arrows.\n    <Fallback");
    const resized = bitmapFontText({ ...recipe, size: 20 }, commented);
    assert.ok("text" in resized);
    assert.equal(resized.text, commented.replace("Size=16", "Size=20"));

    //A block and a fallback may wait for their font.
    const waiting: BitmapFontRecipe = { ...recipe, blocks: [{ block: "Katakana" }], fallbacks: [{}] };
    const changed = bitmapFontText(waiting, written.text);
    assert.ok("text" in changed);
    assert.deepEqual(readBitmapFont(parseBechaml(changed.text), "Text.bechaml").recipe, waiting);

    //I4 has one bit depth, so it's left out. Without a format it's an 8 bit PNG, as before there was a choice.
    const texture = bitmapFontText({ ...recipe, format: "I4", bitDepth: 4 }, written.text);
    assert.ok("text" in texture);
    assert.ok(texture.text.startsWith("<BitmapFont Size=16 Encoding=\"ShiftJIS-CP932\" Format=\"I4\">\n"));
    assert.deepEqual(readBitmapFont(parseBechaml(texture.text), "Text.bechaml").recipe, { ...recipe, format: "I4", bitDepth: 4 });
    const old = readBitmapFont(parseBechaml("<BitmapFont Size=16 Encoding=\"ASCII\"/>"), "Text.bechaml").recipe;
    assert.deepEqual([old.format, old.bitDepth], ["PNG", 8]);

    const stray = readBitmapFont(parseBechaml("<BitmapFont Size=16><Glyph/></BitmapFont>"), "Text.bechaml");
    assert.deepEqual(stray.problems.map(problem => problem.message), ["<BitmapFont> holds <Block>s and <Fallback>s, not <Glyph>."]);
});

test("refuses a recipe that can't be baked", () =>
{
    const mistake = (change: Partial<BitmapFontRecipe>) => bitmapFontText({ ...recipe, ...change });

    assert.deepEqual(mistake({ size: 0 }), { message: "A size is a whole number of pixels from 1 to 512, such as 16." });
    assert.deepEqual(mistake({ encoding: "UTF-8" }), { message: `There's no encoding UTF-8. They are ${bitmapEncodings.join(", ")}.` });
    assert.deepEqual(mistake({ format: "TPL" }), { message: "There's no format TPL. They are PNG, I4." });
    assert.deepEqual(mistake({ bitDepth: 3 }), { message: "PNG has 1, 2, 4 or 8 bits per pixel, not 3." });
    assert.deepEqual(mistake({ format: "I4", bitDepth: 8 }), { message: "I4 has 4 bits per pixel, not 8." });
    assert.deepEqual(mistake({ blocks: [{ block: "Klingon" }] }), { message: "There's no Unicode block named Klingon." });
    assert.deepEqual(mistake({ blocks: [{ block: "Hiragana" }, { block: "Hiragana" }] }), { message: "Hiragana is listed twice." });
    assert.deepEqual(mistake({ blocks: [{ block: "Hiragana", file: "a.ttf", family: "Arial" }] }), { message: "Hiragana takes a font file or an installed family, not both." });
    assert.deepEqual(mistake({ blocks: [{ block: "Hiragana", file: "../a.ttf" }] }), { message: "Hiragana's font file is a path relative to an asset folder, with /." });
    assert.deepEqual(mistake({ fallbacks: [{ style: "Bold" }] }), { message: "Fallback 1 has a style without a family." });
    assert.deepEqual(mistake({ fallbacks: [{ family: "Arial" }, {}, {}, { family: "Arial" }] }), { message: "The fallback Arial is listed twice." });
});

test("generates a bitmap font from its recipe, each block with its own font before the fallbacks", () => withProject(async (fonts, folder, jobs, setPages) =>
{
    const saved = await fonts.edit({ kind: "save", name: "Text", recipe: recipe });
    assert.equal(saved.message, "");
    assert.deepEqual(saved.fonts, [{ name: "Text", folder: "Resources/Fonts/Bitmap/Text", recipe: recipe, problems: [{ severity: "warning", text: "It isn't generated yet." }] }]);

    const { results, fonts: listed } = await fonts.generate([]);
    assert.deepEqual(results, [{ name: "Text", problem: "", warnings: ["No font has a glyph for U+3040."] }]);
    assert.deepEqual(readdirSync(folder).sort(), ["Text.bechaml", "Text.txt", "Text_0.png", "Text_1.png"]);
    assert.deepEqual(listed[0]?.problems, []);
    assert.deepEqual(listed[0]?.table, { size: 16, encoding: "ShiftJIS-CP932", format: "PNG", bitDepth: 4, glyphCount: 1, pageCount: 2, blocks: [{ block: "Basic Latin", covered: 1, drawable: 95 }] });
    assert.ok(jobs[0]!.replaceAll("\\", "/").includes("\nSize 16\nEncoding ShiftJIS-CP932\nFormat PNG 4\nFont 0 C:/Fonts/Segoe UI Symbol.ttf\n"));
    assert.ok(jobs[0]!.replaceAll("\\", "/").includes("\nBlock 0 127 0 C:/Fonts/Fonts/Arial/arial.ttf.ttf\nBlock 12352 12447 1 C:/Fonts/Yu Gothic.ttf\n"));

    //Fewer pages the next time: the one left over goes.
    setPages(1);
    await fonts.generate(["Text"]);
    assert.deepEqual(readdirSync(folder).sort(), ["Text.bechaml", "Text.txt", "Text_0.png"]);

    //Another format: the pages of the old one go, and the new ones are renamed along.
    const saying = (await fonts.edit({ kind: "save", name: "Text", recipe: { ...recipe, format: "I4", bitDepth: 4 } })).fonts[0]?.problems;
    assert.deepEqual(saying, [{ severity: "warning", text: "Its pages are 4 bit PNG, but its recipe says I4. Generate it again." }]);
    const texture = (await fonts.generate(["Text"])).fonts[0];
    assert.deepEqual([texture?.table?.format, texture?.table?.bitDepth, texture?.problems], ["I4", 4, []]);
    assert.deepEqual(readdirSync(folder).sort(), ["Text.bechaml", "Text.txt", "Text_0.i4"]);
    const renamed = await fonts.edit({ kind: "rename", name: "Text", newName: "Body" });
    assert.deepEqual([renamed.fonts[0]?.problems, readdirSync(path.join(folder, "..", "Body")).sort()], [[], ["Body.bechaml", "Body.txt", "Body_0.i4"]]);
}));

test("still knows the recipe of a font baked before there was a format", () => withProject(async (fonts, folder) =>
{
    const plain = { ...recipe, bitDepth: 8 };
    await fonts.edit({ kind: "save", name: "Text", recipe: plain });
    await fonts.generate([]);
    const table = path.join(folder, "Text.txt");
    writeFileSync(table, readFileSync(table, "utf8").replace("Format PNG 8\n", ""));
    writeFileSync(path.join(folder, "Text.bechaml"), readFileSync(path.join(folder, "Text.bechaml"), "utf8").replace(" Format=\"PNG\" BitDepth=8", ""));
    assert.match(readFileSync(table, "utf8"), /# Roux recipe ab139dfc7d6dedb1/);
    const [font] = (await fonts.list()).fonts;
    assert.deepEqual([font?.problems, font?.recipe], [[], plain]);
}));

test("turns an I4 page into a PNG for its sample", () =>
{
    //16 x 8 pixels, two tiles: each byte's place in the data as its value.
    const png = i4ToPng(Buffer.from(Array.from({ length: 64 }, (_, index) => index)), 16, 8);
    assert.ok(png);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20), png.readUInt8(24), png.readUInt8(25)], [16, 8, 4, 0]);
    const length = png.readUInt32BE(33);
    assert.equal(png.readUInt32BE(41 + length), crc32(png.subarray(37, 41 + length)));
    const rows = inflateSync(png.subarray(41, 41 + length));
    assert.deepEqual([...rows.subarray(0, 9)], [0, 0, 1, 2, 3, 32, 33, 34, 35], "the first row: its filter, then a row of each tile");
    assert.deepEqual([...rows.subarray(63, 72)], [0, 28, 29, 30, 31, 60, 61, 62, 63]);
    assert.equal(i4ToPng(Buffer.alloc(63), 16, 8), undefined);
});

test("tells where a baked bitmap font and its recipe differ", () => withProject(async (fonts, folder) =>
{
    await fonts.edit({ kind: "save", name: "Text", recipe: recipe });
    await fonts.generate([]);
    const problems = async (change: Partial<BitmapFontRecipe>) => (await fonts.edit({ kind: "save", name: "Text", recipe: { ...recipe, ...change } })).fonts[0]?.problems;

    assert.deepEqual(await problems({ size: 17 }), [{ severity: "warning", text: "It's baked at 16 px, but its recipe says 17 px. Generate it again." }]);
    assert.deepEqual(await problems({ size: 20 }), [{ severity: "error", text: "It's baked at 16 px, but its recipe says 20 px. Generate it again." }]);
    assert.deepEqual(await problems({ encoding: "ASCII" }), [{ severity: "error", text: "It's baked in ShiftJIS-CP932, but its recipe says ASCII. Generate it again." }]);
    assert.deepEqual(await problems({ fallbacks: [] }), [{ severity: "warning", text: "Its recipe changed since it was generated." }]);
    assert.deepEqual(await problems({}), []);

    rmSync(path.join(folder, "Text_1.png"));
    assert.deepEqual((await fonts.list()).fonts[0]?.problems, [{ severity: "error", text: "Its page Text_1.png is missing." }]);
}));

test("says why a bitmap font can't be generated, and keeps the files it had", () => withProject(async (fonts, folder) =>
{
    await fonts.edit({ kind: "save", name: "Text", recipe: recipe });
    await fonts.generate([]);
    const before = readFileSync(path.join(folder, "Text.txt"), "utf8");
    const problem = async (change: Partial<BitmapFontRecipe>) =>
    {
        await fonts.edit({ kind: "save", name: "Text", recipe: { ...recipe, ...change } });
        return (await fonts.generate(["Text"])).results[0]?.problem;
    };

    assert.equal(await problem({ blocks: [] }), "It has no blocks.");
    assert.equal(await problem({ blocks: [{ block: "Hiragana" }] }), "Hiragana has no font yet.");
    assert.equal(await problem({ fallbacks: [{}] }), "Fallback 1 has no font yet.");
    assert.equal(await problem({ blocks: [{ block: "Hiragana", family: "Missing" }] }), "Missing isn't installed, for Hiragana.");
    assert.equal(readFileSync(path.join(folder, "Text.txt"), "utf8"), before);

    writeFileSync(path.join(folder, "Text.bechaml"), "<BitmapFont Size=\"16\"/>");
    assert.deepEqual((await fonts.generate(["Text", "Other"])).results, [{ name: "Text", problem: "Text.bechaml, line 1: A bitmap font's size is a number, such as 25.", warnings: [] }, { name: "Other", problem: "There's no bitmap font named Other.", warnings: [] }]);
}));

test("gives a bitmap font's sample: its glyphs for the letters, or its first ones when it lacks one", () => withProject(async (fonts, folder) =>
{
    const glyph = (codePoint: number, page: number, width: number) => [codePoint, codePoint, page, 3, 4, width, 9, -1, 8, 7].join(" ");
    const write = (codePoints: number[]) => writeFileSync(path.join(folder, "Text.txt"), ["FontCartographer 1", "Name Text", "Size 16", "Encoding ASCII", "Ascender 15", "Descender -4", "LineHeight 18", "Pages 2",
        "Page 0 64 64 Text_0.png", "Page 1 64 64 Text_1.png", "Glyphs " + codePoints.length, ...codePoints.map(codePoint => glyph(codePoint, 0x53 === codePoint ? 1 : 0, 0x20 === codePoint ? 0 : 6))].join("\r\n"));
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "Text_0.png"), "zero");
    writeFileSync(path.join(folder, "Text_1.png"), "one");

    write([0x20, 0x41, ..."Sample"].map(entry => "string" === typeof entry ? entry.codePointAt(0)! : entry));
    const sample = await fonts.sample("Text");
    assert.equal(String.fromCodePoint(...sample.glyphs.map(entry => entry.codePoint)), "Sample");
    assert.deepEqual(sample.glyphs[0], { codePoint: 0x53, page: 1, x: 3, y: 4, width: 6, height: 9, bearingX: -1, bearingY: 8, advance: 7 });
    assert.deepEqual([sample.ascender, sample.lineHeight], [15, 18]);
    assert.deepEqual(sample.pages, { 0: "data:image/png;base64," + Buffer.from("zero").toString("base64"), 1: "data:image/png;base64," + Buffer.from("one").toString("base64") });

    //Without an "S": the letters it has, before its marks, and only the pages these lie on
    write([0x20, 0x31, 0x41, 0x42]);
    const first = await fonts.sample("Text");
    assert.deepEqual([first.glyphs.map(entry => entry.codePoint), Object.keys(first.pages)], [[0x41, 0x42], ["0"]]);

    write([0x20, 0x31, 0x32]);
    assert.deepEqual((await fonts.sample("Text")).glyphs.map(entry => entry.codePoint), [0x31, 0x32]);

    rmSync(path.join(folder, "Text_0.png"));
    await assert.rejects(fonts.sample("Text"), /Its page Text_0.png is missing/);
    await assert.rejects(fonts.sample("../Text"), /no baked bitmap font named/);
}));

test("renames a bitmap font with its files, removes one, and lists one baked elsewhere", () => withProject(async (fonts, folder) =>
{
    await fonts.edit({ kind: "save", name: "Text", recipe: recipe });
    await fonts.generate([]);

    //Another font whose name starts the same keeps its files
    const root = path.dirname(folder);
    const files = (name: string) => readdirSync(path.join(root, name)).sort();
    mkdirSync(path.join(root, "Text_1"));
    writeFileSync(path.join(root, "Text_1", "Text_1.txt"), "not a glyph table");
    writeFileSync(path.join(root, "Text_1", "Text_1_0.png"), "");

    assert.equal((await fonts.edit({ kind: "rename", name: "Text", newName: "Text_1" })).message, "There's a bitmap font named Text_1 already.");
    assert.match((await fonts.edit({ kind: "rename", name: "Text", newName: "../Text" })).message, /^A bitmap font's name is letters/);
    assert.match((await fonts.edit({ kind: "save", name: "..\\Text", recipe: recipe })).message, /^A bitmap font's name is letters/);

    const renamed = await fonts.edit({ kind: "rename", name: "Text", newName: "Body" });
    assert.equal(renamed.message, "");
    assert.deepEqual([files("."), files("Body")], [["Body", "Text_1"], ["Body.bechaml", "Body.txt", "Body_0.png", "Body_1.png"]]);
    assert.deepEqual(renamed.fonts.map(font => [font.name, font.problems.map(problem => problem.text)]), [["Body", []], ["Text_1", ["Text_1.txt can't be used. It isn't a glyph table of FontCartographer's: its first line isn't \"FontCartographer 1\"."]]]);

    //A copy is another font with the recipe, not generated yet.
    assert.equal((await fonts.edit({ kind: "copy", name: "Body", newName: "text_1" })).message, "There's a bitmap font named text_1 already.");
    const copied = await fonts.edit({ kind: "copy", name: "Body", newName: "Small" });
    assert.deepEqual([copied.message, copied.fonts.map(font => font.name), files("Small"), files("Body").length], ["", ["Body", "Small", "Text_1"], ["Small.bechaml"], 4]);
    assert.equal(readFileSync(path.join(root, "Small", "Small.bechaml"), "utf8"), readFileSync(path.join(root, "Body", "Body.bechaml"), "utf8"));
    await fonts.edit({ kind: "remove", name: "Small" });

    //Without a recipe there's nothing to generate it from
    rmSync(path.join(root, "Body", "Body.bechaml"));
    assert.equal((await fonts.list()).fonts[0]?.recipe, undefined);
    assert.deepEqual((await fonts.generate([])).results, []);
    assert.equal((await fonts.generate(["Body"])).results[0]?.problem, "It has no recipe: it was baked elsewhere.");

    //A file of the user's in the folder stays, and so does the folder then
    writeFileSync(path.join(root, "Body", "notes.md"), "mine");
    await fonts.edit({ kind: "remove", name: "Body" });
    assert.deepEqual([files("."), files("Body"), files("Text_1")], [["Body", "Text_1"], ["notes.md"], ["Text_1.txt", "Text_1_0.png"]]);
    await fonts.edit({ kind: "remove", name: "Text_1" });
    assert.ok(!existsSync(path.join(root, "Text_1")));
}));

test("moves a bitmap font lying loose in Fonts/Bitmap into its own folder once it's written", () => withProject(async (fonts, folder) =>
{
    await fonts.edit({ kind: "save", name: "Text", recipe: recipe });
    await fonts.generate([]);
    const root = path.dirname(folder);

    for (const file of readdirSync(folder))
        renameSync(path.join(folder, file), path.join(root, file));

    rmSync(folder, { recursive: true });
    writeFileSync(path.join(root, "Other.txt"), "not a glyph table");

    const [other, text] = (await fonts.list()).fonts;
    assert.deepEqual([other?.name, text?.name, text?.folder, text?.problems], ["Other", "Text", "Resources/Fonts/Bitmap", []]);

    assert.deepEqual((await fonts.generate(["Text"])).results.map(result => result.problem), [""]);
    assert.deepEqual([readdirSync(root).sort(), readdirSync(folder).sort()], [["Other.txt", "Text"], ["Text.bechaml", "Text.txt", "Text_0.png", "Text_1.png"]]);
}));
