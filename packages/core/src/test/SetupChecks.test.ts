import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { CheckResult, JsonRpcFailure, JsonRpcSuccess } from "@retrofuturagui/roux-protocol";
import { Core } from "../Core.js";
import { hostPlatform } from "../project/Catalog.js";
import { parseCompilerVersion } from "../setup/Compiler.js";
import { checkLibogc, checkLibogcToolchain, devkitPpcCheck, findDevkitPro, libogcConsoles, mapMsysPath, nativeDevkitProPath, pacmanPackageVersion, devkitPpcVersion, parseGdbVersion, parseLibogcVersion } from "../setup/DevkitPro.js";
import { parseFileVersion } from "../setup/Dolphin.js";
import type { MachineEnvironment } from "../setup/Environment.js";
import { commandLine, FixList } from "../setup/Fixes.js";
import type { FixRunner } from "../setup/FixRunner.js";
import { parseGitVersion, parseSubmoduleStatus, submoduleCheck } from "../setup/Git.js";
import { MachineSettings, machineFilePath } from "../setup/Machine.js";
import { parseNinjaVersion } from "../setup/Ninja.js";
import { SetupChecks } from "../setup/SetupChecks.js";
import { gooseCheck, parseDotnetSdks, parseGooseVersion, parsePyLauncher, pythonCheck } from "../setup/Toolchains.js";
import { checkFfmpegLicensing, checkPorts, hostTriplet, parseVcpkgStatus, requiredPorts, vcpkgToolCheck } from "../setup/Vcpkg.js";

const windows: MachineEnvironment = { platform: "win32", variables: {}, homeDirectory: "C:\\Users\\Someone" };

test("reads the versions the tools print", () =>
{
    assert.equal(parseGitVersion("git version 2.47.1.windows.1\n"), "2.47.1");
    assert.equal(parseNinjaVersion("1.12.1\n"), "1.12.1");
    assert.equal(parseCompilerVersion("g++ (Ubuntu 14.2.0-4ubuntu2) 14.2.0\nCopyright"), "14.2.0");
    assert.equal(parseCompilerVersion("Ubuntu clang version 18.1.3 (1ubuntu1)\nTarget: x86_64"), "18.1.3");
    assert.deepEqual(parseDotnetSdks("8.0.404 [C:\\Program Files\\dotnet\\sdk]\r\n9.0.100 [C:\\Program Files\\dotnet\\sdk]\r\n").map(sdk => sdk.version), ["8.0.404", "9.0.100"]);
    assert.deepEqual(parsePyLauncher(" -V:3.14 *        C:\\Python314\\python.exe\r\n -V:3.12          C:\\Python312\\python.exe\r\n").map(python => python.version + " " + python.path),
        ["3.14 C:\\Python314\\python.exe", "3.12 C:\\Python312\\python.exe"]);
    assert.equal(hostTriplet(windows, "x64"), "x64-windows");
    assert.equal(hostTriplet({ ...windows, platform: "linux" }, "arm64"), "arm64-linux");
});

test("reads the submodules' states and offers to fetch the missing ones", () =>
{
    const states = parseSubmoduleStatus(" 1a2b3c RetroFuturaGUI (heads/main)\n-4d5e6f RetroFuturaGUI/PlatformBridge\n+7a8b9c Roux (v1)\n");
    assert.deepEqual([...states], [["RetroFuturaGUI", "ok"], ["RetroFuturaGUI/PlatformBridge", "uninitialized"], ["Roux", "otherCommit"]]);

    const missing = submoduleCheck(states, "C:\\Git\\git.exe", "C:\\Project", new FixList());
    assert.equal(missing.result.status, "error");
    assert.equal(missing.result.detail, "RetroFuturaGUI/PlatformBridge not checked out");
    assert.deepEqual(missing.result.fixes, [{ id: "fetch", label: "Fetch", command: "C:\\Git\\git.exe submodule update --init --recursive", kind: "terminal" }]);
    assert.deepEqual(missing.runs.get("fetch"), { kind: "terminal", commandLine: "C:\\Git\\git.exe submodule update --init --recursive", cwd: "C:\\Project" });

    const working = submoduleCheck(new Map([["RetroFuturaGUI", "otherCommit"], ["RetroFuturaGUI/PlatformBridge", "ok"]]), "git", "C:\\Project", new FixList());
    assert.equal(working.result.status, "ok");
    assert.match(working.result.detail, /RetroFuturaGUI at another commit/);
    assert.deepEqual(working.result.fixes, [], "no Update while working on RetroFuturaGUI");
});

test("adds RetroFuturaGUI to a project without it, and updates it with its submodules", () =>
{
    const added = submoduleCheck(new Map(), "git", "C:\\NoSuchProject", new FixList());
    assert.equal(added.result.status, "error");
    assert.deepEqual(added.runs.get("add-retrofuturagui"),
    {
        kind: "terminal",
        commandLine: "git submodule add https://github.com/RetroFuturaGUI/RetroFuturaGUI RetroFuturaGUI && git submodule update --init --recursive",
        cwd: "C:\\NoSuchProject"
    });

    const current = submoduleCheck(new Map([["RetroFuturaGUI", "ok"], ["RetroFuturaGUI/PlatformBridge", "ok"]]), "git", "C:\\Project", new FixList());
    assert.equal(current.result.status, "ok");
    assert.equal(current.result.fixes[0]?.command, "git submodule update --init --remote RetroFuturaGUI && git -C RetroFuturaGUI submodule update --init --recursive");
});

test("reads vcpkg's database, the later paragraph winning", () =>
{
    const status = "Package: glm\nVersion: 1.0.1\nArchitecture: x64-windows\nStatus: install ok installed\n\n"
        + "Package: ffmpeg\nFeature: gpl\nArchitecture: x64-windows\nStatus: install ok installed\n";
    const update = "Package: ffmpeg\nFeature: gpl\nArchitecture: x64-windows\nStatus: purge ok not-installed\n\n"
        + "Package: ffmpeg\nArchitecture: x64-windows\nStatus: install ok installed\n";

    const installed = parseVcpkgStatus([status, update]);
    assert.equal(installed.get("glm::x64-windows"), true);
    assert.equal(installed.get("ffmpeg::x64-windows"), true);
    assert.equal(installed.get("ffmpeg:gpl:x64-windows"), false);
    assert.equal(checkFfmpegLicensing(installed, "x64-windows").result.status, "ok");
    assert.equal(checkFfmpegLicensing(parseVcpkgStatus([status + "\nPackage: ffmpeg\nArchitecture: x64-windows\nStatus: install ok installed\n"]), "x64-windows").result.detail.startsWith("ffmpeg is built with gpl"), true);
    assert.equal(checkFfmpegLicensing(new Map(), "x64-windows").result.status, "skipped");
});

test("offers a dry run of the missing ports first, and their install after it", () =>
{
    const status = new Map(requiredPorts(false).map(port => [port + "::x64-windows", true] as [string, boolean]));
    assert.equal(checkPorts(windows, "C:\\vcpkg", status, "x64-windows", requiredPorts(false)).result.status, "ok");

    const missing = checkPorts(windows, "C:\\vcpkg", status, "x64-windows", requiredPorts(true));
    assert.equal(missing.result.status, "error");
    assert.match(missing.result.detail, /^libopenmpt missing for x64-windows/);
    assert.deepEqual(missing.result.fixes.map(fix => [fix.id, fix.kind, fix.after ?? ""]), [["dry-run", "capture", ""], ["install", "terminal", "dry-run"]]);
    assert.deepEqual(missing.runs.get("dry-run"), { kind: "capture", file: "C:\\vcpkg\\vcpkg.exe", args: ["install", "libopenmpt", "--triplet", "x64-windows", "--dry-run"], cwd: "C:\\vcpkg" });
});

test("hands vcpkg the NDK Roux finds for Android's ports, and asks for one first when there is none", () =>
{
    const home = mkdtempSync(path.join(os.tmpdir(), "roux-ports-"));

    try
    {
        //No ANDROID_NDK_HOME, as in an IDE started before the SDK was installed
        const environment: MachineEnvironment = { platform: "linux", variables: {}, homeDirectory: home };
        const withoutNdk = checkPorts(environment, "/vcpkg", new Map(), "x64-android", ["glm"]);
        assert.match(withoutNdk.result.detail, /needs the Android NDK/);
        assert.deepEqual(withoutNdk.result.fixes, []);

        const sdk = path.join(home, "Android", "Sdk");
        mkdirSync(path.join(sdk, "ndk", "30.0.16248370"), { recursive: true });
        const check = checkPorts(environment, "/vcpkg", new Map(), "x64-android", ["glm"]);
        const variables = { ANDROID_HOME: sdk, ANDROID_NDK_HOME: path.join(sdk, "ndk", "30.0.16248370") };

        for (const id of ["dry-run", "install"])
            assert.deepEqual((check.runs.get(id) as { variables?: Record<string, string> }).variables, variables);

        assert.equal(Object.hasOwn(checkPorts(environment, "/vcpkg", new Map(), "x64-linux", ["glm"]).runs.get("install") ?? {}, "variables"), false, "the desktop's ports run as they are");
    }
    finally
    {
        rmSync(home, { recursive: true, force: true });
    }
});

test("tells an executable older than its ports tree", () =>
{
    assert.equal(vcpkgToolCheck(windows, "C:\\vcpkg", "2026-10-29", "2026-10-29", new FixList()).result.status, "ok");

    const old = vcpkgToolCheck(windows, "C:\\vcpkg", "2026-09-01", "2026-10-29", new FixList());
    assert.equal(old.result.detail, "the executable (2026-09-01) is older than its ports tree (2026-10-29)");
    assert.equal(old.result.fixes[0]?.command, "C:\\vcpkg\\bootstrap-vcpkg.bat -disableMetrics");
});

test("needs the Python version the project names", () =>
{
    const found = parsePyLauncher(" -V:3.12 *  C:\\Python312\\python.exe\r\n");
    assert.equal(pythonCheck(windows, found, "3.12").result.status, "ok");
    assert.equal(pythonCheck(windows, found, "3.14").result.status, "error");
});

test("takes any goose, a release's or one built from source", () =>
{
    assert.equal(parseGooseVersion("goose v2026.4 (runtime e5a0f153665a)\n"), "2026.4");
    assert.equal(parseGooseVersion("goose 3fcfb2f (runtime e5a0f153665a)\n"), "3fcfb2f");
    assert.equal(parseGooseVersion("usage: goose <command>"), undefined);

    const found = [{ version: "2026.4", path: "C:\\Goose\\goose.exe", source: "PATH", isOnPath: true }];
    assert.equal(gooseCheck(windows, found).result.status, "ok");

    //None installed. The build downloads a release, so Setup only warns, and still offers to install one
    const missing = gooseCheck(windows, []);
    assert.equal(missing.result.status, "warning");
    assert.ok(0 < missing.result.fixes.length);
    assert.equal(gooseCheck({ ...windows, platform: "darwin" }, []).result.status, "warning");
});

test("reads devkitPro's versions and maps its MSYS2 path", () =>
{
    assert.deepEqual(devkitPpcVersion("powerpc-eabi-gcc.exe (devkitPPC release 46.1) 14.2.0\nCopyright", "nowhere"), { release: "46.1", gcc: "14.2.0" });
    assert.equal(devkitPpcVersion("gcc (GCC) 14.2.0", "nowhere"), undefined);
    assert.equal(parseGdbVersion("GNU gdb (GDB) 14.1\nCopyright"), "14.1");
    assert.equal(parseLibogcVersion("#define _V_MAJOR_\t2\n#define _V_MINOR_\t10\n#define _V_PATCH_\t0\n#define _V_STRING \"libOGC Release 2.10.0\""), "2.10.0");
    assert.equal(parseLibogcVersion("#define _V_MAJOR_\t@LIBOGC_MAJOR@"), undefined);

    //devkitPro's installer sets DEVKITPRO=/opt/devkitPro, and its MSYS2 mounts c:\devkitPro on /opt/devkitpro
    const fstab = "# comment\nnone / cygdrive binary,posix=0,noacl,user 0 0\n\nC:\\Users\t/home\n\nc:\\devkitPro\t/opt/devkitpro\n";
    assert.equal(mapMsysPath("/opt/devkitPro", fstab), "C:\\devkitPro");
    assert.equal(mapMsysPath("/opt/devkitpro/libogc", fstab), "C:\\devkitPro\\libogc");
    assert.equal(mapMsysPath("/d/devkitPro", ""), "D:\\devkitPro");
    assert.equal(mapMsysPath("/opt/elsewhere", fstab), "");

    //VS_FIXEDFILEINFO: the signature, the structure's version, then 2512.0 and 0.0
    const resource = Buffer.from([0x00, 0xBD, 0x04, 0xEF, 0xFE, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0xD0, 0x09, 0x00, 0x00, 0x00, 0x00]);
    assert.equal(parseFileVersion(resource), "2512.0");
    assert.equal(parseFileVersion(Buffer.from("no resource")), "");
});

test("checks devkitPro's folder for GameCube builds, offering pacman's update", () =>
{
    const root = mkdtempSync(path.join(os.tmpdir(), "roux-devkitpro-"));
    const gameCube = libogcConsoles["GameCube"];
    assert.ok(gameCube);

    try
    {
        //SystemDrive leads the default folder away from a real C:\devkitPro
        const environment: MachineEnvironment = { platform: "win32", variables: { DEVKITPRO: root, SystemDrive: path.join(root, "nowhere") }, homeDirectory: root };
        const pacmanDatabase = path.join(root, "msys2", "var", "lib", "pacman", "local");
        mkdirSync(path.join(root, "msys2", "usr", "bin"), { recursive: true });
        writeFileSync(path.join(root, "msys2", "usr", "bin", "bash.exe"), "");

        const found = findDevkitPro(environment);
        assert.equal(found.result.status, "ok");
        assert.equal(found.result.installations[0]?.path, root);
        assert.equal(found.result.installations[0]?.source, "DEVKITPRO");
        assert.equal(findDevkitPro({ ...environment, variables: { ...environment.variables, DEVKITPRO: path.join(root, "missing") } }).result.status, "error");

        //The installer's /opt/devkitPro, as is and as Git Bash hands it on, through the default folder's mount table
        const defaultRoot = path.join(root, "nowhere") + "\\devkitPro";
        mkdirSync(path.join(defaultRoot, "msys2", "etc"), { recursive: true });
        writeFileSync(path.join(defaultRoot, "msys2", "etc", "fstab"), root + "\t/opt/devkitpro\n");
        assert.equal(nativeDevkitProPath(environment, "/opt/devkitPro"), root);
        assert.equal(nativeDevkitProPath(environment, "C:/Program Files/Git/opt/devkitPro"), root);
        assert.equal(nativeDevkitProPath(environment, root), root);
        assert.equal(findDevkitPro({ ...environment, variables: { ...environment.variables, DEVKITPRO: "/opt/devkitPro" } }).result.detail, "DEVKITPRO=/opt/devkitPro is " + root + " in devkitPro's MSYS2");

        //Too old: an Update through devkitPro's own MSYS2
        const shell = path.join(root, "msys2", "usr", "bin", "bash.exe");
        const old = devkitPpcCheck(environment, root, gameCube, "gcc.exe", { release: "46.1", gcc: "14.2.0" });
        assert.equal(old.result.status, "error");
        assert.equal(old.result.detail, "r46.1 is older than r49, which libogc 3's std::thread needs");
        //Twice: MSYS2 stops after updating its own core.
        const update = commandLine(shell, ["-lc", "pacman -Syu --needed gamecube-dev"]);
        assert.deepEqual(old.runs.get("update"), { kind: "terminal", commandLine: update + " & " + update, cwd: undefined });
        assert.match(old.result.fixes[0]?.command ?? "", /bash\.exe"? -lc "pacman -Syu --needed gamecube-dev"$/);
        assert.equal(devkitPpcCheck(environment, root, gameCube, "gcc.exe", { release: "49", gcc: "15.1.0" }).result.status, "ok");
        assert.match(devkitPpcCheck(environment, root, gameCube, "gcc.exe", undefined).result.detail, /^not installed in /);

        //libogc's version from libversion.h, else from pacman's database
        assert.equal(checkLibogc(environment, root, gameCube).result.detail, "not installed in " + root);
        mkdirSync(path.join(pacmanDatabase, "libogc-3.2.1-1"), { recursive: true });
        mkdirSync(path.join(pacmanDatabase, "devkitPPC-gdb-14.1-1"), { recursive: true });
        assert.equal(pacmanPackageVersion(root, "libogc"), "3.2.1-1");
        assert.equal(pacmanPackageVersion(root, "devkitPPC"), undefined, "devkitPPC-gdb isn't devkitPPC");
        assert.equal(checkLibogc(environment, root, gameCube).result.status, "ok");

        //r51's compiler doesn't tell its release, so pacman's record does.
        assert.equal(devkitPpcVersion("powerpc-eabi-gcc.exe (devkitPPC) 16.2.0", root), undefined);
        mkdirSync(path.join(pacmanDatabase, "devkitPPC-r51-1"), { recursive: true });
        assert.deepEqual(devkitPpcVersion("powerpc-eabi-gcc.exe (devkitPPC) 16.2.0", root), { release: "51", gcc: "16.2.0" });

        mkdirSync(path.join(root, "libogc", "include", "ogc"), { recursive: true });
        writeFileSync(path.join(root, "libogc", "include", "ogc", "libversion.h"), "#define _V_MAJOR_ 2\n#define _V_MINOR_ 10\n#define _V_PATCH_ 0\n");
        const oldLibogc = checkLibogc(environment, root, gameCube);
        assert.equal(oldLibogc.result.detail, "2.10.0 is older than 3.0.0, the first with std::thread");
        assert.deepEqual(oldLibogc.result.fixes.map(fix => fix.label), ["Update"]);

        //The toolchain names what's missing, and is fine once all of it is there
        const missing = checkLibogcToolchain(environment, root, gameCube);
        assert.equal(missing.result.detail, "missing cmake/GameCube.cmake, cmake/Platform/libogc.cmake, powerpc-eabi-pkg-config, elf2dol");
        assert.deepEqual(missing.result.fixes.map(fix => fix.label), ["Install"]);

        mkdirSync(path.join(root, "cmake", "Platform"), { recursive: true });
        mkdirSync(path.join(root, "portlibs", "gamecube", "bin"), { recursive: true });
        mkdirSync(path.join(root, "tools", "bin"), { recursive: true });
        writeFileSync(path.join(root, "cmake", "GameCube.cmake"), "");
        writeFileSync(path.join(root, "cmake", "Platform", "libogc.cmake"), "function(ogc_create_dol target)\nendfunction()\n");
        writeFileSync(path.join(root, "portlibs", "gamecube", "bin", "powerpc-eabi-pkg-config"), "");
        writeFileSync(path.join(root, "tools", "bin", "elf2dol.exe"), "");
        assert.equal(checkLibogcToolchain(environment, root, gameCube).result.status, "ok");
    }
    finally
    {
        rmSync(root, { recursive: true, force: true });
    }
});

test("gives GameCube a devkitPro section", { timeout: 60000 }, async () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-gamecube-"));
    const runner: FixRunner =
    {
        terminal: async () => ({ isDone: true, output: "" }),
        capture: async () => ({ isDone: true, output: "" }),
        setEnvironment: async () => ({ isDone: true, output: "" })
    };

    try
    {
        const environment: MachineEnvironment = { platform: "win32", variables: { DEVKITPRO: path.join(folder, "nowhere"), SystemDrive: path.join(folder, "nowhere") }, homeDirectory: folder };
        const checks = new SetupChecks(environment, new MachineSettings(path.join(folder, "Machine.bechaml")), runner, () => undefined);
        const results = await checks.run({ requiredCMakeVersion: "3.16", hasTrackerModules: false, platforms: [{ name: "GameCube" }] });
        const section = results.filter(result => "GameCube" === result.section);

        assert.deepEqual(section.map(result => result.component), ["devkitPro", "GameCube/devkitPPC", "GameCube/libogc", "GameCube/Toolchain", "GameCube/Debugger", "Dolphin"]);
        assert.deepEqual(section.slice(0, 5).map(result => result.status), ["error", "skipped", "skipped", "skipped", "skipped"]);
        assert.notEqual(section[5]?.status, "error", "a missing Dolphin is a warning at most: no build needs it");
        assert.deepEqual(section.map(result => result.optional ?? ""), ["", "", "", "", "plain", "recommended"]);
        assert.deepEqual(section[0]?.fixes.map(fix => fix.label), ["Installer"]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("saves choices in Machine.bechaml, keeping what else the file holds", async () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-machine-"));

    try
    {
        assert.equal(machineFilePath({ ...windows, variables: { APPDATA: "C:\\Users\\Someone\\AppData\\Roaming" } }), path.join("C:\\Users\\Someone\\AppData\\Roaming", "Roux", "Machine.bechaml"));

        const file = path.join(folder, "Roux", "Machine.bechaml");
        const machine = new MachineSettings(file);
        assert.deepEqual(await machine.choices(), {});

        assert.equal(await machine.choose("CMake", path.join("C:", "CMake", "bin", "cmake.exe")), "");
        assert.equal(await machine.choose("VCPKG_ROOT", path.join("C:", "vcpkg")), "");
        assert.equal(readFileSync(file, "utf8"), "<Machine>\n    <CMake>\"C:/CMake/bin/cmake.exe\"</CMake>\n    <Vcpkg>\"C:/vcpkg\"</Vcpkg>\n</Machine>\n");
        assert.deepEqual(await machine.choices(), { "CMake": path.normalize("C:/CMake/bin/cmake.exe"), "VCPKG_ROOT": path.normalize("C:/vcpkg") });
        assert.equal(await machine.choose("Node", "C:/node.exe"), "Node's installation isn't chosen.");

        writeFileSync(file, "<Machine>\n    <CMake>broken</CMake>\n</Machine>\n");
        assert.match(await machine.choose("CMake", "C:/cmake.exe"), /has errors, so it isn't written over/);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("runs a dry run before its install, then checks again", { timeout: 60000 }, async () =>
{
    const root = mkdtempSync(path.join(os.tmpdir(), "roux-vcpkg-"));
    const asked: string[] = [];
    const runner: FixRunner =
    {
        terminal: async commandLine => { asked.push("terminal " + commandLine); return { isDone: true, output: "" }; },
        capture: async (file, args) => { asked.push("capture " + [path.basename(file), ...args].join(" ")); return { isDone: true, output: "would install" }; },
        setEnvironment: async name => { asked.push("environment " + name); return { isDone: true, output: "" }; }
    };

    try
    {
        //A vcpkg folder that has nothing installed. Tts executable doesn't run, which is fine for this
        mkdirSync(path.join(root, "scripts", "buildsystems"), { recursive: true });
        mkdirSync(path.join(root, "installed", "vcpkg"), { recursive: true });
        writeFileSync(path.join(root, "vcpkg.exe"), "");
        writeFileSync(path.join(root, "scripts", "buildsystems", "vcpkg.cmake"), "");
        writeFileSync(path.join(root, "installed", "vcpkg", "status"), "");

        const environment: MachineEnvironment = { platform: "win32", variables: { VCPKG_ROOT: root }, homeDirectory: root };
        const core = new Core(environment, { machineFile: path.join(root, "Machine.bechaml"), fixRunner: runner });
        const call = async (method: string, params: object = {}) => ((await core.server.handle({ jsonrpc: "2.0", id: 1, method: method, params: params })) as JsonRpcSuccess).result;

        const { checks } = await call("setup.runChecks") as { checks: CheckResult[] };
        const ports = checks.find(check => "Windows/Ports/x64-windows" === check.component);
        assert.equal(ports?.status, "error");

        assert.deepEqual(await call("setup.runFix", { component: "Windows/Ports/x64-windows", fixId: "install" }), { isDone: false, output: "Dry run has to run first." });
        assert.deepEqual(await call("setup.runFix", { component: "Windows/Ports/x64-windows", fixId: "dry-run" }), { isDone: true, output: "would install" });
        assert.deepEqual(await call("setup.runFix", { component: "Windows/Ports/x64-windows", fixId: "install" }), { isDone: true, output: "" });
        assert.equal(asked.length, 2);
        assert.match(asked[0] ?? "", /^capture vcpkg\.exe install glfw3 .* --triplet x64-windows --dry-run$/);
        assert.match(asked[1] ?? "", /^terminal .*vcpkg\.exe install glfw3 .* --triplet x64-windows$/);
        core.close();
    }
    finally
    {
        rmSync(root, { recursive: true, force: true });
    }
});

test("runs only the fixes a check offered, and chooses only found installations", { timeout: 60000 }, async () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-setup-"));
    const asked: string[] = [];
    const runner: FixRunner =
    {
        terminal: async commandLine => { asked.push("terminal " + commandLine); return { isDone: true, output: "" }; },
        capture: async (file, args) => { asked.push("capture " + [file, ...args].join(" ")); return { isDone: true, output: "would install" }; },
        setEnvironment: async name => { asked.push("environment " + name); return { isDone: true, output: "" }; }
    };

    try
    {
        mkdirSync(path.join(folder, "project"));
        const core = new Core(undefined, { projectFolder: path.join(folder, "project"), machineFile: path.join(folder, "Machine.bechaml"), fixRunner: runner });
        const call = async (method: string, params: object = {}) => core.server.handle({ jsonrpc: "2.0", id: 1, method: method, params: params });

        const checks = ((await call("setup.runChecks")) as JsonRpcSuccess).result as { checks: CheckResult[] };
        //This computer's tools, then the section of its platform, the only one without a Project.bechaml
        const host = hostPlatform(process.platform);
        const triplet = hostTriplet({ platform: process.platform, variables: {}, homeDirectory: "" });
        assert.deepEqual(checks.checks.map(check => check.component), ["Git", "Submodules", "CMake", "Ninja", "VCPKG_ROOT", "vcpkg tool", "Node", "Clang", "clangd",
            "Compiler", host + "/Ports/" + triplet, host + "/FFmpeg licensing", host + "/PlatformBridge", host + "/Language"]);
        assert.deepEqual(checks.checks.map(check => check.section ?? ""), ["", "", "", "", "", "", "", "", "", host, host, host, host, host]);
        assert.equal(checks.checks.find(check => "Compiler" === check.component)?.name, "Compiler");

        const clang = checks.checks.find(check => "Clang" === check.component);
        assert.ok(clang && "error" !== clang.status, "a missing Clang is a warning at most: only roux schema needs it");
        assert.equal(clang?.optional, "plain");
        const clangd = checks.checks.find(check => "clangd" === check.component);
        assert.ok(clangd && "error" !== clangd.status, "a missing clangd is a warning at most: no build needs it");
        assert.equal(clangd?.optional, "recommended");

        const unknownFix = (await call("setup.runFix", { component: "CMake", fixId: "rm-rf" })) as JsonRpcFailure;
        assert.equal(unknownFix.error.message, "CMake offers no fix rm-rf.");

        const outsidePath = (await call("setup.choose", { component: "CMake", path: "C:\\Windows\\System32\\cmd.exe" })) as JsonRpcFailure;
        assert.match(outsidePath.error.message, /isn't one of the CMake installations found/);

        const cmake = checks.checks.find(check => "CMake" === check.component);
        const last = cmake?.installations[cmake.installations.length - 1];

        if (last)
        {
            const chosen = ((await call("setup.choose", { component: "CMake", path: last.path })) as JsonRpcSuccess).result as CheckResult;
            assert.equal(chosen.installations[chosen.chosenIndex]?.path, last.path);
            assert.ok(readFileSync(path.join(folder, "Machine.bechaml"), "utf8").includes("<CMake>"));
        }

        assert.deepEqual(asked, [], "nothing ran without being asked");
        core.close();
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});
