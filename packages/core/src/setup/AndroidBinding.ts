import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Installation } from "@retrofuturagui/roux-protocol";
import { variable, type MachineEnvironment } from "./Environment.js";
import { FixList, type Check } from "./Fixes.js";
import { runProcess } from "./Process.js";
import { scriptCommand } from "./Scripts.js";
import { withPathCandidates } from "./Tool.js";
import { gooseCheck, gooses, parseDotnetSdks } from "./Toolchains.js";
import { compareVersions } from "./Version.js";

const component = "Android binding";

//What the check needs from a project that builds for Android with a binding
export interface AndroidBindingContext
{
    language: string; //Android's language in Project.bechaml: Rust, Python, C#, Goose, or C++ (no binding)
    projectFolder: string;
}

//The install script for each binding language, in Roux's scripts folder, and the host project it may warm up
const scripts: Record<string, { name: string; hostProject?: string }> =
{
    "Rust": { name: "InstallRust" },
    "Python": { name: "InstallPython" },
    "C#": { name: "InstallCSharp", hostProject: path.join("source", "code", "CSharpProject") }
};

//What a binding's Android app needs, beyond the Android rows: Rust's Android targets, CPython's Android packages, a
//.NET SDK whose NativeAOT builds for Android, or goose. Roux's install scripts install the first three, this row runs
//them with the versions RetroFuturaGUI's cmake/AndroidVersions.txt pins, which the build checks against as well
export async function checkAndroidBinding(environment: MachineEnvironment, context: AndroidBindingContext | undefined): Promise<Check>
{
    if (!context)
        return skipped("the project doesn't build for Android");

    //Goose's C is compiled by the NDK like the app's own, so only goose itself, on this computer
    if ("Goose" === context.language)
        return gooseCheck(environment, await gooses(environment), component);

    const script = scripts[context.language];

    if (!script)
        return skipped("not needed for " + context.language);

    const versionsFile = androidVersionsFile(context.projectFolder);
    const versions = readVersions(versionsFile);

    if (!versions)
        return new FixList().check({ component: component, status: "error", detail: "RetroFuturaGUI/cmake/AndroidVersions.txt is missing: update the RetroFuturaGUI submodule", installations: [], chosenIndex: -1 });

    const fixes = new FixList();
    const args = [versionsFile, ...(script.hostProject ? [path.join(context.projectFolder, script.hostProject)] : [])];
    fixes.terminal("Install for Android", scriptCommand(environment, script.name, args), context.projectFolder);

    const state = "Rust" === context.language ? await rustState(environment, versions)
        : "Python" === context.language ? pythonState(environment, versions)
        : await dotnetState(environment, versions);

    return fixes.check({ component: component, ...state });
}

interface State
{
    status: "ok" | "error";
    detail: string;
    installations: Installation[];
    chosenIndex: number;
}

async function rustState(environment: MachineEnvironment, versions: Map<string, string>): Promise<State>
{
    const executable = "win32" === environment.platform ? "rustup.exe" : "rustup";
    const cargoHome = variable(environment, "CARGO_HOME") || path.join(environment.homeDirectory, ".cargo");
    const rustup = withPathCandidates(environment, [executable], [{ path: path.join(cargoHome, "bin", executable), source: "rustup" }])[0];

    if (!rustup)
        return { status: "error", detail: "rustup isn't installed: a distribution's Rust has no Android targets", installations: [], chosenIndex: -1 };

    const version = /rustup (\d+\.\d+\.\d+)/.exec(await runProcess(rustup.path, ["--version"]) ?? "")?.[1] ?? "";
    const installed = (await runProcess(rustup.path, ["target", "list", "--installed"]) ?? "").split(/\r?\n/).map(line => line.trim());
    const wanted = list(versions.get("RUST_TARGETS"));
    const missing = wanted.filter(target => !installed.includes(target));
    const installation = { version: version || "?", path: rustup.path, source: rustup.source, isOnPath: "PATH" === rustup.source };

    if (0 < missing.length)
        return { status: "error", detail: "the Rust targets " + missing.join(", ") + " are missing", installations: [installation], chosenIndex: 0 };

    return { status: "ok", detail: "with the targets " + wanted.join(", "), installations: [installation], chosenIndex: 0 };
}

//Where the install script and cmake/AndroidHost.cmake keep CPython's Android packages, once for every project
export function androidCacheFolder(environment: MachineEnvironment): string
{
    if ("win32" === environment.platform)
        return path.join(variable(environment, "LOCALAPPDATA") || path.join(environment.homeDirectory, "AppData", "Local"), "RetroFuturaGUI", "Android");

    return path.join(variable(environment, "XDG_CACHE_HOME") || path.join(environment.homeDirectory, ".cache"), "RetroFuturaGUI", "Android");
}

function pythonState(environment: MachineEnvironment, versions: Map<string, string>): State
{
    const version = versions.get("PYTHON_VERSION") ?? "";
    const folder = androidCacheFolder(environment);
    const packages = ["aarch64", "x86_64"].map(arch => path.join(folder, "python-" + version + "-" + arch + "-linux-android.tar.gz"));
    const missing = packages.filter(file => !existsSync(file));

    if (0 < missing.length)
        return { status: "error", detail: "CPython " + version + " for Android isn't downloaded yet (" + missing.map(file => path.basename(file)).join(", ") + ")", installations: [], chosenIndex: -1 };

    return { status: "ok", detail: "CPython's Android packages in " + folder, installations: [{ version: version, path: folder, source: "python.org", isOnPath: false }], chosenIndex: 0 };
}

async function dotnetState(environment: MachineEnvironment, versions: Map<string, string>): Promise<State>
{
    const isWindows = "win32" === environment.platform;
    const executable = isWindows ? "dotnet.exe" : "dotnet";
    const dotnetRoot = variable(environment, "DOTNET_ROOT");
    const programFiles = variable(environment, "ProgramFiles");
    const places = [
        ...(dotnetRoot ? [{ path: path.join(dotnetRoot, executable), source: "DOTNET_ROOT" }] : []),
        ...(programFiles ? [{ path: path.join(programFiles, "dotnet", executable), source: "Program Files" }] : []),
        { path: path.join(environment.homeDirectory, ".dotnet", executable), source: "~/.dotnet" }
    ];
    const dotnet = withPathCandidates(environment, [executable], places)[0];
    const minimum = versions.get("DOTNET_MINIMUM") ?? "8";

    if (!dotnet)
        return { status: "error", detail: "the .NET SDK isn't installed", installations: [], chosenIndex: -1 };

    const sdks = parseDotnetSdks(await runProcess(dotnet.path, ["--list-sdks"]) ?? "").sort((left, right) => compareVersions(right.version, left.version));

    if (!sdks[0] || 0 > compareVersions(sdks[0].version, minimum))
        return { status: "error", detail: "NativeAOT for Android needs the .NET " + minimum + " SDK or newer", installations: sdks, chosenIndex: sdks.length ? 0 : -1 };

    return { status: "ok", detail: "NativeAOT for linux-bionic (Microsoft marks it experimental); the build fetches its packs", installations: sdks, chosenIndex: 0 };
}

//The versions RetroFuturaGUI's Android bindings are built with, read by its cmake/AndroidHost.cmake too
export function androidVersionsFile(projectFolder: string): string
{
    return path.join(projectFolder, "RetroFuturaGUI", "cmake", "AndroidVersions.txt");
}

//AndroidVersions.txt: KEY=VALUE lines, # comments. Undefined when the file can't be read
export function readVersions(file: string): Map<string, string> | undefined
{
    let text: string;

    try
    {
        text = readFileSync(file, "utf8");
    }
    catch
    {
        return undefined;
    }

    const values = new Map<string, string>();

    for (const line of text.split(/\r?\n/))
    {
        const match = /^([A-Z0-9_a-z]+)=(.*)$/.exec(line.trim());

        if (match?.[1])
            values.set(match[1], match[2] ?? "");
    }

    return values;
}

function list(value: string | undefined): string[]
{
    return (value ?? "").split(",").map(entry => entry.trim()).filter(entry => "" !== entry);
}

function skipped(detail: string): Check
{
    return new FixList().check({ component: component, status: "skipped", detail: detail, installations: [], chosenIndex: -1 });
}