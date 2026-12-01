import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { CheckResult } from "@retrofuturagui/roux-protocol";
import type { MachineEnvironment } from "../setup/Environment.js";
import type { FixRunner } from "../setup/FixRunner.js";
import { MachineSettings } from "../setup/Machine.js";
import { checkPrebuiltPlatformBridge, libraryStates, parseStamp, sourceHash } from "../setup/PlatformBridgeLibrary.js";
import { SetupChecks } from "../setup/SetupChecks.js";

//A PlatformBridge with one shared header, Windows' and Linux' implementation, and prebuilt Windows libraries
function platformBridge(): { project: string; root: string; dispose: () => void }
{
    const project = mkdtempSync(path.join(os.tmpdir(), "roux-platformbridge-"));
    const root = path.join(project, "RetroFuturaGUI", "PlatformBridge");
    mkdirSync(path.join(root, "source", "Impl", "Windows"), { recursive: true });
    mkdirSync(path.join(root, "source", "Impl", "Linux"), { recursive: true });
    writeFileSync(path.join(root, "source", "Input.hpp"), "struct WheelDelta { float _X; };\r\n");
    writeFileSync(path.join(root, "source", "Impl", "Windows", "Input.cpp"), "//Windows\n");
    writeFileSync(path.join(root, "source", "Impl", "Linux", "Input.cpp"), "//Linux\n");

    for (const configuration of ["Debug", "Release"])
    {
        mkdirSync(path.join(root, "libs", "x64-windows", configuration), { recursive: true });
        writeFileSync(path.join(root, "libs", "x64-windows", configuration, "PlatformBridge.lib"), "");
    }

    return { project: project, root: root, dispose: () => rmSync(project, { recursive: true, force: true }) };
}

//A stamp as PlatformBridge/cmake/SourceStamp.cmake writes it
function stamp(root: string, configuration: string, sources: readonly string[]): void
{
    const lines = sources.map(source => sourceHash(path.join(root, source)) + "  " + source).join("\n") + "\n";
    writeFileSync(path.join(root, "libs", "x64-windows", configuration, "PlatformBridge.sources"), lines);
}

test("hashes a source as the stamp script does: Windows' line ends count as Unix'", () =>
{
    const { root, dispose } = platformBridge();

    try
    {
        const crlf = sourceHash(path.join(root, "source", "Input.hpp"));
        writeFileSync(path.join(root, "source", "Input.hpp"), "struct WheelDelta { float _X; };\n");
        assert.equal(sourceHash(path.join(root, "source", "Input.hpp")), crlf);
        assert.equal(parseStamp(crlf + "  source/Input.hpp\r\nnot a line\n").get("source/Input.hpp"), crlf);
    }
    finally
    {
        dispose();
    }
});

test("tells which sources changed since a prebuilt library was built, from its stamp", () =>
{
    const { project, root, dispose } = platformBridge();

    try
    {
        const sources = ["source/Impl/Windows/Input.cpp", "source/Input.hpp"];
        stamp(root, "Debug", sources);
        stamp(root, "Release", sources);
        assert.equal(checkPrebuiltPlatformBridge(project, "Windows").result.status, "ok");

        //A header grows a field, as WheelDelta did: both libraries are behind it now. Linux' implementation doesn't count
        writeFileSync(path.join(root, "source", "Input.hpp"), "struct WheelDelta { float _X; float _DragX; };\n");
        writeFileSync(path.join(root, "source", "Impl", "Linux", "Input.cpp"), "//Linux, changed\n");
        const states = libraryStates(root, "Windows");
        assert.deepEqual(states.map(state => state.changed), [["source/Input.hpp"], ["source/Input.hpp"]]);

        const check = checkPrebuiltPlatformBridge(project, "Windows");
        assert.equal(check.result.status, "error");
        assert.match(check.result.detail, /Debug: 1 source changed since it was built \(Input\.hpp\)/);
        assert.match(check.result.detail, /A Windows build refreshes them/);
    }
    finally
    {
        dispose();
    }
});

test("compares a library built before the stamps by date, and names a missing one", () =>
{
    const { project, root, dispose } = platformBridge();

    try
    {
        const library = path.join(root, "libs", "x64-windows", "Debug", "PlatformBridge.lib");
        const longAgo = new Date(Date.now() - 86400000);
        utimesSync(library, longAgo, longAgo);
        rmSync(path.join(root, "libs", "x64-windows", "Release"), { recursive: true });

        const detail = checkPrebuiltPlatformBridge(project, "Windows").result.detail;
        assert.match(detail, /Debug: 2 sources changed since it was built .*by date: built before the stamps/);
        assert.match(detail, /Release missing/);
    }
    finally
    {
        dispose();
    }
});

test("lays Setup out in sections: this computer's tools, then each platform's own rows", async () =>
{
    const { project, dispose } = platformBridge();
    const linux: MachineEnvironment = { platform: "linux", variables: { PATH: "" }, homeDirectory: project };
    const nothing: FixRunner = { terminal: async () => ({ isDone: false, output: "" }), capture: async () => ({ isDone: false, output: "" }), setEnvironment: async () => ({ isDone: false, output: "" }) };
    const started: string[] = [];

    try
    {
        mkdirSync(path.join(project, "RetroFuturaGUI", "tools", "Android"), { recursive: true });
        writeFileSync(path.join(project, "RetroFuturaGUI", "tools", "Android", "Versions.txt"), "RUST_TARGETS=aarch64-linux-android\n");
        const checks = new SetupChecks(linux, new MachineSettings(path.join(project, "Machine.bechaml")), nothing, (event, params) => { if ("setup.checkStarted" === event) started.push(params.component); });
        const results = await checks.run(
        {
            projectFolder: project,
            requiredCMakeVersion: "3.16",
            hasTrackerModules: false,
            platforms:
            [
                { name: "Windows", settings: { language: "Rust", standard: "2024", compiler: "MSVC", compilerFlags: [] } },
                { name: "Linux", settings: { language: "C++", standard: "23", compiler: "GCC", compilerFlags: [] } },
                { name: "Android", settings: { language: "Rust", standard: "2024", compiler: "Clang", compilerFlags: [] } }
            ]
        });

        const rows = (section: string) => results.filter((result: CheckResult) => section === (result.section ?? "")).map(result => result.name ?? result.component);
        assert.deepEqual(rows(""), ["Git", "Submodules", "CMake", "Ninja", "VCPKG_ROOT", "vcpkg tool", "Node", "Clang"]);
        assert.deepEqual(rows("Windows"), ["Compiler", "Ports", "PlatformBridge", "Language"]);
        assert.deepEqual(rows("Linux"), ["Compiler", "Ports · x64-linux", "FFmpeg licensing", "PlatformBridge", "Language"]);
        assert.deepEqual(rows("Android"), ["SDK", "Ports · x64-android", "Ports · arm64-android", "FFmpeg licensing", "PlatformBridge", "Language"]);
        assert.deepEqual(started, results.map(result => result.component), "every row is announced before its result");

        //Windows from Linux! PlatformBridge's prebuilt libraries are checked, the language on its own (Rust's Windows target)
        const windows = (name: string) => results.find(result => "Windows" === result.section && name === result.name);
        assert.equal(windows("Compiler")?.status, "skipped");
        assert.match(windows("PlatformBridge")?.detail ?? "", /prebuilt libraries/);
        assert.equal(windows("Language")?.component, "Windows/Language");
        assert.equal(results.find(result => "Android/Language" === result.component)?.status, "error", "no rustup on an empty PATH");
        assert.equal(results.filter(result => "Compiler" === result.component).length, 1, "only this computer's compiler keeps the id the build looks for");
    }
    finally
    {
        dispose();
    }
});