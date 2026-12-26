import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { BannerSettings, DepotSettings, ProjectValues } from "@retrofuturagui/roux-protocol";
import { buildDepotPackage, makesDepotPackage } from "../depot/DepotBuild.js";
import { depotEntry } from "../depot/DepotChecks.js";
import { makeManifest } from "../depot/Manifest.js";
import { testProgram } from "./TestDisc.js";
import { testPng } from "./TestPng.js";

const depot: DepotSettings =
{
    slug: "", category: "demos", summary: "One line", description: "", host: "GitHub", repository: "owner/my-app", permission: "",
    consoles: [], peripherals: [], screenshots: [], hero: ""
};
const banner: BannerSettings = { image: "Banner.png", texts: [{ language: "English", shortName: "", longName: "My App", shortMaker: "", longMaker: "My Company", description: "First line\nSecond line" }] };
const project = (settings: DepotSettings | undefined = depot, output = "DolphinDepot") => ({ name: "My_App", authors: ["Your Name"], license: "MIT", platforms: ["GameCube"], platformSettings: { GameCube: { output: output, depot: settings, banner: banner }, Windows: { output: output } } }) as unknown as ProjectValues;

test("makes a package only for a platform that asks for one", () =>
{
    assert.equal(makesDepotPackage(project(), "GameCube"), true);
    assert.equal(makesDepotPackage(project(depot, "DiscImage"), "GameCube"), false);
    assert.equal(makesDepotPackage({ ...project(), platforms: ["Windows"] }, "GameCube"), false, "a platform the project left keeps its settings");
    assert.equal(makesDepotPackage({ ...project(), platforms: ["Windows"] }, "Windows"), false);
    assert.equal(makesDepotPackage(undefined, "GameCube"), false);
});

test("writes the manifest the store's registry takes", () =>
{
    const manifest = (change: Partial<DepotSettings> = {}, license = "MIT") =>
    {
        const settings = { ...depot, ...change };
        const text = makeManifest(settings, depotEntry(settings, banner, { ...project(), license: license }), "My_App.dol");
        assert.ok(text.startsWith("{\n    \"name\"") && text.endsWith("}\n"), "laid out as the registry's own");
        return JSON.parse(text) as Record<string, unknown>;
    };

    assert.deepEqual(manifest(),
    {
        name: "My App",
        author: "My Company",
        description_short: "One line",
        category: "demos",
        platforms: ["gamecube"],
        peripherals: ["controller"],
        license: { spdx: "MIT" },
        source: { type: "github_release", repository: "owner/my-app", asset_pattern: "My_App.dol" },
        treatments:
        [
            { treatment: "contents.move", arguments: ["My_App.dol", "apps/my-app/default.dol"] },
            { treatment: "registry.copy", arguments: ["opening.bnr", "apps/my-app/opening.bnr"] }
        ]
    });

    assert.deepEqual(manifest({ host: "GitLab" }).source, { type: "gitlab_release", repository: "owner/my-app", asset_pattern: "My_App.dol" });
    assert.deepEqual(manifest({ host: "Codeberg" }).source, { type: "direct_url", url: "https://codeberg.org/owner/my-app/releases/download/latest/My_App.dol" });

    const full = manifest({ slug: "other", summary: "", description: "Longer", permission: "Give it away.", consoles: ["gamecube", "dolphin"], peripherals: ["keyboard"] }, "Proprietary");
    assert.deepEqual([full.description_short, full.description_long, full.license], ["First line Second line", "Longer", { spdx: "NONE", notes: "Give it away." }]);
    assert.deepEqual([full.platforms, full.peripherals], [["gamecube", "dolphin"], ["keyboard"]]);
    assert.ok(JSON.stringify(full.treatments).includes("apps/other/default.dol"));
});

test("fills the store's folders, and touches only what changed and what it wrote itself", async () =>
{
    const root = mkdtempSync(path.join(os.tmpdir(), "roux-depot-"));
    const build = path.join(root, "build");
    const place = path.join(build, "DolphinDepot");
    const make = (settings: DepotSettings | undefined = depot) => buildDepotPackage(root, build, project(settings), "GameCube");
    const files = () => readdirSync(place, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => path.relative(place, path.join(entry.parentPath, entry.name)).split(path.sep).join("/")).sort();
    const picture = (name: string, width: number, height: number, shade: number) => writeFileSync(path.join(root, name), testPng(width, height, () => [shade, 0, 0, 255]));
    const read = (name: string) => readFileSync(path.join(place, name));

    try
    {
        mkdirSync(build);
        picture("Banner.png", 96, 32, 255);
        picture("Menu.png", 640, 480, 10);
        picture("Game.png", 640, 480, 20);
        picture("Hero.png", 640, 160, 30);
        assert.match((await make()).problem, /no My_App\.dol in .*build the project first/);
        assert.ok(!existsSync(place), "nothing half made");
        writeFileSync(path.join(build, "My_App.dol"), testProgram());

        const pictured = { ...depot, screenshots: ["Menu.png", "Game.png"], hero: "Hero.png" };
        const first = await make(pictured);
        const plain = ["registry/my-app/banner.png", "registry/my-app/manifest.json", "registry/my-app/opening.bnr", "sd/apps/my-app/default.dol", "sd/apps/my-app/opening.bnr"];
        const pictures = ["registry/my-app/hero.png", "registry/my-app/screenshot0.png", "registry/my-app/screenshot1.png"];
        assert.deepEqual([first.problem, first.notes, first.removed, first.folder], ["", [], [], place]);
        assert.deepEqual([...first.written].sort(), [...plain, ...pictures].sort());
        assert.deepEqual(files(), [".roux-files.json", ...[...plain, ...pictures].sort()]);
        assert.match(first.nextStep, /uploads nothing.*attach My_App\.dol to a release of owner\/my-app on GitHub, then open a pull request with registry\/my-app\//);

        assert.ok(read("sd/apps/my-app/default.dol").equals(testProgram()));
        assert.ok(read("registry/my-app/opening.bnr").equals(read("sd/apps/my-app/opening.bnr")));
        assert.deepEqual([read("registry/my-app/opening.bnr").length, read("registry/my-app/opening.bnr").toString("latin1", 0, 4)], [6496, "BNR1"]);
        assert.ok(read("registry/my-app/screenshot1.png").equals(readFileSync(path.join(root, "Game.png"))));

        //Nothing changed, so every file keeps its time
        const before = new Date(2020, 0, 1);
        const manifest = path.join(place, "registry", "my-app", "manifest.json");
        utimesSync(manifest, before, before);
        const second = await make(pictured);
        assert.deepEqual([second.written, second.removed], [[], []]);
        assert.equal(statSync(manifest).mtimeMs, before.getTime());

        //One screenshot less and something of the user's beside them
        writeFileSync(path.join(place, "registry", "my-app", "Notes.txt"), "mine");
        const fewer = await make({ ...pictured, screenshots: ["Game.png"] });
        assert.deepEqual([fewer.written, fewer.removed], [["registry/my-app/screenshot0.png"], ["registry/my-app/screenshot1.png"]]);

        //Under another slug the old folders go, but for the user's file
        const renamed = await make({ ...depot, slug: "other" });
        assert.equal(renamed.removed.length, 7);
        assert.deepEqual(files(), [".roux-files.json", "registry/my-app/Notes.txt", ...plain.map(name => name.replace("my-app", "other"))]);
        assert.ok(!existsSync(path.join(place, "sd", "apps", "my-app")));

        //A record that names other files removes none of them, and a damaged one nothing
        writeFileSync(path.join(root, "Keep.txt"), "mine");
        writeFileSync(path.join(place, ".roux-files.json"), JSON.stringify(["../../Keep.txt", "registry/../../../Keep.txt", "registry/my-app/Notes.txt", 7]));
        assert.deepEqual((await make({ ...depot, slug: "other" })).removed, []);
        writeFileSync(path.join(place, ".roux-files.json"), "{");
        assert.deepEqual((await make({ ...depot, slug: "other" })).removed, []);
        assert.ok(existsSync(path.join(root, "Keep.txt")) && existsSync(path.join(place, "registry", "my-app", "Notes.txt")));

        //With a mistake the last package stays
        const wrong = await make({ ...depot, slug: "other", category: "" });
        assert.match(wrong.problem, /have errors/);
        assert.ok(existsSync(path.join(place, "registry", "other", "manifest.json")));
        assert.match((await buildDepotPackage(root, build, { ...project(), platformSettings: {} }, "GameCube")).problem, /have errors/);

        rmSync(place, { recursive: true });
        writeFileSync(place, "");
        assert.match((await make()).problem, /^Can't write the package in /);
    }
    finally
    {
        rmSync(root, { recursive: true, force: true });
    }
});

test("warns of a build the store shouldn't get", async () =>
{
    const root = mkdtempSync(path.join(os.tmpdir(), "roux-depot-"));

    try
    {
        writeFileSync(path.join(root, "Banner.png"), testPng(96, 32, () => [255, 255, 255, 255]));
        writeFileSync(path.join(root, "My_App.dol"), testProgram());
        const notes = async (cache: string) =>
        {
            writeFileSync(path.join(root, "CMakeCache.txt"), cache);
            const made = await buildDepotPackage(root, root, project(), "GameCube");
            assert.equal(made.problem, "");
            return made.notes.map(note => note.severity + " " + note.field + " " + note.text.slice(0, 29));
        };

        assert.deepEqual(await notes("CMAKE_BUILD_TYPE:STRING=Release\n"), []);
        assert.deepEqual(await notes("CMAKE_BUILD_TYPE:STRING=Debug\r\n"), ["warning BuildType This is a Debug build. Give t"]);
        assert.deepEqual(await notes("CMAKE_BUILD_TYPE:STRING=\n"), ["warning BuildType This is a build without a typ"]);
    }
    finally
    {
        rmSync(root, { recursive: true, force: true });
    }
});
