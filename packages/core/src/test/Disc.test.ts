import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { BannerSettings, DiscSettings } from "@retrofuturagui/roux-protocol";
import { parseBechaml } from "../bechaml/Parser.js";
import { bannerMistake, bannerTexts } from "../disc/BannerChecks.js";
import { consoleOf, discMistake, discNotes } from "../disc/DiscChecks.js";
import { layoutNotes } from "../disc/DiscLayout.js";
import { discCatalog } from "../disc/DiscCatalog.js";
import { encodeDiscText } from "../disc/DiscText.js";
import { generateProject } from "../generate/Generator.js";
import { editProject, isProjectEdit, newProjectText, readProject } from "../project/ProjectFile.js";
import { testPng } from "./TestPng.js";
import { consolesOf, customRegions, discSystems, officialRegions, useOfGameCode } from "../disc/GameIds.js";
import { publisherCodes, takenGameCodes } from "../disc/GameIdTables.js";

test("knows which game codes are taken, by case", () =>
{
    assert.deepEqual(useOfGameCode("G", "FZ"), { isTaken: true, otherSystems: [], differentCase: [] });
    assert.deepEqual(useOfGameCode("G", "Fz"), { isTaken: false, otherSystems: [], differentCase: ["GFZ"] });
    assert.deepEqual(useOfGameCode("G", "zz"), { isTaken: false, otherSystems: [], differentCase: [] });
    assert.equal(useOfGameCode("G", "RF").isTaken, true);

    //Another system's code is free, but in use there
    assert.equal(useOfGameCode("U", "GP").isTaken, true);
    assert.ok(useOfGameCode("G", "43").otherSystems.includes("D"));
});

test("holds codes only, two characters each", () =>
{
    assert.deepEqual(Object.keys(takenGameCodes).sort(), discSystems.map(system => system.letter).sort());

    for (const codes of [publisherCodes, ...Object.values(takenGameCodes)])
        assert.ok([...codes].every(code => /^[A-Za-z0-9]{2}$/.test(code)));
});

test("tells publishers apart by case", () =>
{
    assert.ok(["01", "8P", "5D", "5d"].every(code => publisherCodes.has(code)));
    assert.ok(["my", "8p"].every(code => !publisherCodes.has(code)));
});

test("binds every region letter to its console", () =>
{
    const letters = [...officialRegions, ...customRegions].map(region => region.letter);
    assert.equal(new Set(letters).size, letters.length);
    assert.equal(letters.length, 26 + 26 + 10); //every letter and digit
    assert.ok(officialRegions.every(region => /^[A-Z]$/.test(region.letter)) && customRegions.every(region => /^[a-z0-9ACGO]$/.test(region.letter)));
    assert.ok([...officialRegions, ...customRegions].every(region => undefined === region.serial || /^[A-Z]{3}$/.test(region.serial)));

    assert.deepEqual(consolesOf("E"), ["America"]); //also Korea's English releases, which we make with K
    assert.deepEqual(consolesOf("K"), ["Japan"]);
    assert.deepEqual(consolesOf("W"), ["Japan"]);
    assert.deepEqual(consolesOf("T"), ["Japan"]); //Korea
    assert.deepEqual(consolesOf("t"), ["America", "Japan"]); //Thailand
    assert.deepEqual(consolesOf("P"), ["Europe"]);
    assert.deepEqual(consolesOf("p"), ["Europe"]);
    assert.deepEqual(consolesOf("b"), ["America"]);

    assert.deepEqual(consolesOf("7"), ["Europe"]); //Croatia

    assert.deepEqual(consolesOf("C"), ["America"]); //Canada
    assert.deepEqual(consolesOf("-"), []);

    //Where it isn't known which console was sold, it's America's (NTSC) unless the project says otherwise. X, Y and Z are known
    assert.ok(customRegions.every(region => 1 === region.consoles.length || "America" === region.consoles[0]));
});

const planBlock = [
    "    <GameCube>",
    "        <Language Name=\"C++\" Standard=\"23\"/>",
    "        <Compiler>\"devkitPPC\"</Compiler>",
    "        <Output>\"DiscImage\"</Output>                <!-- or \"Homebrew\", the default -->",
    "        <Banner Image=\"Disc/Banner.png\">            <!-- 96 x 32 pixels -->",
    "            <Text Language=\"English\" ShortName=\"MyApp\" LongName=\"MyApp: The Disc\" ShortMaker=\"Me\" LongMaker=\"My Company\">",
    "                \"First line\\nSecond line\"",
    "            </Text>",
    "            <Text Language=\"German\" LongName=\"MyApp: Die Disc\">\"Erste Zeile\\nZweite Zeile\"</Text>",
    "        </Banner>",
    "        <Disc System=\"G\" Game=\"Ma\" Region=\"p\" Publisher=\"my\" ConsoleRegion=\"Europe\"/>",
    "    </GameCube>"
].join("\n");

const projectWith = (block: string) => "<Project>\n    <Name>\"MyApp\"</Name>\n    <Platforms>{ \"GameCube\" }</Platforms>\n" + block + "\n</Project>\n";
const noText = { shortName: "", longName: "", shortMaker: "", longMaker: "", description: "" };

const planDisc: DiscSettings = { system: "G", game: "Ma", region: "p", publisher: "my", consoleRegion: "Europe", number: 0, version: 0, edge: "", layout: [] };

const planBanner: BannerSettings =
{
    image: "Disc/Banner.png",
    texts:
    [
        { language: "English", shortName: "MyApp", longName: "MyApp: The Disc", shortMaker: "Me", longMaker: "My Company", description: "First line\nSecond line" },
        { ...noText, language: "German", longName: "MyApp: Die Disc", description: "Erste Zeile\nZweite Zeile" }
    ]
};

//A code that's free however it's written
const freeDisc: DiscSettings = { ...planDisc, game: "q9" };

const notesOf = async (disc: DiscSettings | undefined, folder = os.tmpdir(), banner: BannerSettings | undefined = planBanner) => (await discNotes(disc, banner, folder, "MyApp", ["Your Name"])).map(note => note.severity + " " + note.field + ": " + note.text);

test("reads the plan's <Output>, <Banner> and <Disc>, and writes them back unchanged", () =>
{
    const source = projectWith(planBlock);
    const { values, problems } = readProject(parseBechaml(source));
    assert.deepEqual(problems, []);
    assert.equal(values.platformSettings.GameCube?.output, "DiscImage");
    assert.deepEqual(values.platformSettings.GameCube?.disc, planDisc);
    assert.deepEqual(values.platformSettings.GameCube?.banner, planBanner);

    for (const same of [editProject(parseBechaml(source), { key: "disc", platform: "GameCube", value: planDisc }), editProject(parseBechaml(source), { key: "banner", platform: "GameCube", value: planBanner })])
    {
        assert.ok("text" in same);
        assert.equal(same.text, source);
    }

    //Without the elements the block reads as it always did
    const plain = readProject(parseBechaml(projectWith("    <GameCube>\n        <Compiler>\"devkitPPC\"</Compiler>\n    </GameCube>"))).values.platformSettings.GameCube;
    assert.ok(plain && !("output" in plain) && !("banner" in plain) && !("disc" in plain));
});

test("reads and writes a disc's <Layout>, and says what's wrong with it", async () =>
{
    const element = "<Disc Game=\"q9\" Region=\"p\" Publisher=\"my\">\n            <Layout Edge=\"Outer\">\n            {\n                \"Assets/Ship\", <!-- the largest -->\n                \"Assets/Theme.mp3\"\n            }\n            </Layout>\n        </Disc>";
    const source = projectWith(planBlock.replace(/<Disc .*\/>/, element));
    const discOf = (text: string) => readProject(parseBechaml(text)).values.platformSettings.GameCube?.disc as DiscSettings;
    const disc = discOf(source);
    assert.deepEqual([disc.edge, disc.layout], ["Outer", ["Assets/Ship", "Assets/Theme.mp3"]]);
    assert.deepEqual(readProject(parseBechaml(source)).problems, []);

    const edited = (text: string, change: Partial<DiscSettings>) =>
    {
        const result = editProject(parseBechaml(text), { key: "disc", platform: "GameCube", value: { ...discOf(text), ...change } });
        assert.ok("text" in result, "message" in result ? result.message : "");
        assert.deepEqual(discOf(result.text), { ...discOf(text), ...change });
        return result.text;
    };

    assert.equal(edited(source, { game: "q8" }), source.replace("q9", "q8"), "the list keeps its lines and comments");
    assert.equal(edited(source, { edge: "" }), source.replace(" Edge=\"Outer\"", ""));
    assert.match(edited(source, { layout: [] }), /<Layout Edge="Outer">\s*{ }\s*<\/Layout>/);
    assert.ok(!edited(source, { edge: "", layout: [] }).includes("Layout"));
    const plain = projectWith(planBlock);
    assert.ok(edited(plain, { edge: "Outer" }).includes("<Layout Edge=\"Outer\"/>"));
    assert.ok(edited(plain, { layout: ["Assets/Ship"] }).includes("<Layout>{ \"Assets/Ship\" }</Layout>"));

    assert.match(discMistake({ ...planDisc, edge: "Middle" }), /no edge Middle\. They are Inner and Outer/);
    assert.match(discMistake({ ...planDisc, layout: ["Assets/../Secrets"] }), /without \. or \.\./);
    assert.match(discMistake({ ...planDisc, layout: ["Assets", "Assets"] }), /listed twice/);
    assert.deepEqual([["Assets"], "Assets", [1]].map(layout => isProjectEdit({ key: "disc", platform: "GameCube", value: { ...planDisc, layout: layout } })), [true, false, false]);

    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-layout-"));

    try
    {
        mkdirSync(path.join(folder, "Assets"));
        writeFileSync(path.join(folder, "Notes.txt"), "");
        const notes = async (change: Partial<DiscSettings>, assetPlace: "BesideApp" | "InProgram" = "BesideApp") => (await layoutNotes({ language: "C++", standard: "23", compiler: "devkitPPC", compilerFlags: [], output: "DiscImage", assetPlace: assetPlace, disc: { ...freeDisc, ...change } }, folder, ["Assets"])).map(note => note.severity + " " + note.field + ": " + note.text.slice(0, 40));
        assert.deepEqual(await notes({ edge: "Outer", layout: ["Assets"] }), []);
        assert.deepEqual(await notes({ layout: ["Assets/Gone", "Notes.txt"] }), ["error Layout: There's no Assets/Gone in the project.", "error Layout: Notes.txt lies outside the asset folders"]);
        assert.deepEqual(await notes({ edge: "Outer" }, "InProgram"), ["warning Edge: The app's files are inside the program, "]);
        assert.deepEqual(await notes({}, "InProgram"), []);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("changes only what an edit changes, and takes out what it empties", () =>
{
    const source = projectWith(planBlock);
    const edit = (value: Partial<DiscSettings>) =>
    {
        const result = editProject(parseBechaml(source), { key: "disc", platform: "GameCube", value: { ...planDisc, ...value } });
        assert.ok("text" in result, "message" in result ? result.message : "");
        assert.deepEqual(readProject(parseBechaml(result.text)).values.platformSettings.GameCube?.disc, { ...planDisc, ...value });
        assert.deepEqual(readProject(parseBechaml(result.text)).values.platformSettings.GameCube?.banner, planBanner);
        return result.text;
    };

    const editBanner = (value: Partial<BannerSettings>) =>
    {
        const result = editProject(parseBechaml(source), { key: "banner", platform: "GameCube", value: { ...planBanner, ...value } });
        assert.ok("text" in result, "message" in result ? result.message : "");
        assert.deepEqual(readProject(parseBechaml(result.text)).values.platformSettings.GameCube?.banner, { ...planBanner, ...value });
        assert.deepEqual(readProject(parseBechaml(result.text)).values.platformSettings.GameCube?.disc, planDisc);
        return result.text;
    };

    assert.equal(edit({ game: "Mb", number: 1 }), source.replace("Game=\"Ma\"", "Game=\"Mb\"").replace("ConsoleRegion=\"Europe\"", "ConsoleRegion=\"Europe\" Number=1"));
    assert.equal(edit({ consoleRegion: "" }), source.replace(" ConsoleRegion=\"Europe\"", ""));
    assert.equal(editBanner({ texts: planBanner.texts.slice(0, 1) }), source.replace(/ *<Text Language="German".*\n/, ""));
    assert.equal(editBanner({ image: "" }), source.replace(" Image=\"Disc/Banner.png\"", ""));
    assert.ok(editBanner({ texts: [...planBanner.texts, { ...noText, language: "French", shortName: "MonApp", description: "Une \"ligne\"" }] }).includes("<Text Language=\"French\" ShortName=\"MonApp\">\"Une \\\"ligne\\\"\"</Text>"));

    //The language and compiler leave the banner and the disc alone
    const compiler = editProject(parseBechaml(source), { key: "platform", platform: "GameCube", value: { language: "C", standard: "17", compiler: "devkitPPC", compilerFlags: [] } });
    assert.ok("text" in compiler);
    assert.deepEqual(readProject(parseBechaml(compiler.text)).values.platformSettings.GameCube?.disc, planDisc);
    assert.deepEqual(readProject(parseBechaml(compiler.text)).values.platformSettings.GameCube?.banner, planBanner);
});

test("keeps all five texts of each of Europe's six languages", async () =>
{
    const texts = ["English", "German", "French", "Spanish", "Italian", "Dutch"].map(language =>
        ({ language: language, shortName: language + " app", longName: language + " name", shortMaker: language + " team", longMaker: language + " company", description: language + " line\nand another" }));
    const written = editProject(parseBechaml(projectWith(planBlock)), { key: "banner", platform: "GameCube", value: { ...planBanner, texts: texts } });
    assert.ok("text" in written);
    const settings = readProject(parseBechaml(written.text)).values.platformSettings.GameCube?.banner;
    assert.deepEqual(settings?.texts, texts);

    for (const text of texts)
    {
        const banner = bannerTexts(settings, text.language, "MyApp", []);
        assert.deepEqual([banner.shortName.text, banner.longName.text, banner.shortMaker.text, banner.longMaker.text, banner.description.text], [text.shortName, text.longName, text.shortMaker, text.longMaker, text.description]);
    }

    //The longest that fits, and one byte more
    const long = (length: number) => notesOf(freeDisc, undefined, { image: "", texts: [{ ...noText, language: "Dutch", longMaker: "x".repeat(length > 127 ? 64 : 63), description: "x".repeat(length) }] });
    assert.deepEqual((await long(127)).filter(note => note.startsWith("error")), []);
    assert.deepEqual((await long(128)).filter(note => note.startsWith("error")), ["error Text/Dutch/LongMaker: LongMaker takes 64 bytes, but only 63 fit.", "error Text/Dutch/Description: Description takes 128 bytes, but only 127 fit."]);
});

test("adds <Output>, <Banner> and <Disc> to a block without them", () =>
{
    const source = projectWith("    <GameCube>\n        <Language Name=\"C++\" Standard=\"23\"/>\n        <Compiler>\"devkitPPC\"</Compiler>\n    </GameCube>");
    const homebrew = editProject(parseBechaml(source), { key: "output", platform: "GameCube", value: "Homebrew" });
    assert.ok("text" in homebrew);
    assert.equal(homebrew.text, source, "the default isn't written");

    const output = editProject(parseBechaml(source), { key: "output", platform: "GameCube", value: "DiscImage" });
    assert.ok("text" in output);
    const disc = editProject(parseBechaml(output.text), { key: "disc", platform: "GameCube", value: { ...planDisc, system: "", region: "", consoleRegion: "", publisher: "" } });
    assert.ok("text" in disc);
    assert.equal(disc.text, source.replace("</Compiler>\n", "</Compiler>\n        <Output>\"DiscImage\"</Output>\n        <Disc Game=\"Ma\"/>\n"));

    //The banner goes in front of the disc, and only once there's something in it
    const noBanner = editProject(parseBechaml(disc.text), { key: "banner", platform: "GameCube", value: { image: "", texts: [{ ...noText, language: "English" }] } });
    assert.ok("text" in noBanner);
    assert.equal(noBanner.text, disc.text);
    const banner = editProject(parseBechaml(disc.text), { key: "banner", platform: "GameCube", value: { image: "Banner.png", texts: [] } });
    assert.ok("text" in banner);
    assert.equal(banner.text, disc.text.replace("        <Disc", "        <Banner Image=\"Banner.png\"/>\n        <Disc"));

    //Back to homebrew keeps the disc's data
    const back = editProject(parseBechaml(disc.text), { key: "output", platform: "GameCube", value: "Homebrew" });
    assert.ok("text" in back && back.text.includes("<Output>\"Homebrew\"</Output>") && back.text.includes("<Disc Game=\"Ma\"/>"));
});

test("reports what a block can't have", () =>
{
    const problems = (block: string) => readProject(parseBechaml(projectWith(block))).problems.map(problem => problem.message);

    assert.deepEqual(problems("    <Wii>\n        <Output>\"DiscImage\"</Output>\n        <Banner/>\n        <Disc/>\n    </Wii>"), ["<Output> is for GameCube only, not for Wii.", "<Banner> is for GameCube only, not for Wii.", "<Disc> is for GameCube only, not for Wii."]);
    assert.deepEqual(problems("    <GameCube>\n        <Output>\"Iso\"</Output>\n        <Disc Region=1 Number=\"1\" Gmae=\"Ma\">\n            <Baner/>\n        </Disc>\n    </GameCube>"),
    [
        "There's no output Iso. They are Homebrew, DiscImage, DolphinDepot.",
        "<Disc> has no attribute Gmae. It knows System, Game, Region, Publisher, ConsoleRegion, Number, Version.",
        "<Disc> has no element Baner. It knows Layout.",
        "Region is a string, such as \"p\".",
        "Number is a whole number, such as 0."
    ]);

    //Where the banner was at first
    assert.deepEqual(problems("    <GameCube>\n        <Disc Game=\"q9\">\n            <Banner Image=\"Banner.png\"/>\n        </Disc>\n    </GameCube>"), ["<Banner> belongs beside <Disc>, not inside it. Move it out, into the platform's block."]);
});

test("checks the shape of disc edits, and refuses what can't be right", () =>
{
    assert.ok(isProjectEdit({ key: "disc", platform: "GameCube", value: planDisc }));
    assert.ok(!isProjectEdit({ key: "disc", platform: "GameCube", value: { ...planDisc, number: "0" } }));
    assert.ok(isProjectEdit({ key: "banner", platform: "GameCube", value: planBanner }));
    assert.ok(!isProjectEdit({ key: "banner", platform: "GameCube", value: { ...planBanner, texts: [{ language: "English" }] } }));
    assert.ok(!isProjectEdit({ key: "banner", platform: "GameCube", value: { texts: [] } }));
    assert.ok(!isProjectEdit({ key: "disc", value: planDisc }));
    assert.ok(isProjectEdit({ key: "output", platform: "GameCube", value: "DiscImage" }));
    assert.ok(!isProjectEdit({ key: "output", platform: "GameCube", value: "Iso" }));
    assert.deepEqual(editProject(parseBechaml(projectWith(planBlock)), { key: "output", platform: "Wii", value: "DiscImage" }), { message: "Roux makes disc images and store packages for GameCube only, not for Wii." });

    const mistake = (value: Partial<DiscSettings>) => discMistake({ ...planDisc, ...value });
    assert.equal(mistake({}), "");
    assert.equal(mistake({ game: "", region: "", publisher: "" }), "", "not filled in yet isn't wrong");
    assert.match(mistake({ system: "R" }), /^There's no system R\. They are G \(GameCube\)/);
    assert.match(mistake({ game: "M" }), /two letters or digits/);
    assert.match(mistake({ publisher: "m-" }), /two letters or digits/);
    assert.match(mistake({ version: 256 }), /0 to 255/);
    assert.equal(bannerMistake(planBanner), "");
    assert.match(bannerMistake({ image: "../Banner.png", texts: [] }), /inside the project/);
    assert.match(bannerMistake({ image: "", texts: [{ ...noText, language: "Polish" }] }), /^The banner has no Polish\./);

    //A letter goes with its nation's console only
    assert.match(mistake({ region: "E", consoleRegion: "Europe" }), /^The region E \(USA\) goes with the console of America,/);
    assert.match(mistake({ region: "E", consoleRegion: "Japan" }), /uses K/);
    assert.match(mistake({ region: "K", consoleRegion: "America" }), /goes with the console of Japan/);
    assert.equal(mistake({ region: "t", consoleRegion: "Japan" }), "");
    assert.match(mistake({ region: "t", consoleRegion: "Europe" }), /America or Japan/);
    assert.equal(consoleOf({ ...planDisc, region: "t", consoleRegion: "" }), "America");
    assert.equal(consoleOf({ ...planDisc, region: "K", consoleRegion: "" }), "Japan");
});

test("notes what a disc image still lacks and what doesn't fit it", async () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-disc-"));

    try
    {
        mkdirSync(path.join(folder, "Disc"));
        const picture = path.join(folder, "Disc", "Banner.png");
        assert.deepEqual(await notesOf(freeDisc, folder), ["error Image: The banner picture Disc/Banner.png can't be read. Its path starts at the project folder."]);
        writeFileSync(picture, "GIF89a");
        assert.deepEqual(await notesOf(freeDisc, folder), ["error Image: The banner picture Disc/Banner.png isn't a PNG."]);
        writeFileSync(picture, testPng(192, 64, () => [0, 0, 0, 255]));
        assert.deepEqual(await notesOf(freeDisc, folder), ["error Image: The banner picture Disc/Banner.png is 192 x 64 pixels. It has to be 96 x 32."]);
        writeFileSync(picture, testPng(96, 32, () => [0, 0, 0, 255]).subarray(0, 60));
        assert.deepEqual(await notesOf(freeDisc, folder), ["error Image: The banner picture Disc/Banner.png is damaged. Save it again."]);
        writeFileSync(picture, testPng(96, 32, () => [0, 0, 0, 255]));
        assert.deepEqual(await notesOf(freeDisc, folder), []);

        assert.deepEqual(await notesOf(undefined, folder), ["error Disc: A disc image needs a game code, a region and a publisher code in <Disc>."]);
        assert.equal((await discNotes(undefined, undefined, folder, "MyApp", [])).length, 1, "a banner that isn't there yet either is left for later");
        assert.deepEqual((await notesOf({ ...freeDisc, game: "", region: "", publisher: "" }, folder)).map(note => note.split(":")[0]), ["error Game", "error Region", "error Publisher"]);
        assert.deepEqual(await notesOf(freeDisc, folder, { ...planBanner, image: "" }), ["warning Image: There's no banner picture, so a black one is shown."]);

        //Taken, free but for the case, and taken on another system's discs
        assert.match((await notesOf({ ...freeDisc, game: "RF" }, folder))[0] ?? "", /^warning Game: The game code GRF is already in use/);
        assert.match((await notesOf({ ...freeDisc, game: "Fz" }, folder))[0] ?? "", /^warning Game: The game code GFz is free, but GFZ differs by case alone/);
        assert.match((await notesOf({ ...freeDisc, game: "43" }, folder))[0] ?? "", /^note Game: The game code G43 is free\. 43 is in use on discs of the system D/);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("checks the banner's texts in the languages the disc's console shows", async () =>
{
    const textNotes = async (texts: BannerSettings["texts"], region = "p") => (await notesOf({ ...freeDisc, region: region, consoleRegion: "" }, undefined, { image: "", texts: texts })).filter(note => !note.startsWith("warning Image"));
    const english = (text: Partial<BannerSettings["texts"][number]>) => [{ ...noText, language: "English", ...text }];

    assert.deepEqual(await textNotes(english({ shortName: "Å".repeat(31) })), []);
    assert.deepEqual(await textNotes(english({ shortName: "Å".repeat(32) })), ["error Text/English/ShortName: ShortName takes 32 bytes, but only 31 fit."], "once, though six languages take it");
    assert.deepEqual(await textNotes(english({ description: "a\nb\nc" })), ["error Text/English/Description: The banner's description has two lines at most, not 3."]);
    assert.deepEqual(await textNotes(english({ longName: "a\nb" })), ["error Text/English/LongName: LongName is one line."]);
    assert.deepEqual(await textNotes(english({ longName: "แอป" })), ["error Text/English/LongName: LongName can't hold แ: a banner for Europe's consoles stores its texts as Windows-1252."]);

    //Japan's banner takes the Japanese text, two bytes a character, and falls back to the English one
    const japanese = (shortName: string) => [{ ...noText, language: "Japanese", shortName: shortName }];
    assert.deepEqual(await textNotes(japanese("アプリ"), "J"), []);
    assert.deepEqual(await textNotes(japanese("あ".repeat(16)), "J"), ["error Text/Japanese/ShortName: ShortName takes 32 bytes, but only 31 fit."]);
    assert.deepEqual(await textNotes(english({ longMaker: "Café" }), "J"), ["error Text/English/LongMaker: LongMaker can't hold é: a banner for Japan's consoles stores its texts as Shift-JIS."]);
    assert.deepEqual(await textNotes([{ ...noText, language: "German", shortName: "x".repeat(99) }], "E"), [], "an American disc has no German");

    const german = bannerTexts(planBanner, "German", "MyApp", ["Your Name"]);
    assert.deepEqual([german.shortName.text, german.description.text], ["MyApp", "Erste Zeile\nZweite Zeile"]);
    const none = bannerTexts(undefined, "French", "MyApp", ["Your Name"]);
    assert.deepEqual([none.longName.text, none.longMaker.text, none.description.text], ["MyApp", "Your Name", ""]);
});

test("stores texts as the console reads them", () =>
{
    const bytes = (text: string, region: "Japan" | "Europe") =>
    {
        const encoded = encodeDiscText(text, region);
        return "bytes" in encoded ? Buffer.from(encoded.bytes).toString("hex") : "missing " + encoded.missing;
    };

    assert.equal(bytes("Ä€Ÿ™\n", "Europe"), "c4809f990a");
    assert.equal(bytes("Ł", "Europe"), "missing Ł");
    assert.equal(bytes("Aア漢ｱ", "Japan"), "4183418abfb1");
    assert.equal(new TextDecoder("shift_jis").decode(Buffer.from(bytes("髙①纊∪", "Japan"), "hex")), "髙①纊∪");
    assert.equal(bytes("한", "Japan"), "missing 한");
});

test("stops Generate on a disc image's errors, where they are, and only warns of a taken code", async () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-disc-"));

    try
    {
        const project = (disc: string) => writeFileSync(path.join(folder, "Project.bechaml"), newProjectText("MyApp", "GameCube").replace("</Compiler>\n", "</Compiler>\n        <Output>\"DiscImage\"</Output>\n" + disc));
        const problems = async () => (await generateProject(folder)).problems.filter(problem => problem.file.endsWith("Project.bechaml")).map(problem => problem.line + ":" + problem.column + " " + problem.severity + " " + problem.message.slice(0, 40));

        project("");
        assert.deepEqual(await problems(), ["11:9 error A disc image needs a game code, a region"]);

        project("        <Disc Game=\"q9\" Region=\"E\"\n              Publisher=\"my\" ConsoleRegion=\"Europe\"/>\n");
        assert.deepEqual(await problems(), ["13:30 error The region E (USA) goes with the console", "11:9 warning There's no banner picture, so a black on"]);

        project("        <Disc Game=\"RF\" Region=\"t\" Publisher=\"my\"/>\n");
        assert.deepEqual((await problems()).filter(problem => !problem.includes("StartWindow") && !problem.includes("picture")), ["12:15 warning The game code GRF is already in use. You"]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("offers the page bare codes, every region with its consoles, and the bytes that fit", () =>
{
    const catalog = discCatalog();
    assert.deepEqual([catalog.regions.length, new Set(catalog.regions.map(region => region.letter)).size], [62, 62]);
    assert.deepEqual(catalog.regions.find(region => "t" === region.letter), { letter: "t", name: "Thailand", consoles: ["America", "Japan"], isOfficial: false });
    assert.ok([...catalog.publishers, ...Object.values(catalog.takenGames).flat()].every(code => /^[A-Za-z0-9]{2}$/.test(code)));
    assert.ok(catalog.publishers.includes("5D") && catalog.publishers.includes("5d"));
    assert.deepEqual(catalog.languages.Europe, ["English", "German", "French", "Spanish", "Italian", "Dutch"]);
    assert.deepEqual(catalog.textBytes, { ShortName: 31, ShortMaker: 31, LongName: 63, LongMaker: 63, Description: 127 });
});
