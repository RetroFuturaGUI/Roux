import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { BannerSettings, DiscSettings, ProjectValues } from "@retrofuturagui/roux-protocol";
import { buildDiscImage, buildFilesDisc, makesDiscImage } from "../disc/DiscBuild.js";
import { testApploader, testProgram } from "./TestDisc.js";
import { testPng } from "./TestPng.js";

const disc: DiscSettings = { system: "", game: "q9", region: "p", publisher: "my", consoleRegion: "", number: 0, version: 0, edge: "", layout: [] };
const project = (output: string, settings: DiscSettings | undefined = disc, banner?: BannerSettings) => ({ name: "MyApp", authors: [], platforms: ["GameCube", "Windows"], platformSettings: { GameCube: { output: output, disc: settings, banner: banner }, Windows: { output: output } } }) as unknown as ProjectValues;

test("makes a disc image only for a platform with discs that asks for one", () =>
{
    assert.equal(makesDiscImage(project("DiscImage"), "GameCube"), true);
    assert.equal(makesDiscImage(project("Homebrew"), "GameCube"), false);
    assert.equal(makesDiscImage(project("DiscImage"), "Windows"), false);
    assert.equal(makesDiscImage({ ...project("DiscImage"), platforms: ["Windows"] }, "GameCube"), false, "a platform the project left keeps its settings");
    assert.equal(makesDiscImage(undefined, "GameCube"), false);
});

test("puts a built program on its disc, and writes it again only when something changed", async () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-disc-"));
    const build = path.join(folder, "build");
    const file = path.join(build, "MyApp.iso");
    const make = (settings: DiscSettings | undefined = disc, banner?: BannerSettings) => buildDiscImage(folder, build, project("DiscImage", settings, banner), "GameCube");

    try
    {
        mkdirSync(build);
        assert.match((await make()).problem, /no MyApp\.dol in .*build the project first/);
        writeFileSync(path.join(build, "MyApp.dol"), testProgram());
        assert.match((await make()).problem, /no Apploader\.img in .*run Generate/);
        writeFileSync(path.join(build, "Apploader.img"), testApploader());

        const first = await make();
        assert.deepEqual([first.problem, first.isWritten, first.file], ["", true, file]);
        assert.equal(readFileSync(file).toString("latin1", 0, 6), "Gq9pmy");
        assert.ok(first.notes.some(note => "warning" === note.severity && "Image" === note.field), "no picture yet");

        const before = new Date(2020, 0, 1);
        utimesSync(file, before, before);
        assert.equal((await make()).isWritten, false);
        assert.equal(statSync(file).mtimeMs, before.getTime());

        //A picture, a setting and the program each make another image
        writeFileSync(path.join(folder, "Banner.png"), testPng(96, 32, () => [255, 255, 255, 255]));
        const banner = { image: "Banner.png", texts: [] };
        const pictured = await make(disc, banner);
        assert.deepEqual([pictured.problem, pictured.isWritten, pictured.notes], ["", true, []]);
        assert.equal((await make({ ...disc, version: 1 }, banner)).isWritten, true);
        writeFileSync(path.join(build, "MyApp.dol"), testProgram({ clearedSize: 0x2000 }));
        assert.equal((await make({ ...disc, version: 1 }, banner)).isWritten, true);

        //With a mistake the last image stays as it was
        const last = readFileSync(file);
        const wrong = await make({ ...disc, consoleRegion: "Japan" });
        assert.match(wrong.problem, /have errors/);
        assert.ok(wrong.notes.some(note => "error" === note.severity && "ConsoleRegion" === note.field));
        assert.match((await buildDiscImage(folder, build, { ...project("DiscImage"), platformSettings: {} }, "GameCube")).problem, /have errors/);
        assert.ok(last.equals(readFileSync(file)));

        rmSync(file);
        mkdirSync(file);
        assert.match((await make()).problem, /^Can't write .*open in Dolphin/);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("puts the files beside the program on its disc, and on one of their own for Dolphin", async () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-disc-"));
    const file = path.join(folder, "MyApp.iso");
    const filesDisc = path.join(folder, "dolphin-user", "Files.iso");
    const make = () => buildDiscImage(folder, folder, project("DiscImage"), "GameCube");
    const large = Buffer.alloc(3 * 1024 * 1024 + 5); //more than one piece

    try
    {
        writeFileSync(path.join(folder, "MyApp.dol"), testProgram());
        writeFileSync(path.join(folder, "Apploader.img"), testApploader());
        assert.deepEqual(await buildFilesDisc(folder, "MyApp", filesDisc), { problem: "" }, "the program carries everything");
        assert.ok(!existsSync(filesDisc));

        for (let index = 0; large.length > index; ++index)
            large[index] = index % 251;

        mkdirSync(path.join(folder, "Assets", "Ship"), { recursive: true });
        writeFileSync(path.join(folder, "Assets", "App.txt"), "com.example.myapp\n0.1.0\n");
        writeFileSync(path.join(folder, "MyAppBesideFiles.txt"), "Assets/App.txt\nAssets/Ship/Ship.obj.plgn\n");
        assert.match((await make()).problem, /There's no Assets\/Ship\/Ship\.obj\.plgn in .*build the project again/);
        assert.match((await buildFilesDisc(folder, "MyApp", filesDisc)).problem, /build the project again/);

        writeFileSync(path.join(folder, "Assets", "Ship", "Ship.obj.plgn"), large);
        writeFileSync(path.join(folder, "Assets", "Stray.txt"), "nobody listed this");
        assert.deepEqual([(await make()).isWritten, (await make()).isWritten], [true, false]);
        const image = readFileSync(file);
        assert.ok(image.includes(large) && image.includes("com.example.myapp\n0.1.0\n") && !image.includes("Stray"));

        large[large.length - 1] = 255;
        writeFileSync(path.join(folder, "Assets", "Ship", "Ship.obj.plgn"), large);
        assert.equal((await make()).isWritten, true, "only the last byte differs");
        assert.ok(readFileSync(file).includes(large));
        assert.ok(!existsSync(file + ".part"));

        assert.deepEqual(await buildFilesDisc(folder, "MyApp", filesDisc), { file: filesDisc, problem: "" });
        assert.ok(readFileSync(filesDisc).includes(large));
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});
