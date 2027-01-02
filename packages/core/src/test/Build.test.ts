import assert from "node:assert/strict";
import { appendFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { BuildState, BuildStep, Events, LogLine, ProjectValues } from "@retrofuturagui/roux-protocol";
import { BuildSession } from "../build/BuildSession.js";
import { findExecutable, writeCodeModelQuery } from "../build/CMakeFileApi.js";
import { DolphinLog, dolphinArguments, dolphinLogFile } from "../build/LibogcBuild.js";
import { problemSummary, readLogLine } from "../build/LogLines.js";
import { readBuildTarget, writeBuildTarget } from "../build/ProjectUserFile.js";
import { testApploader, testProgram } from "./TestDisc.js";
import { isSameCompiler, withoutDeveloperEnvironment } from "../build/Toolset.js";
import { newProjectText } from "../project/ProjectFile.js";
import type { MachineEnvironment } from "../setup/Environment.js";
import type { SetupChecks } from "../setup/SetupChecks.js";

const windows: MachineEnvironment = { platform: "win32", variables: {}, homeDirectory: "C:\\Users\\Someone" };

test("reads errors and warnings with the file they name", () =>
{
    const folder = path.resolve("project");

    assert.deepEqual(readLogLine("C:\\src\\Main.cpp(12,5): error C2039: 'SetColour': is not a member", folder),
        { text: "C:\\src\\Main.cpp(12,5): error C2039: 'SetColour': is not a member", severity: "error", location: { file: path.resolve("C:\\src\\Main.cpp"), line: 12, column: 5 } });
    assert.equal(readLogLine("source\\Main.cpp(42): warning C4100: 'deltaTime': unreferenced parameter", folder).location?.file, path.join(folder, "source", "Main.cpp"));
    assert.equal(readLogLine("src/main.cpp:7:13: fatal error: glm/glm.hpp: No such file or directory", folder).severity, "error");
    assert.deepEqual(readLogLine("CMake Error at CMakeLists.txt:19 (message):", folder).location, { file: path.join(folder, "CMakeLists.txt"), line: 19, column: 1 });
    assert.equal(readLogLine("CMake Warning (dev) at RetroFuturaGUI/CMakeLists.txt:5 (find_package):", folder).severity, "warning");
    assert.equal(readLogLine("ninja: build stopped: subcommand failed.", folder).severity, "error");
    assert.equal(readLogLine("LINK : fatal error LNK1168: cannot open MyApp.exe for writing", folder).severity, "error");
    assert.equal(readLogLine("[12/185] Building CXX object source\\code\\MainScene.cpp.obj", folder).severity, "");
    assert.equal(readLogLine("See https://example.com/a(1): error-free", folder).severity, "");
    assert.equal(problemSummary(1, 2), "1 error, 2 warnings");
    assert.equal(problemSummary(0, 0), "");
});

test("keeps the build target in Project.user.bechaml", async () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-user-"));

    try
    {
        assert.deepEqual(await readBuildTarget(folder), { platform: "", buildType: "", device: "", runAsAdmin: false });
        assert.equal(await writeBuildTarget(folder, "Windows", "Release"), "");
        assert.deepEqual(await readBuildTarget(folder), { platform: "Windows", buildType: "Release", device: "", runAsAdmin: false });
        assert.equal(readFileSync(path.join(folder, "Project.user.bechaml"), "utf8"), "<ProjectUser>\n    <BuildType>\"Release\"</BuildType>\n    <ActivePlatform>\"Windows\"</ActivePlatform>\n</ProjectUser>\n");

        //An Android build's device is kept too, and stays when only the build type changes
        assert.equal(await writeBuildTarget(folder, "Android", "Debug", "avd:test"), "");
        assert.deepEqual(await readBuildTarget(folder), { platform: "Android", buildType: "Debug", device: "avd:test", runAsAdmin: false });
        assert.equal(await writeBuildTarget(folder, "Android", "Release"), "");
        assert.equal((await readBuildTarget(folder)).device, "avd:test");

        //The run-as-administrator choice is kept, and written as a bechaml boolean
        assert.equal(await writeBuildTarget(folder, "Windows", "Debug", undefined, true), "");
        assert.equal((await readBuildTarget(folder)).runAsAdmin, true);
        assert.match(readFileSync(path.join(folder, "Project.user.bechaml"), "utf8"), /<RunAsAdministrator>True<\/RunAsAdministrator>/);
        assert.equal(await writeBuildTarget(folder, "Windows", "Debug", undefined, false), "");
        assert.equal((await readBuildTarget(folder)).runAsAdmin, false);

        writeFileSync(path.join(folder, "Project.user.bechaml"), "<ProjectUser>\n    <BuildType>Release</BuildType>\n</ProjectUser>\n");
        assert.match(await writeBuildTarget(folder, "Windows", "Debug"), /has errors, so it isn't written over/);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("tells whether a build folder was configured with the chosen compiler", () =>
{
    const studio = "C:\\Program Files\\Microsoft Visual Studio\\2022\\Community";
    assert.ok(isSameCompiler("C:/Program Files/Microsoft Visual Studio/2022/Community/VC/Tools/MSVC/14.43.34808/bin/Hostx64/x64/cl.exe", studio, windows));
    assert.ok(!isSameCompiler("C:/Program Files/Microsoft Visual Studio/18/Insiders/VC/Tools/MSVC/14.50.35717/bin/Hostx64/x64/cl.exe", studio, windows));
    assert.ok(!isSameCompiler("C:/Program Files/Microsoft Visual Studio/2022/CommunityPreview/VC/cl.exe", studio, windows));
});

test("takes a compiler under another name for the same one", { skip: "win32" === process.platform }, () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-compiler-"));
    const linux: MachineEnvironment = { platform: "linux", variables: {}, homeDirectory: folder };

    try
    {
        const gcc = path.join(folder, "g++");
        const clang = path.join(folder, "clang++");
        writeFileSync(gcc, "gcc");
        writeFileSync(clang, "clang");
        linkSync(gcc, path.join(folder, "c++")); //CMake's default, a hard link to g++ on Arch
        symlinkSync(clang, path.join(folder, "clang++-22"));

        assert.ok(isSameCompiler(path.join(folder, "c++"), gcc, linux));
        assert.ok(isSameCompiler(path.join(folder, "clang++-22"), clang, linux));
        assert.ok(!isSameCompiler(path.join(folder, "c++"), clang, linux));
        assert.ok(!isSameCompiler(path.join(folder, "missing"), gcc, linux));
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("finds the program to run in CMake's file API reply", async () =>
{
    const build = mkdtempSync(path.join(os.tmpdir(), "roux-fileapi-"));

    try
    {
        await writeCodeModelQuery(build);
        assert.equal(readFileSync(path.join(build, ".cmake", "api", "v1", "query", "client-roux", "codemodel-v2"), "utf8"), "");
        assert.equal(await findExecutable(build), undefined);

        const reply = path.join(build, ".cmake", "api", "v1", "reply");
        mkdirSync(reply, { recursive: true });
        const write = (name: string, value: unknown) => writeFileSync(path.join(reply, name), JSON.stringify(value));
        write("index-2026-11-15T10-00-00-0000.json", { reply: { "client-roux": { "codemodel-v2": { jsonFile: "codemodel-v2-1.json" } } } });
        write("codemodel-v2-1.json", { configurations: [{ projects: [{ name: "MyApp" }], targets: [{ name: "Helper", jsonFile: "target-helper.json" }, { name: "RetroFuturaGUI", jsonFile: "target-library.json" }, { name: "MyApp", jsonFile: "target-app.json" }] }] });
        write("target-helper.json", { type: "EXECUTABLE", artifacts: [{ path: "RetroFuturaGUI/Helper.exe" }], paths: { source: "RetroFuturaGUI" } });
        write("target-library.json", { type: "STATIC_LIBRARY", artifacts: [{ path: "RetroFuturaGUI/RetroFuturaGUI.lib" }], paths: { source: "RetroFuturaGUI" } });
        write("target-app.json", { type: "EXECUTABLE", artifacts: [{ path: "MyApp.exe" }, { path: "MyApp.pdb" }], paths: { source: "." } });

        assert.deepEqual(await findExecutable(build), { name: "MyApp", file: path.join(build, "MyApp.exe") });

        //A binding's host is asked for by its target's name. One that wasn't built falls back to the project's program
        assert.deepEqual(await findExecutable(build, "Helper"), { name: "Helper", file: path.join(build, "RetroFuturaGUI", "Helper.exe") });
        assert.deepEqual(await findExecutable(build, "MyAppGooseHost"), { name: "MyApp", file: path.join(build, "MyApp.exe") });
    }
    finally
    {
        rmSync(build, { recursive: true, force: true });
    }
});

//A build session whose CMake is Node itself. Node rejects CMake's arguments, so Configure fails at once, without a compiler
function failingSession(folder: string, values: ProjectValues | undefined, events: { method: string; params: unknown }[]): BuildSession
{
    const setup = { chosenTools: async () => ({ paths: { CMake: process.execPath, Ninja: "ninja", Compiler: "cc", VCPKG_ROOT: folder }, problems: [] }) } as unknown as SetupChecks;
    const linux: MachineEnvironment = { platform: "linux", variables: process.env, homeDirectory: folder };
    const emit = <E extends keyof Events>(event: E, params: Events[E]) => { events.push({ method: event, params: params }); };
    return new BuildSession(linux, setup, async () => ({ folder: folder, values: values, setup: { requiredCMakeVersion: "3.16", hasTrackerModules: true, platforms: [{ name: "Linux" }] } }), emit);
}

async function waitUntilDone(events: { method: string; params: unknown }[]): Promise<BuildState>
{
    for (let tries = 0; 200 > tries; ++tries)
    {
        const last = events.filter(event => "build.changed" === event.method).pop()?.params as BuildState | undefined;

        if (last && !last.isRunning)
            return last;

        await new Promise(resolve => setTimeout(resolve, 50));
    }

    throw new Error("The steps never ended.");
}

test("runs the steps in order and stops at the first that fails", { timeout: 30000 }, async () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-build-"));
    const events: { method: string; params: unknown }[] = [];

    try
    {
        const session = failingSession(folder, undefined, events);
        const loaded = await session.load();
        assert.equal(loaded.state.target.platform, "Linux");
        assert.equal(loaded.state.target.buildFolder, "build/Linux-Debug");

        assert.deepEqual(await session.start(["generate", "configure", "build", "run"]), { isStarted: true, message: "" });
        assert.deepEqual(await session.start(["build"]), { isStarted: false, message: "A step is running already." });

        const done = await waitUntilDone(events);
        assert.deepEqual(done.steps.map(step => step.step + " " + step.state), ["generate skipped", "configure failed", "build idle", "run idle"]);
        assert.match(done.steps[1]?.summary ?? "", /^exited with code \d+/);

        const lines = events.filter(event => "build.log" === event.method).flatMap(event => (event.params as { lines: LogLine[] }).lines);
        assert.ok(lines.some(line => "command" === line.severity && line.text.includes("-DVCPKG_TARGET_TRIPLET=")), "the command is printed");
        assert.ok((await session.load()).logs.configure?.length, "the log is kept for a page that loads later");
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("refuses targets this computer can't build, and cleans only inside build/", async () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-target-"));
    const events: { method: string; params: unknown }[] = [];
    const values = { platforms: ["Linux", "Wii"], platformSettings: {}, features: [], allowNonRoyaltyFreeCodecs: false } as unknown as ProjectValues;

    try
    {
        const session = failingSession(folder, values, events);
        const wii = await session.setTarget("Wii", "Release");
        assert.equal(wii.target.buildFolder, "build/Wii-Release");
        assert.match(wii.target.unavailable, /^Wii builds only on Wii/);
        assert.deepEqual(await session.start(["configure"]), { isStarted: false, message: wii.target.unavailable });
        await assert.rejects(session.setTarget("Amiga", "Debug"));

        mkdirSync(path.join(folder, "build", "Wii-Release"), { recursive: true });
        writeFileSync(path.join(folder, "build", "Wii-Release", "CMakeCache.txt"), "");
        writeFileSync(path.join(folder, "keep.txt"), "");

        assert.equal((await session.clean()).message, "Removed build/Wii-Release.");
        assert.equal((await session.clean()).message, "build/Wii-Release didn't exist.");
        assert.ok(readFileSync(path.join(folder, "keep.txt"), "utf8") === "");
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("builds for the GameCube with devkitPro's toolchain file, and runs the program in Dolphin with a folder of its own", { timeout: 30000 }, async () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-gamecube-"));
    const events: { method: string; params: unknown }[] = [];
    const values = { name: "App", authors: [], platforms: ["GameCube"], platformSettings: { GameCube: { language: "C++", standard: "23", compiler: "devkitPPC", compilerFlags: [] } }, features: [], allowNonRoyaltyFreeCodecs: false } as unknown as ProjectValues;
    const tools: Record<string, string> = { CMake: process.execPath, Ninja: "ninja", devkitPro: "/opt/devkitpro", "GameCube/Toolchain": "GameCube.cmake" };

    //Only what's installed has a path as SetupChecks answers
    const setup =
    {
        chosenTools: async (_context: unknown, wanted: readonly string[]) => ({
            paths: Object.fromEntries(wanted.filter(name => tools[name]).map(name => [name, tools[name]])),
            problems: wanted.filter(name => !tools[name]).map(name => name + ": too old (see Setup)")
        })
    } as unknown as SetupChecks;
    const linux: MachineEnvironment = { platform: "linux", variables: process.env, homeDirectory: folder };
    const emit = <E extends keyof Events>(event: E, params: Events[E]) => { events.push({ method: event, params: params }); };
    const session = new BuildSession(linux, setup, async () => ({ folder: folder, values: values, setup: { requiredCMakeVersion: "3.16", hasTrackerModules: false, platforms: [{ name: "GameCube" }] } }), emit);
    const run = async (step: BuildStep, isDebugging = false) =>
    {
        events.length = 0;
        assert.deepEqual(await session.start([step], isDebugging), { isStarted: true, message: "" });
        const status = (await waitUntilDone(events)).steps.find(entry => step === entry.step);
        return { summary: status?.summary ?? "", lines: events.filter(event => "build.log" === event.method).flatMap(event => (event.params as { lines: LogLine[] }).lines) };
    };

    try
    {
        assert.equal((await session.load()).state.target.unavailable, "", "any computer with devkitPro builds for it");

        const buildFolder = path.join(folder, "build", "GameCube-Debug");
        const configured = await run("configure");
        const command = configured.lines.find(line => "command" === line.severity)?.text ?? "";
        assert.ok(command.includes("RouxToolchain.cmake") && command.includes("-DTARGETPLATFORM=ppc-GameCube"), command);
        assert.ok(!/vcpkg/i.test(command), "vcpkg has no packages for it");
        assert.ok(configured.lines.some(line => "warning" === line.severity && line.text.startsWith("GameCube/libogc: too old")), "an outdated libogc only warns");
        assert.ok(readFileSync(path.join(buildFolder, "RouxToolchain.cmake"), "utf8").includes("set(CMAKE_HOST_WIN32 FALSE)\ninclude(\"/opt/devkitpro/cmake/GameCube.cmake\")\n"));

        assert.equal((await run("run")).summary, "nothing built");

        const reply = path.join(buildFolder, ".cmake", "api", "v1", "reply");
        mkdirSync(reply, { recursive: true });
        writeFileSync(path.join(reply, "index-1.json"), JSON.stringify({ reply: { "client-roux": { "codemodel-v2": { jsonFile: "model.json" } } } }));
        writeFileSync(path.join(reply, "model.json"), JSON.stringify({ configurations: [{ projects: [{ name: "App" }], targets: [{ name: "App", jsonFile: "app.json" }] }] }));
        writeFileSync(path.join(reply, "app.json"), JSON.stringify({ type: "EXECUTABLE", artifacts: [{ path: "App.elf" }], paths: { source: "." } }));
        writeFileSync(path.join(buildFolder, "App.elf"), "");
        assert.equal((await run("run")).summary, "no Dolphin");

        //Node stands in for Dolphin. It refuses the arguments, which is enough to see them.
        tools["Dolphin"] = process.execPath;
        assert.deepEqual((await session.state()).target.canDebug, true);
        const user = path.join(buildFolder, "dolphin-user");
        const started = await run("run");
        assert.match(started.summary, /^Dolphin exited with code \d+/);
        assert.ok(started.lines.find(line => "command" === line.severity)?.text.endsWith(" -e " + path.join(buildFolder, "App.elf")), JSON.stringify(started.lines));

        const settings = path.join(user, "Config", "Dolphin.ini");
        assert.ok(readFileSync(settings, "utf8").includes("PermissionAsked = True"));
        writeFileSync(settings, "[Core]\n");
        await run("run");
        assert.equal(readFileSync(settings, "utf8"), "[Core]\n", "what the user set in Dolphin stays");

        //A disc image is made by Build, and by Run when it's out of date. The shell stands in for CMake: it takes any arguments and ends
        const image = path.join(buildFolder, "App.iso");
        const gameCube = values.platformSettings.GameCube;
        assert.ok(gameCube);
        gameCube.output = "DiscImage";
        gameCube.disc = { system: "", game: "q9", region: "p", publisher: "my", consoleRegion: "", number: 0, version: 0, edge: "", layout: [] };
        tools.CMake = process.env.ComSpec ?? "true";
        writeFileSync(path.join(buildFolder, "CMakeCache.txt"), "");
        writeFileSync(path.join(buildFolder, "App.dol"), testProgram());

        const withoutApploader = await run("build");
        assert.equal(withoutApploader.summary, "no disc image", JSON.stringify(withoutApploader.lines));
        assert.ok(withoutApploader.lines.some(line => "error" === line.severity && line.text.includes("Apploader.img")));
        assert.equal((await run("run")).summary, "no disc image", "Run doesn't start the .elf instead");

        writeFileSync(path.join(buildFolder, "Apploader.img"), testApploader());
        const built = await run("build");
        assert.equal(built.summary, "built");
        assert.ok(built.lines.some(line => "note" === line.severity && line.text === "Wrote " + image + "."));
        assert.equal(readFileSync(image).toString("latin1", 0, 6), "Gq9pmy");

        gameCube.disc.version = 3;
        const fromDisc = await run("run");
        assert.ok(fromDisc.lines.find(line => "command" === line.severity)?.text.endsWith(" -e " + image), JSON.stringify(fromDisc.lines));
        assert.equal(readFileSync(image)[7], 3, "what changed since the build is on the disc");

        tools["GameCube/Debugger"] = "powerpc-eabi-gdb";
        const debugged = await run("run", true);
        assert.ok(debugged.lines.find(line => "command" === line.severity)?.text.endsWith(" -e " + path.join(buildFolder, "App.elf")), "the debugger needs the .elf's symbols");

        gameCube.disc.consoleRegion = "Japan";
        const wrong = await run("run");
        assert.equal(wrong.summary, "no disc image");
        assert.ok(wrong.lines.some(line => "error" === line.severity && line.text.startsWith("The region p (")), JSON.stringify(wrong.lines));

        //A store's package is made by Build. Run takes the .elf as the package is the same program
        gameCube.output = "DolphinDepot";
        gameCube.depot = { slug: "", category: "", summary: "An app", description: "", host: "GitHub", repository: "owner/app", permission: "", consoles: [], peripherals: [], screenshots: [], hero: "" };
        Object.assign(values, { authors: ["Your Name"], license: "MIT" });
        const withoutCategory = await run("build");
        assert.equal(withoutCategory.summary, "no package", JSON.stringify(withoutCategory.lines));
        assert.ok(withoutCategory.lines.some(line => "error" === line.severity && line.text.includes("needs a category")));

        gameCube.depot.category = "demos";
        writeFileSync(path.join(buildFolder, "CMakeCache.txt"), "CMAKE_BUILD_TYPE:STRING=Debug\n");
        const packed = await run("build");
        assert.equal(packed.summary, "built, 1 warning", JSON.stringify(packed.lines));
        assert.ok(packed.lines.some(line => "note" === line.severity && line.text === "Wrote " + path.join(buildFolder, "DolphinDepot", "registry", "app", "manifest.json") + "."));
        assert.ok(packed.lines.some(line => line.text.startsWith("Roux uploads nothing.")));
        assert.ok(!(await run("build")).lines.some(line => line.text.startsWith("Roux uploads nothing.")), "said again only when something changed");
        assert.ok((await run("run")).lines.find(line => "command" === line.severity)?.text.endsWith(" -e " + path.join(buildFolder, "App.elf")));

        gameCube.output = "Homebrew";
        const homebrew = (await run("run")).lines.find(line => "command" === line.severity)?.text ?? "";
        assert.ok(homebrew.endsWith(" -e " + path.join(buildFolder, "App.elf")) && !homebrew.includes("DefaultISO"));

        //Dolphin gets the files beside the program on a disc
        mkdirSync(path.join(buildFolder, "Assets"));
        writeFileSync(path.join(buildFolder, "AppBesideFiles.txt"), "Assets/App.txt\n");
        const incomplete = await run("run");
        assert.equal(incomplete.summary, "no files", JSON.stringify(incomplete.lines));
        writeFileSync(path.join(buildFolder, "Assets", "App.txt"), "com.example.app\n0.1.0\n");
        assert.ok((await run("run")).lines.find(line => "command" === line.severity)?.text.includes("Dolphin.Core.DefaultISO=" + path.join(user, "Files.iso")));
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("shows what a program prints in Dolphin, and tells once that Dolphin waits for the debugger", async () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-dolphin-"));

    try
    {
        const file = dolphinLogFile(folder);
        const lines: string[] = [];
        let waitingCount = 0;
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, "47:38:117 Core\\HW\\EXI\\EXI_DeviceIPL.cpp:307 N[OSREPORT]: the last run's\r\n");

        const running = await dolphinArguments(folder, "App.elf");
        assert.ok(!running.some(argument => argument.includes("GDBPort")));

        const log = new DolphinLog(file, text => lines.push(text), () => { ++waitingCount; });
        log.start();
        log.stop();
        assert.deepEqual(lines, [], "the last run's log is gone, and none there yet is no error");

        const debugging = await dolphinArguments(folder, "App.elf", 2159);
        assert.ok(debugging.includes("Dolphin.General.GDBPort=2159") && debugging.includes("Dolphin.Interface.DebugModeEnabled=True"), "breakpoints need the debug mode");

        writeFileSync(file, "49:02:999 Core\\PowerPC\\GDBStub.cpp:1101 I[GDB_STUB]: Waiting for gdb to connect...\r\n49:06:796 Core\\HW\\EXI\\EXI_DeviceIPL.cpp:307 N[OSREPORT]: Hello\r\r\n49:06:797 Core\\HW\\EXI\\EXI_DeviceIPL.cpp:307 N[OSREPORT]: Half a");
        log.start();
        log.stop();
        assert.deepEqual(lines, ["Hello"], "a line still being written waits");

        appendFileSync(file, " line\r\n49:06:801 Core\\PowerPC\\GDBStub.cpp:169 I[GDB_STUB]: gdb: removed a breakpoint\r\n");
        log.stop();
        assert.deepEqual(lines, ["Hello", "Half a line"]);
        assert.equal(waitingCount, 1);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("generates first, and stops there when Project.bechaml's CMakeLists.txt has no regions", { timeout: 30000 }, async () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-generate-step-"));
    const events: { method: string; params: unknown }[] = [];

    try
    {
        writeFileSync(path.join(folder, "Project.bechaml"), newProjectText("App", "Linux"));
        writeFileSync(path.join(folder, "CMakeLists.txt"), "project(App)\n");

        const session = failingSession(folder, undefined, events);
        await session.start(["generate", "configure"]);
        const failed = await waitUntilDone(events);
        assert.deepEqual(failed.steps.map(step => step.step + " " + step.state), ["generate failed", "configure idle", "build idle", "run idle"]);
        assert.equal(failed.steps[0]?.summary, "1 error");

        const error = (await session.load()).logs.generate?.find(line => "error" === line.severity);
        assert.deepEqual(error?.location, { file: path.join(folder, "CMakeLists.txt"), line: 1, column: 1 });

        rmSync(path.join(folder, "CMakeLists.txt"));
        events.length = 0;
        await session.start(["generate"]);
        const done = await waitUntilDone(events);
        assert.deepEqual([done.steps[0]?.state, done.steps[0]?.summary], ["ok", "wrote 2 files"]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("runs Generate in a build only when what it reads changed, and always when it's asked for alone", { timeout: 30000 }, async () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-generate-skip-"));
    const events: { method: string; params: unknown }[] = [];
    const run = async (steps: BuildStep[]) =>
    {
        events.length = 0;
        await session.start(steps);
        return (await waitUntilDone(events)).steps.map(step => step.step + " " + step.state + (step.summary ? " (" + step.summary + ")" : ""));
    };

    const session = failingSession(folder, undefined, events);

    try
    {
        writeFileSync(path.join(folder, "Project.bechaml"), newProjectText("App", "Linux"));

        assert.deepEqual((await run(["build"]))[0], "generate ok (wrote 2 files)", "Build generates first, since nothing was generated yet");
        assert.equal((await run(["build"]))[2], "build failed (not configured)");
        assert.ok(!events.some(event => "build.log" === event.method && "generate" === (event.params as { step: string }).step), "nothing changed, so Generate didn't run");
        assert.deepEqual((await run(["generate", "build"]))[0], "generate skipped (nothing changed)");
        assert.deepEqual((await run(["generate"]))[0], "generate ok (up to date)", "the Generate button always runs");
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("leaves out a developer environment Roux was started in, so the chosen Visual Studio's vcvars64.bat isn't overruled", () =>
{
    const studio2022 = String.raw`C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Tools\MSVC\14.43.34808\bin\Hostx64\x64`;
    const started =
    {
        Path: studio2022 + String.raw`;C:\Program Files (x86)\Windows Kits\10\bin\x64;C:\nodejs`,
        VCToolsInstallDir: String.raw`C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Tools\MSVC\14.43.34808\ `.trim(),
        VSCMD_VER: "17.13.0",
        INCLUDE: String.raw`C:\somewhere\include`,
        WindowsSdkDir: String.raw`C:\Program Files (x86)\Windows Kits\10\ `.trim(),
        VCPKG_ROOT: String.raw`C:\vcpkg`
    };

    assert.deepEqual(withoutDeveloperEnvironment(started), { Path: String.raw`C:\nodejs`, VCPKG_ROOT: String.raw`C:\vcpkg` }, "its folders leave the PATH");
    assert.deepEqual(withoutDeveloperEnvironment({ ...started, __VSCMD_PREINIT_PATH: String.raw`C:\before;C:\nodejs` }), { Path: String.raw`C:\before;C:\nodejs`, VCPKG_ROOT: String.raw`C:\vcpkg` }, "the PATH from before it, when it kept one");
});