import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { BannerSettings, DepotSettings, FontLicense, ProjectValues } from "@retrofuturagui/roux-protocol";
import { parseBechaml } from "../bechaml/Parser.js";
import { depotCatalog, depotEntry, depotMistake, depotNotes } from "../depot/DepotChecks.js";
import { fontNotes, type FindLicense } from "../depot/FontNotes.js";
import { generateProject } from "../generate/Generator.js";
import { editProject, isProjectEdit, newProjectText, readProject } from "../project/ProjectFile.js";
import { testPng } from "./TestPng.js";

const planBlock = [
    "    <GameCube>",
    "        <Language Name=\"C++\" Standard=\"23\"/>",
    "        <Compiler>\"devkitPPC\"</Compiler>",
    "        <Output>\"DolphinDepot\"</Output>",
    "        <Banner Image=\"Disc/Banner.png\">",
    "            <Text Language=\"English\" ShortName=\"MyApp\" ShortMaker=\"Me\">\"First line\\nSecond line\"</Text>",
    "        </Banner>",
    "        <DolphinDepot Slug=\"my-app\" Category=\"demos\" Summary=\"One line for the store's list\">",
    "            <Description>\"A longer text for the app's own page\"</Description>",
    "            <Release Host=\"GitHub\" Repository=\"owner/my-app\"/>              <!-- or \"GitLab\", \"Codeberg\" -->",
    "            <Permission>\"Redistribution of the unmodified program is permitted.\"</Permission>",
    "            <Consoles>{ \"gamecube\" }</Consoles>",
    "            <Peripherals>{ \"controller\", \"memory_card\" }</Peripherals>",
    "            <Screenshots>{ \"Store/Menu.png\", \"Store/Game.png\" }</Screenshots>",
    "            <Hero>\"Store/Hero.png\"</Hero>",
    "        </DolphinDepot>",
    "    </GameCube>"
].join("\n");

const planDepot: DepotSettings =
{
    slug: "my-app",
    category: "demos",
    summary: "One line for the store's list",
    description: "A longer text for the app's own page",
    host: "GitHub",
    repository: "owner/my-app",
    permission: "Redistribution of the unmodified program is permitted.",
    consoles: ["gamecube"],
    peripherals: ["controller", "memory_card"],
    screenshots: ["Store/Menu.png", "Store/Game.png"],
    hero: "Store/Hero.png"
};

const emptyDepot: DepotSettings = { slug: "", category: "", summary: "", description: "", host: "", repository: "", permission: "", consoles: [], peripherals: [], screenshots: [], hero: "" };

//Nothing left to say about it but the banner's missing picture
const plainDepot: DepotSettings = { ...emptyDepot, category: "demos", summary: "An app", host: "GitHub", repository: "owner/my-app" };
const bannerWarning = "warning Image: There's no banner picture, so a black one is shown.";

const project = { name: "My_App", authors: ["Your Name", "Someone Else"], license: "MIT" };
const projectWith = (block: string) => "<Project>\n    <Name>\"MyApp\"</Name>\n    <Platforms>{ \"GameCube\" }</Platforms>\n" + block + "\n</Project>\n";
const bannerWith = (description: string, longName = "", longMaker = ""): BannerSettings => ({ image: "", texts: [{ language: "English", shortName: "", longName: longName, shortMaker: "", longMaker: longMaker, description: description }] });

async function withFolder(run: (folder: string) => Promise<void>): Promise<void>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-depot-"));

    try
    {
        await run(folder);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
}

test("reads the plan's <DolphinDepot> and writes it back unchanged", () =>
{
    const source = projectWith(planBlock);
    const { values, problems } = readProject(parseBechaml(source));
    assert.deepEqual(problems, []);
    assert.equal(values.platformSettings.GameCube?.output, "DolphinDepot");
    assert.deepEqual(values.platformSettings.GameCube?.depot, planDepot);

    const same = editProject(parseBechaml(source), { key: "depot", platform: "GameCube", value: planDepot });
    assert.ok("text" in same);
    assert.equal(same.text, source);
});

test("changes only what an edit changes, adds parts in order and takes out what it empties", () =>
{
    const edit = (source: string, value: DepotSettings) =>
    {
        const result = editProject(parseBechaml(source), { key: "depot", platform: "GameCube", value: value });
        assert.ok("text" in result, "message" in result ? result.message : "");
        const { values, problems } = readProject(parseBechaml(result.text));
        assert.deepEqual(problems, []);
        assert.deepEqual(values.platformSettings.GameCube?.depot, value);
        return result.text;
    };

    const source = projectWith(planBlock);
    assert.equal(edit(source, { ...planDepot, category: "games" }), source.replace("\"demos\"", "\"games\""));
    assert.equal(edit(source, { ...planDepot, repository: "owner/other" }), source.replace("owner/my-app", "owner/other"));
    assert.equal(edit(source, { ...planDepot, peripherals: ["controller"] }), source.replace("{ \"controller\", \"memory_card\" }", "{ \"controller\" }"));
    assert.equal(edit(source, { ...planDepot, slug: "", hero: "" }), source.replace(" Slug=\"my-app\"", "").replace("            <Hero>\"Store/Hero.png\"</Hero>\n", ""));

    const emptied = edit(source, emptyDepot);
    assert.ok(["Release", "Description", "Permission", "Consoles", "Screenshots"].every(name => !emptied.includes("<" + name)));
    assert.ok(emptied.includes("<Banner Image=\"Disc/Banner.png\">"), "the banner stays");

    //Into a block that has none, one part after another and in no order
    const bare = projectWith("    <GameCube>\n        <Compiler>\"devkitPPC\"</Compiler>\n        <Disc Game=\"q9\"/>\n    </GameCube>");
    const first = edit(bare, { ...emptyDepot, hero: "Store/Hero.png" });
    const second = edit(first, { ...emptyDepot, hero: "Store/Hero.png", host: "Codeberg", repository: "owner/my-app" });
    const third = edit(second, { ...planDepot, host: "Codeberg" });
    const order = ["<Disc ", "<DolphinDepot ", "<Description>", "<Release ", "<Permission>", "<Consoles>", "<Peripherals>", "<Screenshots>", "<Hero>"].map(part => third.indexOf(part));
    assert.equal(readProject(parseBechaml(third)).problems.length, 0);
    assert.ok(third.includes("\n            <Description>"), "each on a line of its own");
    assert.ok(order.every((place, index) => 0 < place && (0 === index || (order[index - 1] ?? 0) < place)), third);
});

test("keeps a text's quotes and line breaks", () =>
{
    const value = { ...planDepot, description: "Says \"hello\"\nC:\\Games" };
    const result = editProject(parseBechaml(projectWith(planBlock)), { key: "depot", platform: "GameCube", value: value });
    assert.ok("text" in result);
    assert.deepEqual(readProject(parseBechaml(result.text)).values.platformSettings.GameCube?.depot, value);
});

test("reports what <DolphinDepot> can't have", () =>
{
    const problems = (block: string) => readProject(parseBechaml(projectWith(block))).problems.map(problem => problem.message);

    assert.deepEqual(problems("    <Wii>\n        <DolphinDepot/>\n    </Wii>"), ["<DolphinDepot> is for GameCube only, not for Wii."]);
    assert.deepEqual(problems("    <GameCube>\n        <DolphinDepot Name=\"MyApp\">\n            <Release Host=\"GitHub\" Tag=\"v1\"/>\n            <Icon/>\n        </DolphinDepot>\n    </GameCube>").map(message => message.split(".")[0]),
        ["<DolphinDepot> has no attribute Name", "<DolphinDepot> has no element Icon", "<Release> has no attribute Tag"]);
    assert.equal(problems("    <GameCube>\n        <DolphinDepot Slug=1>\n            <Consoles>\"gamecube\"</Consoles>\n        </DolphinDepot>\n    </GameCube>").length, 2);
});

test("checks the shape of package edits, and refuses what can't be right", () =>
{
    assert.ok(isProjectEdit({ key: "depot", platform: "GameCube", value: planDepot }));
    assert.ok(isProjectEdit({ key: "output", platform: "GameCube", value: "DolphinDepot" }));
    assert.ok(!isProjectEdit({ key: "depot", value: planDepot }));
    assert.ok(!isProjectEdit({ key: "depot", platform: "GameCube", value: null }));
    assert.ok(!isProjectEdit({ key: "depot", platform: "GameCube", value: { ...planDepot, consoles: "gamecube" } }));
    assert.ok(!isProjectEdit({ key: "depot", platform: "GameCube", value: { ...planDepot, screenshots: [1] } }));
    assert.ok(!isProjectEdit({ key: "depot", platform: "GameCube", value: { slug: "my-app" } }));
    assert.deepEqual(editProject(parseBechaml(projectWith(planBlock)), { key: "depot", platform: "Wii", value: planDepot }), { message: "Roux makes disc images and store packages for GameCube only, not for Wii." });
    assert.ok("message" in editProject(parseBechaml(projectWith(planBlock)), { key: "depot", platform: "GameCube", value: { ...planDepot, slug: "My App" } }));

    const mistake = (value: Partial<DepotSettings>) => depotMistake({ ...planDepot, ...value });
    assert.equal(mistake({}), "");
    assert.equal(depotMistake(emptyDepot), "", "not filled in yet isn't wrong");

    for (const slug of ["My-App", "my_app", "my--app", "-my-app", "my-app-", "my app"])
        assert.match(mistake({ slug: slug }), /^The slug is made of lowercase/, slug);

    for (const repository of ["my-app", "https://github.com/owner/my-app", "owner/my-app/", "owner/my app"])
        assert.match(mistake({ repository: repository }), /^The repository is its owner and its name/, repository);

    assert.match(mistake({ category: "Demos" }), /^There's no category Demos\. They are games,/);
    assert.match(mistake({ host: "itch.io" }), /^Roux doesn't know releases on itch\.io, only on GitHub, GitLab, Codeberg\./);
    assert.match(mistake({ consoles: ["wii"] }), /^The store has no console wii\./);
    assert.match(mistake({ peripherals: ["controller", "controller"] }), /^controller is listed twice\./);
    assert.match(mistake({ screenshots: ["1.png", "2.png", "3.png", "4.png"] }), /3 screenshots at most, not 4/);
    assert.match(mistake({ screenshots: ["1.png", "1.png"] }), /^1\.png is listed twice\./);
    assert.match(mistake({ screenshots: ["../Menu.png"] }), /inside the project folder/);
    assert.notEqual(mistake({ hero: "C:/Hero.png" }), "");
});

test("fills in what the project leaves out", () =>
{
    assert.deepEqual(depotEntry(undefined, bannerWith("First line\nSecond line"), project),
    {
        name: "My_App", author: "Your Name", license: "MIT", slug: "my-app", summary: "First line Second line", description: "", permission: "", consoles: ["gamecube"], peripherals: ["controller"]
    });

    const entry = depotEntry({ ...planDepot, slug: "other", summary: "Mine" }, bannerWith("The banner's"), { ...project, license: "Proprietary" });
    assert.deepEqual([entry.slug, entry.summary, entry.license, entry.peripherals], ["other", "Mine", "NONE", ["controller", "memory_card"]]);

    //The banner's full names may hold spaces, which the project's name can't. The slug stays the project's
    const named = depotEntry(undefined, bannerWith("", "My App", "My Company"), project);
    assert.deepEqual([named.name, named.author, named.slug], ["My App", "My Company", "my-app"]);
    assert.equal(depotEntry(undefined, bannerWith("", " "), project).name, "My_App");
    assert.equal(depotEntry(undefined, undefined, { name: "_My__App_", authors: [], license: "" }).slug, "my-app");
});

test("notes what a package still lacks and what the store wouldn't take", async () => withFolder(async folder =>
{
    const notes = async (depot: DepotSettings | undefined, banner?: BannerSettings, values: Pick<ProjectValues, "name" | "authors" | "license"> = project) =>
        (await depotNotes(depot, banner, values, folder)).map(note => note.severity + " " + note.field + ": " + note.text);
    const fields = async (...parameters: Parameters<typeof notes>) => (await notes(...parameters)).map(note => note.split(":")[0]);

    assert.deepEqual(await fields(undefined), ["error DolphinDepot"]);
    assert.deepEqual(await fields(emptyDepot), ["error Category", "error Release", "error Summary", "warning Image"]);
    assert.deepEqual(await notes(plainDepot), [bannerWarning]);
    assert.deepEqual(await fields({ ...plainDepot, host: "" }), ["error Host", "warning Image"]);
    assert.deepEqual(await fields({ ...plainDepot, repository: "" }), ["error Repository", "warning Image"]);
    assert.deepEqual(await fields({ ...plainDepot, category: "Demos" }), ["error Category", "warning Image"], "a wrong word is reported once");

    //A summary of its own, or the banner's
    assert.deepEqual(await notes({ ...plainDepot, summary: "" }, bannerWith("First line\nSecond line")), [bannerWarning]);
    assert.deepEqual(await notes({ ...plainDepot, summary: "a".repeat(160), description: "b".repeat(500) }), [bannerWarning]);
    assert.match((await notes({ ...plainDepot, summary: "a".repeat(161) }))[0] ?? "", /^error Summary: Summary has 161 characters, but only 160 fit\.$/);
    assert.match((await notes({ ...plainDepot, description: "a".repeat(501) }))[0] ?? "", /^error Description: .*501 characters, but only 500 fit\.$/);
    assert.match((await notes({ ...plainDepot, summary: "Two\nlines" }))[0] ?? "", /^error Summary: Summary is one line\.$/);
    assert.match((await notes({ ...plainDepot, description: "A\ttab" }))[0] ?? "", /control character/);

    //The banner takes letters the store's texts can't have
    assert.deepEqual(await notes({ ...plainDepot, summary: "" }, bannerWith("Für dich")), ["error Summary: Summary, left out and so taken from the banner's English description, can't hold ü: the store takes ASCII characters only.", bannerWarning]);
    assert.match((await notes({ ...plainDepot, description: "Fun 🎮" }))[0] ?? "", /can't hold 🎮: /);

    //What comes from the project
    assert.deepEqual(await fields(plainDepot, undefined, { ...project, license: "Proprietary" }), ["error Permission", "warning Image"]);
    assert.deepEqual(await notes({ ...plainDepot, permission: planDepot.permission }, undefined, { ...project, license: "Proprietary" }), [bannerWarning]);
    assert.deepEqual(await fields(plainDepot, undefined, { ...project, license: "MIT/X11" }), ["error License", "warning Image"]);
    assert.deepEqual(await fields(plainDepot, undefined, { ...project, authors: [] }), ["error Authors", "warning Image"]);
    assert.deepEqual(await fields(plainDepot, undefined, { ...project, authors: ["Jürgen"] }), ["error Authors", "warning Image"]);
    assert.deepEqual(await notes(plainDepot, bannerWith("", "My App", "My Company"), { ...project, authors: ["Jürgen"] }), [bannerWarning], "the banner's developer stands in");
    assert.deepEqual(await notes(plainDepot, bannerWith("", "Übung", "Jürgen")),
    [
        "error Text/English/LongName: LongName, the app's name in the store, can't hold Ü: the store takes ASCII characters only.",
        "error Text/English/LongMaker: LongMaker, the author in the store, can't hold ü: the store takes ASCII characters only.",
        bannerWarning
    ]);
    assert.equal((await fields(plainDepot, bannerWith("", "Two\nlines"))).length, 2, "what the banner's checks say isn't said twice");
    assert.deepEqual(await fields(plainDepot, undefined, { ...project, name: "___" }), ["error Slug", "warning Image"]);
}));

test("checks the store's pictures", async () => withFolder(async folder =>
{
    const black = () => [0, 0, 0, 255];
    writeFileSync(path.join(folder, "Menu.png"), testPng(640, 480, black));
    writeFileSync(path.join(folder, "Hero.png"), testPng(640, 160, black));
    writeFileSync(path.join(folder, "Banner.png"), testPng(96, 32, black));
    writeFileSync(path.join(folder, "Text.png"), "no picture");
    const notes = async (value: Partial<DepotSettings>) => (await depotNotes({ ...plainDepot, ...value }, { image: "Banner.png", texts: [] }, project, folder)).map(note => note.field + ": " + note.text);

    assert.deepEqual(await notes({ screenshots: ["Menu.png"], hero: "Hero.png" }), []);
    assert.deepEqual(await notes({ screenshots: ["Menu.png", "Hero.png", "Text.png"], hero: "Missing.png" }),
    [
        "Screenshots: The screenshot Hero.png is 640 x 160 pixels. It has to be 640 x 480.",
        "Screenshots: The screenshot Text.png isn't a PNG.",
        "Hero: The hero picture Missing.png can't be read. Its path starts at the project folder."
    ]);
    assert.deepEqual((await notes({ screenshots: ["../Menu.png"] })).length, 1, "a path outside the project isn't read");
}));

test("warns of fonts that may not be given away inside the app", async () => withFolder(async folder =>
{
    const table = (name: string, encoding: string) => ["FontCartographer 1", "Name " + name, "Size 16", "Encoding " + encoding, "Format PNG", "Pages 1", "Page 0 64 64 " + name + "_0.png", "Glyphs 1", "65 65 0 0 0 8 8 0 8 8", ""].join("\n");
    const bake = (name: string, recipe: string | undefined, encoding = "ASCII") =>
    {
        const place = path.join(folder, "Resources", "Fonts", "Bitmap", name);
        mkdirSync(place, { recursive: true });
        writeFileSync(path.join(place, name + ".txt"), table(name, encoding));

        if (recipe)
            writeFileSync(path.join(place, name + ".bechaml"), "<BitmapFont Size=16 Encoding=\"" + encoding + "\">\n" + recipe + "\n</BitmapFont>\n");
    };

    const asked: string[] = [];
    const findLicense: FindLicense = async font =>
    {
        const name = font.family ?? font.file ?? "";
        asked.push(name);

        if ("Missing Sans" === name)
            throw new Error("Missing Sans isn't installed.");

        return { isBundlable: "Free Sans" === name } as FontLicense;
    };

    const values = { ...readProject(parseBechaml(projectWith(planBlock))).values, assets: ["Resources"], appSettings: "" };
    const notes = async () => (await fontNotes(folder, values, "GameCube", findLicense)).map(note => note.severity + " " + note.field + ": " + note.text);

    bake("Free", "    <Block Family=\"Free Sans\">\"Basic Latin\"</Block>");
    assert.deepEqual(await notes(), []);

    bake("Mixed", "    <Block File=\"Fonts/Paid.ttf\">\"Basic Latin\"</Block>\n    <Block Family=\"Free Sans\">\"Hiragana\"</Block>\n    <Fallback Family=\"Missing Sans\"/>");
    bake("Old", undefined);
    bake("Elsewhere", "    <Block Family=\"Other Paid\">\"Basic Latin\"</Block>", "ShiftJIS-CP932");
    asked.length = 0;
    const found = await notes();
    assert.equal(found.length, 3, found.join("\n"));
    assert.match(found[0] ?? "", /^warning Fonts: The bitmap font Mixed is baked from Paid\.ttf\. Roux doesn't know a license/);
    assert.match(found[1] ?? "", /^warning Fonts: The bitmap font Mixed is baked from Missing Sans, not found on this computer/);
    assert.match(found[2] ?? "", /^warning Fonts: The bitmap font Old was baked elsewhere/);
    assert.deepEqual(asked.sort(), ["Fonts/Paid.ttf", "Free Sans", "Missing Sans"], "each font is asked for once, and those the app doesn't use aren't");
}));

test("stops Generate on a package's errors, where they are", async () => withFolder(async folder =>
{
    const write = (depot: string, output = "DolphinDepot") => writeFileSync(path.join(folder, "Project.bechaml"), newProjectText("MyApp", "GameCube").replace("</Compiler>\n", "</Compiler>\n        <Output>\"" + output + "\"</Output>\n" + depot));
    const problems = async () => (await generateProject(folder)).problems.filter(problem => problem.file.endsWith("Project.bechaml") && !problem.message.includes("StartWindow")).map(problem => problem.line + ":" + problem.column + " " + problem.severity + " " + problem.message.slice(0, 30));

    write("");
    assert.deepEqual(await problems(), ["11:9 error A Dolphin Depot package needs "]);

    const depot = "        <DolphinDepot Category=\"demos\"\n                      Summary=\"Für dich\">\n            <Release Host=\"GitHub\"/>\n            <Permission>\"Yes\"</Permission>\n        </DolphinDepot>\n";
    write(depot);
    const found = await problems();
    assert.ok(found.includes("13:23 error Summary can't hold ü: the stor"), found.join("\n"));
    assert.ok(found.includes("14:13 error The release needs a Repository"), found.join("\n"));

    //The other outputs don't look at it
    write(depot, "Homebrew");
    assert.deepEqual(await problems(), []);
}));

test("offers the page words it takes back", () =>
{
    const catalog = depotCatalog();
    assert.equal(depotMistake({ ...emptyDepot, consoles: catalog.consoles, peripherals: catalog.peripherals }), "");
    assert.ok(catalog.categories.every(category => "" === depotMistake({ ...emptyDepot, category: category })));
    assert.ok(catalog.hosts.every(host => "" === depotMistake({ ...emptyDepot, host: host })));
    assert.deepEqual([catalog.textLengths, catalog.screenshotCount], [{ Summary: 160, Description: 500, Permission: 500 }, 3]);
});
