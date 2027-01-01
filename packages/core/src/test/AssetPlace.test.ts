//Where a console's files lie, and the ones <ExtraAssets> brings
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { ProjectEdit } from "@retrofuturagui/roux-protocol";
import { parseBechaml } from "../bechaml/Parser.js";
import { generateNeed, generateProject } from "../generate/Generator.js";
import { assetNameMistake, assetNotes, assetPlaceOf, extraAssets } from "../project/AssetPlace.js";
import { editProject, isProjectEdit, newProjectText, readProject } from "../project/ProjectFile.js";
import { standInConverter } from "./StandInConverter.js";
import { testPng } from "./TestPng.js";

const withBlock = (lines: string) => newProjectText("MyApp", "GameCube").replace("</Compiler>\n", "</Compiler>\n" + lines).replace("<Assets>{ }", "<Assets>{ \"Resources\" }");
const settingsOf = (text: string) => readProject(parseBechaml(text)).values.platformSettings.GameCube;

function projectFolder(): string
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-assets-"));
    const write = (name: string, contents: string | Buffer) =>
    {
        mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
        writeFileSync(path.join(folder, name), contents);
    };

    write("Resources/Ship/Ship.obj", "mtllib Ship.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nusemtl Hull\nf 1/1 2/1 3/1\n");
    write("Resources/Ship/Ship.mtl", "newmtl Hull\nmap_Kd Hull.png\n");
    write("Resources/Ship/Hull.png", testPng(4, 4, () => [255, 0, 0, 255]));
    write("Resources/Ship/Icons/Icon.png", testPng(4, 4, () => [0, 255, 0, 255]));
    write("Resources/Ship/Ship.bechaml", "");
    write("Resources/Ship/.hidden", "");
    write("Resources/Levels/Level1.txt", "one");
    write("Notes.txt", "");
    return folder;
}

test("reads and writes <AssetPlace> and <ExtraAssets>", () =>
{
    const edited = (text: string, edit: ProjectEdit) =>
    {
        const result = editProject(parseBechaml(text), edit);
        assert.ok("text" in result, "message" in result ? result.message : "");
        return result.text;
    };

    const plain = withBlock("        <Output>\"DiscImage\"</Output>\n        <Disc Game=\"q9\"/>\n");
    const placed = edited(plain, { key: "assetPlace", platform: "GameCube", value: "InProgram" });
    const both = edited(placed, { key: "extraAssets", platform: "GameCube", value: ["Resources/Levels", "Resources/Ship/Ship.obj"] });
    assert.ok(both.includes("</Output>\n        <AssetPlace>\"InProgram\"</AssetPlace>\n        <ExtraAssets>{ \"Resources/Levels\", \"Resources/Ship/Ship.obj\" }</ExtraAssets>\n        <Disc "), both);
    assert.deepEqual([settingsOf(both)?.assetPlace, settingsOf(both)?.extraAssets], ["InProgram", ["Resources/Levels", "Resources/Ship/Ship.obj"]]);
    assert.equal(edited(edited(both, { key: "extraAssets", platform: "GameCube", value: [] }), { key: "assetPlace", platform: "GameCube", value: "" }), plain);

    const message = (edit: ProjectEdit) => { const result = editProject(parseBechaml(plain), edit); return "message" in result ? result.message : ""; };
    assert.match(message({ key: "extraAssets", platform: "GameCube", value: ["Resources/../../Secrets"] }), /without \. or \.\./);
    assert.match(message({ key: "extraAssets", platform: "GameCube", value: ["C:/Resources"] }), /relative to the project folder/);
    assert.match(message({ key: "extraAssets", platform: "GameCube", value: ["Resources", "Resources"] }), /listed twice/);
    assert.match(message({ key: "assetPlace", platform: "Windows", value: "BesideApp" }), /for GameCube only/);
    assert.deepEqual(["InProgram", "", "Outside", 1].map(value => isProjectEdit({ key: "assetPlace", platform: "GameCube", value: value })), [true, true, false, false]);
    assert.deepEqual([["Resources"], "Resources", [1]].map(value => isProjectEdit({ key: "extraAssets", platform: "GameCube", value: value })), [true, false, false]);

    const problems = (text: string) => readProject(parseBechaml(text)).problems.map(problem => problem.message);
    assert.deepEqual(problems(withBlock("        <AssetPlace>\"Outside\"</AssetPlace>\n")), ["There's no asset place Outside. They are InProgram and BesideApp."]);
    assert.deepEqual(problems(newProjectText("MyApp", "Windows").replace("</Compiler>\n", "</Compiler>\n        <ExtraAssets>{ }</ExtraAssets>\n")), ["<ExtraAssets> is for GameCube only, not for Windows."]);
});

test("puts a disc's files beside the app, and the others' in the program unless they're told otherwise", () =>
{
    assert.deepEqual([assetPlaceOf({ output: "DiscImage" }), assetPlaceOf({ output: "Homebrew" }), assetPlaceOf({ output: "DolphinDepot" }), assetPlaceOf({}), assetPlaceOf(undefined)], ["BesideApp", "InProgram", "InProgram", "InProgram", "InProgram"]);
    assert.deepEqual([assetPlaceOf({ output: "DiscImage", assetPlace: "InProgram" }), assetPlaceOf({ assetPlace: "BesideApp" })], ["InProgram", "BesideApp"]);
});

test("refuses names the app couldn't open", () =>
{
    const beside = (name: string) => assetNameMistake(name, "BesideApp");
    assert.equal(beside("Assets/Ship/Red Hull (1).png.gx"), "");
    assert.equal(beside("Assets/" + "x".repeat(121)), "");
    assert.match(beside("Assets/" + "x".repeat(122)), /up to 128 bytes, and this one has 129/);
    assert.match(assetNameMistake("Assets/" + "ü".repeat(61), "InProgram"), /this one has 129/, "bytes, not letters");
    assert.equal(assetNameMistake("Assets/Grün.png", "InProgram"), "");
    assert.match(beside("Assets/Grün.png.gx"), /Rename it without ü/);
    assert.match(beside("Assets/a\nb"), /without the control character/);
    assert.match(beside("Assets/a;b"), /without ;/);
    assert.equal(beside("Assets" + "/a".repeat(15)), "");
    assert.match(beside("Assets" + "/a".repeat(16)), /more than 15 folders/);
    assert.match(beside("Assets/app.txt"), /Roux writes a file of that name/);
});

test("finds what the entries bring, by its name in the app", async () =>
{
    const folder = projectFolder();

    try
    {
        const files = async (names: string[]) => (await extraAssets(folder, ["Resources"], names)).map(asset => asset.file + (asset.isNamed ? " *" : ""));
        assert.deepEqual(await files(["Resources/Ship"]), ["Assets/Ship/Hull.png", "Assets/Ship/Icons/Icon.png", "Assets/Ship/Ship.mtl", "Assets/Ship/Ship.obj"], "neither hidden nor Roux's own");
        assert.deepEqual(await files(["Resources/Ship/Hull.png", "Resources/Ship/Icons", "Resources/Ship"]), ["Assets/Ship/Hull.png *", "Assets/Ship/Icons/Icon.png", "Assets/Ship/Ship.mtl", "Assets/Ship/Ship.obj"]);

        const notes = async (settings: Parameters<typeof assetNotes>[0]) => (await assetNotes(settings, folder, ["Resources"])).map(note => note.severity + " " + note.field + " " + note.text.slice(0, 32));
        const settings = { language: "C++", standard: "23", compiler: "devkitPPC", compilerFlags: [] };
        assert.deepEqual(await notes({ ...settings, output: "DiscImage", assetPlace: "BesideApp", extraAssets: ["Resources/Levels"] }), []);
        assert.deepEqual(await notes({ ...settings, extraAssets: ["Resources/Lost", "Notes.txt"] }), ["error ExtraAssets There's no Resources/Lost in the", "error ExtraAssets Notes.txt lies outside the asset"]);
        assert.deepEqual(await notes({ ...settings, output: "Homebrew", assetPlace: "BesideApp" }), [], "an SD card holds them");
        assert.deepEqual(await notes({ ...settings, output: "DolphinDepot", assetPlace: "BesideApp" }), ["warning AssetPlace A Dolphin Depot package holds on"]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("converts the extra files a console can't read itself and lists all of them for the build", async () =>
{
    const folder = projectFolder();
    const list = (name: string) => new RegExp("set\\(" + name + "\\n((?: {8}.*\\n)*)").exec(readFileSync(path.join(folder, "source/generated/Project.cmake"), "utf8"))?.[1]?.trim().split("\n").map(line => line.trim().replace("${PROJECT_SOURCE_DIR}/", "")) ?? [];
    const write = (lines: string) => writeFileSync(path.join(folder, "Project.bechaml"), withBlock(lines));
    const generate = async () => (await generateProject(folder, undefined, standInConverter)).problems.filter(problem => !problem.message.includes("StartWindow") && !problem.message.includes("picture"));
    const extra = "        <ExtraAssets>{ \"Resources/Ship\", \"Resources/Levels/Level1.txt\" }</ExtraAssets>\n";
    const disc = "        <Output>\"DiscImage\"</Output>\n" + extra + "        <Disc Game=\"q9\" Region=\"E\" Publisher=\"my\"/>\n";

    try
    {
        write(disc);
        assert.deepEqual(await generate(), []);
        assert.deepEqual(list("ROUX_EMBEDDED_ASSETS"), []);
        assert.deepEqual(list("ROUX_BESIDE_ASSETS"),
        [
            "\"source/generated/Pictures/Assets/Ship/Icons/Icon.png.gx\" \"Assets/Ship/Icons/Icon.png.gx\"",
            "\"source/generated/Models/Assets/Ship/Hull.png.gx\" \"Assets/Ship/Hull.png.model.gx\"",
            "\"source/generated/Models/Assets/Ship/Ship.obj.plgn\" \"Assets/Ship/Ship.obj.plgn\"",
            "\"Resources/Levels/Level1.txt\" \"Assets/Levels/Level1.txt\""
        ], "the model brings its picture, and what it's made from stays out");
        assert.ok(readFileSync(path.join(folder, "CMakeLists.txt"), "utf8").includes("    rfg_place_assets(\"MyApp\" \"com.example.myapp\" \"0.1.0\" ${ROUX_BESIDE_ASSETS})\n"));

        //A file that's only copied is the build's matter. A new one in a folder isn't
        assert.equal(await generateNeed(folder), "unchanged");
        writeFileSync(path.join(folder, "Resources/Levels/Level1.txt"), "two");
        assert.equal(await generateNeed(folder), "unchanged");
        writeFileSync(path.join(folder, "Resources/Ship/Crew.txt"), "");
        assert.equal(await generateNeed(folder), "changed");
        await generate();
        assert.ok(list("ROUX_BESIDE_ASSETS").includes("\"Resources/Ship/Crew.txt\" \"Assets/Ship/Crew.txt\""));

        //The other place has the same files by their plain names
        write(extra);
        assert.deepEqual(await generate(), []);
        assert.deepEqual(list("ROUX_BESIDE_ASSETS"), []);
        assert.deepEqual(list("ROUX_EMBEDDED_ASSETS").map(line => line.split(" ").at(-1)), ["\"Assets/Ship/Icons/Icon.png\"", "\"Assets/Ship/Hull.png.model\"", "\"Assets/Ship/Ship.obj\"", "\"Assets/Levels/Level1.txt\"", "\"Assets/Ship/Crew.txt\""]);

        //Listed by itself, a model's picture comes as a picture too
        write(disc.replace("\"Resources/Ship\"", "\"Resources/Ship\", \"Resources/Ship/Hull.png\""));
        await generate();
        assert.ok(list("ROUX_BESIDE_ASSETS").includes("\"source/generated/Pictures/Assets/Ship/Hull.png.gx\" \"Assets/Ship/Hull.png.gx\""));

        //A name the disc can't have stops Generate at the entry bringing it
        writeFileSync(path.join(folder, "Resources/Ship/Größe.txt"), "");
        write(disc);
        assert.deepEqual((await generate()).map(problem => [problem.severity, problem.line, problem.column, problem.message.slice(0, 56)]), [["error", 12, 24, "Assets/Ship/Größe.txt can't lie beside the app, as names"]]);
        rmSync(path.join(folder, "Resources/Ship/Größe.txt"));

        write("");
        assert.deepEqual(await generate(), []);
        assert.ok(!readdirSync(path.join(folder, "source/generated/Pictures"), { recursive: true }).some(name => String(name).endsWith(".gx")), "nothing old is left");
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});
