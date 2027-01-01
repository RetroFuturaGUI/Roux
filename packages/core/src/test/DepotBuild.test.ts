import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { crc32, inflateRawSync } from "node:zlib";
import type { BannerSettings, DepotSettings, ProjectValues } from "@retrofuturagui/roux-protocol";
import { buildDepotPackage, makesDepotPackage } from "../depot/DepotBuild.js";
import { depotEntry } from "../depot/DepotChecks.js";
import { makeManifest } from "../depot/Manifest.js";
import { writeReleaseZip } from "../depot/ReleaseZip.js";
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
    const manifest = (change: Partial<DepotSettings> = {}, license = "MIT", releaseName = "My_App.dol") =>
    {
        const settings = { ...depot, ...change };
        const text = makeManifest(settings, depotEntry(settings, banner, { ...project(), license: license }), releaseName);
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

    //With files beside the app the release is a .zip of its folder
    const packed = manifest({}, "MIT", "My_App.zip");
    assert.deepEqual(packed.source, { type: "github_release", repository: "owner/my-app", asset_pattern: "My_App.zip" });
    assert.deepEqual(packed.treatments,
    [
        { treatment: "archive.extract", arguments: ["My_App.zip", "."] },
        { treatment: "contents.move", arguments: ["apps/my-app/", "apps/my-app/"] },
        { treatment: "registry.copy", arguments: ["opening.bnr", "apps/my-app/opening.bnr"] }
    ]);
});

//What a .zip holds, read through the list at its end as other programs do
function unzip(zip: Buffer): Map<string, Buffer>
{
    const files = new Map<string, Buffer>();
    const end = zip.length - 22;
    assert.equal(zip.readUInt32LE(end), 0x06054B50);
    let place = zip.readUInt32LE(end + 16);

    for (let count = zip.readUInt16LE(end + 10); 0 < count; --count)
    {
        assert.equal(zip.readUInt32LE(place), 0x02014B50);
        const nameSize = zip.readUInt16LE(place + 28);
        const packedSize = zip.readUInt32LE(place + 20);
        const header = zip.readUInt32LE(place + 42);
        assert.equal(zip.readUInt32LE(header), 0x04034B50);
        assert.ok(zip.subarray(header + 4, header + 30 + nameSize).equals(Buffer.concat([zip.subarray(place + 6, place + 32), zip.subarray(place + 46, place + 46 + nameSize)])), "both headers say the same");

        const contents = inflateRawSync(zip.subarray(header + 30 + nameSize, header + 30 + nameSize + packedSize));
        assert.deepEqual([contents.length, crc32(contents)], [zip.readUInt32LE(place + 24), zip.readUInt32LE(place + 16)]);
        files.set(zip.toString("latin1", place + 46, place + 46 + nameSize), contents);
        place += 46 + nameSize;
    }

    assert.equal(place, end);
    return files;
}

test("packs the files beside the app, and leaves nothing of them behind", async () =>
{
    const root = mkdtempSync(path.join(os.tmpdir(), "roux-depot-"));
    const build = path.join(root, "build");
    const place = path.join(build, "DolphinDepot");
    const make = (settings: DepotSettings | undefined = depot) => buildDepotPackage(root, build, project(settings), "GameCube");
    const files = () => readdirSync(place, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => path.relative(place, path.join(entry.parentPath, entry.name)).split(path.sep).join("/")).sort();
    const zip = () => unzip(readFileSync(path.join(place, "release", "My_App.zip")));
    const treatments = () => JSON.stringify((JSON.parse(readFileSync(path.join(place, "registry", "my-app", "manifest.json"), "utf8")) as { treatments: unknown }).treatments);
    const large = Buffer.from(Array.from({ length: 300000 }, (_, index) => index * index >> 3 & 0xFF));

    const beside = (names: Record<string, Buffer>) =>
    {
        for (const [name, contents] of Object.entries(names))
        {
            mkdirSync(path.dirname(path.join(build, name)), { recursive: true });
            writeFileSync(path.join(build, name), contents);
        }

        writeFileSync(path.join(build, "My_AppBesideFiles.txt"), Object.keys(names).join("\n") + "\n");
    };

    try
    {
        mkdirSync(build);
        writeFileSync(path.join(root, "Banner.png"), testPng(96, 32, () => [255, 255, 255, 255]));
        writeFileSync(path.join(build, "My_App.dol"), testProgram());

        const app = { "Assets/App.txt": Buffer.from("com.example.myapp\n1.0.0\n"), "Assets/Ships/Red Hull (1).png.gx": large, "Assets/Empty.txt": Buffer.alloc(0), "Resources/Icons/Check.gx": Buffer.from("icon") };
        beside(app);
        const first = await make();
        assert.equal(first.problem, "");
        assert.match(first.nextStep, /attach release\/My_App\.zip to a release/);

        const card = Object.keys(app).map(name => "sd/apps/my-app/" + name);
        const plain = ["registry/my-app/banner.png", "registry/my-app/manifest.json", "registry/my-app/opening.bnr", "sd/apps/my-app/default.dol", "sd/apps/my-app/opening.bnr"];
        assert.deepEqual(files(), [".roux-files.json", ...plain, ...card, "release/My_App.zip"].sort());
        assert.deepEqual([...first.written].sort(), files().slice(1));
        assert.ok(readFileSync(path.join(place, "sd/apps/my-app/Assets/Ships/Red Hull (1).png.gx")).equals(large));
        assert.deepEqual(zip(), new Map<string, Buffer>([["apps/my-app/default.dol", testProgram()], ...Object.entries(app).map(([name, contents]) => ["apps/my-app/" + name, contents] as const)]));
        assert.match(treatments(), /archive\.extract/);

        //Nothing changed, so the .zip isn't even packed again
        const before = new Date(2020, 0, 1);
        const archive = path.join(place, "release", "My_App.zip");
        const bytes = readFileSync(archive);
        utimesSync(archive, before, before);
        assert.deepEqual([(await make()).written, statSync(archive).mtimeMs], [[], before.getTime()]);

        //A damaged one is, into the same bytes
        writeFileSync(archive, bytes.subarray(0, -1));
        assert.deepEqual((await make()).written, ["release/My_App.zip"]);
        assert.ok(readFileSync(archive).equals(bytes));

        //One file changed, one got another case, one went along with its folder
        beside({ "Assets/App.txt": app["Assets/App.txt"], "Assets/empty.txt": Buffer.alloc(0), "Resources/Icons/Check.gx": Buffer.from("Icon") });
        const changed = await make();
        assert.deepEqual([...changed.removed].sort(), ["sd/apps/my-app/Assets/Empty.txt", "sd/apps/my-app/Assets/Ships/Red Hull (1).png.gx"]);
        assert.deepEqual([...changed.written].sort(), ["release/My_App.zip", "sd/apps/my-app/Assets/empty.txt", "sd/apps/my-app/Resources/Icons/Check.gx"]);
        assert.ok(files().includes("sd/apps/my-app/Assets/empty.txt") && !existsSync(path.join(place, "sd/apps/my-app/Assets/Ships")));
        assert.deepEqual([...zip().keys()], ["apps/my-app/default.dol", "apps/my-app/Assets/App.txt", "apps/my-app/Assets/empty.txt", "apps/my-app/Resources/Icons/Check.gx"]);

        //A damaged record reaches nothing outside of the package's own folders
        writeFileSync(path.join(root, "Keep.txt"), "mine");
        writeFileSync(path.join(place, "release", "Notes.txt"), "mine");
        const record = JSON.parse(readFileSync(path.join(place, ".roux-files.json"), "utf8")) as string[];
        const foreign = ["sd/apps/my-app/Assets/../../../../../../Keep.txt", "sd/apps/my-app/Assets/..\\..\\..\\..\\..\\..\\Keep.txt", "sd/apps/my-app/Assets//Keep.txt", "release/../../../Keep.txt", "release/Notes.txt", "sd/apps/my-app/Other/Keep.txt"];
        writeFileSync(path.join(place, ".roux-files.json"), JSON.stringify([...record, ...foreign]));
        assert.deepEqual((await make()).removed, []);
        assert.ok(existsSync(path.join(root, "Keep.txt")) && existsSync(path.join(place, "release", "Notes.txt")));

        //Everything goes into the program again
        rmSync(path.join(place, "release", "Notes.txt"));
        writeFileSync(path.join(build, "My_AppBesideFiles.txt"), "");
        const inProgram = await make();
        assert.match(inProgram.nextStep, /attach My_App\.dol to a release/);
        assert.deepEqual(files(), [".roux-files.json", ...plain]);
        assert.ok(!existsSync(path.join(place, "release")) && !existsSync(path.join(place, "sd/apps/my-app/Assets")));
        assert.doesNotMatch(treatments(), /archive\.extract/);

        //A file the build should have placed isn't there
        writeFileSync(path.join(build, "My_AppBesideFiles.txt"), "Assets/Lost.gx\n");
        assert.match((await make()).problem, /no Assets\/Lost\.gx in .*build the project again/);
        assert.deepEqual(files(), [".roux-files.json", ...plain], "the last package stays");
    }
    finally
    {
        rmSync(root, { recursive: true, force: true });
    }
});

test("refuses what a .zip can't hold, and leaves nothing half written", async () =>
{
    const root = mkdtempSync(path.join(os.tmpdir(), "roux-depot-"));
    const file = path.join(root, "release", "My_App.zip");

    try
    {
        const empty = Buffer.alloc(0);
        await assert.rejects(writeReleaseZip(file, Array.from({ length: 65536 }, (_, index) => ({ name: "apps/" + index, contents: empty }))), /65535 files at most/);
        await assert.rejects(writeReleaseZip(file, [{ name: "apps/a", contents: { file: path.join(root, "Lost"), size: 1 } }]), /ENOENT/);
        assert.deepEqual(readdirSync(root), []);
    }
    finally
    {
        rmSync(root, { recursive: true, force: true });
    }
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
