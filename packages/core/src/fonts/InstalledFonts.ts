import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FontSlant } from "@retrofuturagui/roux-protocol";
import { configuredCompiler, isSameCompiler, visualStudioEnvironment, withVariable } from "../build/Toolset.js";
import type { MachineEnvironment } from "../setup/Environment.js";
import { sourceHash, stampedSources } from "../setup/PlatformBridgeLibrary.js";
import { runProcess } from "../setup/Process.js";

/*
  The fonts installed on this computer, which Node can't list itself. PlatformBridge built as a program prints them
  (`fonts --json`, Roux plan 12.1). Roux builds it into Roux/PlatformBridge/build/ the first time it's needed, and again
  when PlatformBridge's sources change
*/

//One installed face as PlatformBridge lists it
export interface InstalledFace
{
    family: string;
    style: string;
    weight: number;
    slant: FontSlant;
    path: string;
    faceIndex: number;
}

//The tools Setup chose. CMake, Ninja and the compiler (the Visual Studio folder on Windows), or why they're missing
export type ChosenTools = () => Promise<{ paths: Record<string, string>; problems: string[] }>;

const systemNames: Record<string, string> = { "win32": "Windows", "linux": "Linux", "darwin": "Darwin" };
const slants: Record<string, FontSlant> = { "Roman": "normal", "Italic": "italic", "Oblique": "oblique" };
const stampName = "Roux.sources";

//Roux's own folder, where PlatformBridge's build goes. This file is packages/core/out/fonts/ in it
export const rouxFolder = fileURLToPath(new URL("../../../../", import.meta.url));

export class InstalledFonts
{
    private readonly _environment: MachineEnvironment;
    private readonly _rouxFolder: string;
    private readonly _projectFolder: string | undefined;
    private readonly _tools: ChosenTools;
    private readonly _progress: (text: string) => void;
    private _listing: Promise<{ faces: InstalledFace[]; problem: string }> | undefined;
    private _isListing = false;
    private _isStale = false;

    //told what a list waits for, the page's note while it loads
    constructor(environment: MachineEnvironment, rouxFolder: string, projectFolder: string | undefined, tools: ChosenTools, progress: (text: string) => void = () => undefined)
    {
        this._environment = environment;
        this._rouxFolder = rouxFolder;
        this._projectFolder = projectFolder;
        this._tools = tools;
        this._progress = progress;
    }

    //Kept until forget(), so the tab's requests share one run. A run still going is shared even then, so PlatformBridge is never built twice at once
    list(): Promise<{ faces: InstalledFace[]; problem: string }>
    {
        if (this._listing && (!this._isStale || this._isListing))
            return this._listing;

        this._isStale = false;
        this._isListing = true;
        this._listing = this.read()
            .catch(error => ({ faces: [], problem: String(error instanceof Error ? error.message : error) }))
            .finally(() => this._isListing = false);
        return this._listing;
    }

    //The next list() asks PlatformBridge again. A font was installed, or the tab was refreshed
    forget(): void
    {
        this._isStale = true;
    }

    //PlatformBridge's sources Roux's own PlatformBridge/ once it holds them (as Roux's submodule), the project's
    //RetroFuturaGUI/PlatformBridge until then. Undefined when neither has them
    sourceFolder(): string | undefined
    {
        const candidates = [path.join(this._rouxFolder, "PlatformBridge"), ...(this._projectFolder ? [path.join(this._projectFolder, "RetroFuturaGUI", "PlatformBridge")] : [])];
        return candidates.find(folder => existsSync(path.join(folder, "CMakeLists.txt")) && existsSync(path.join(folder, "source", "main.cpp")));
    }

    private async read(): Promise<{ faces: InstalledFace[]; problem: string }>
    {
        const program = await this.program();

        if ("string" !== typeof program)
            return { faces: [], problem: program.problem };

        this._progress("Reading the installed fonts…");
        const output = await runProcess(program, ["fonts", "--json"], 120000);

        if (undefined === output)
            return { faces: [], problem: "PlatformBridge couldn't list the installed fonts." };

        const entries = JSON.parse(output) as { family: string; style: string; weight: number; slant: string; path: string; faceIndex: number }[];
        const faces = entries.map(entry => ({ ...entry, slant: slants[entry.slant] ?? "normal" }));
        return { faces: faces, problem: "" };
    }

    //The built program, built first when it's missing or its sources changed
    private async program(): Promise<string | { problem: string }>
    {
        const sources = this.sourceFolder();

        if (!sources)
            return { problem: "PlatformBridge's sources aren't there (RetroFuturaGUI/PlatformBridge), so the installed fonts can't be listed." };

        const buildFolder = path.join(this._rouxFolder, "PlatformBridge", "build");
        const program = path.join(buildFolder, "win32" === this._environment.platform ? "PlatformBridge.exe" : "PlatformBridge");
        const stamp = this.stamp(sources);

        if (existsSync(program) && stamp === await readFile(path.join(buildFolder, stampName), "utf8").catch(() => ""))
            return program;

        const building = existsSync(program) ? "PlatformBridge's sources changed, so Roux builds it again to list the installed fonts" : "Roux builds PlatformBridge to list the installed fonts, the first time only";
        this._progress(building + ": finding the compiler…");
        const { paths, problems } = await this._tools();
        const [cmake, ninja, compiler] = [paths.CMake, paths.Ninja, paths.Compiler];

        if (!cmake || !ninja || !compiler)
            return { problem: "PlatformBridge lists the installed fonts, but it can't be built: " + problems.join("; ") };

        let environment: NodeJS.ProcessEnv = this._environment.variables;

        if ("win32" === this._environment.platform)
        {
            const studio = await visualStudioEnvironment(compiler);

            if (!studio)
                return { problem: "vcvars64.bat of " + compiler + " failed, so PlatformBridge can't be built to list the installed fonts." };

            environment = studio;
        }
        else
        {
            environment = withVariable(environment, "CXX", compiler, this._environment.platform);
        }

        environment = withVariable(environment, "VSLANG", "1033", this._environment.platform);

        //A build folder configured from other sources or with another compiler can't be reused
        const cache = await readFile(path.join(buildFolder, "CMakeCache.txt"), "utf8").catch(() => "");
        const home = /^CMAKE_HOME_DIRECTORY:INTERNAL=(.+)$/m.exec(cache)?.[1]?.trim();
        const configured = await configuredCompiler(buildFolder);

        if ((home && path.resolve(home) !== path.resolve(sources)) || (configured && !isSameCompiler(configured, compiler, this._environment)))
            await rm(buildFolder, { recursive: true, force: true });

        await mkdir(buildFolder, { recursive: true });
        const slashes = (file: string) => file.split(path.sep).join("/");
        this._progress(building + ": configuring…");
        const configure = await runTool(cmake, ["-S", sources, "-B", buildFolder, "-G", "Ninja", "-DCMAKE_MAKE_PROGRAM=" + slashes(ninja), "-DTARGET_TYPE=executable", "-DCMAKE_BUILD_TYPE=Release"], environment);

        if (0 !== configure.code)
            return { problem: "PlatformBridge, which lists the installed fonts, didn't configure: " + lastLines(configure.output) };

        //Ninja's "[12/40] Building CXX object …" as the note's count
        this._progress(building + ": compiling…");
        const build = await runTool(cmake, ["--build", buildFolder], environment, chunk =>
        {
            const steps = [...chunk.matchAll(/\[(\d+)\/(\d+)\]/g)].pop();

            if (steps)
                this._progress(building + ": compiling, step " + steps[1] + " of " + steps[2] + "…");
        });

        if (0 !== build.code || !existsSync(program))
            return { problem: "PlatformBridge, which lists the installed fonts, didn't build: " + lastLines(build.output) };

        await writeFile(path.join(buildFolder, stampName), stamp);
        return program;
    }

    //What the program is built from. Its folder and every source it compiles is hashed
    private stamp(sources: string): string
    {
        const system = systemNames[this._environment.platform] ?? this._environment.platform;
        const files = ["CMakeLists.txt", "source/main.cpp", ...stampedSources(sources, system)];
        const hash = createHash("sha256").update(path.resolve(sources));

        for (const file of files)
            hash.update(file + " " + (existsSync(path.join(sources, file)) ? sourceHash(path.join(sources, file)) : "missing") + "\n");

        return hash.digest("hex");
    }
}

//Installs font files for this computer's user, as opening them and choosing Install does: Windows' per-user fonts
//folder and its registry list, ~/.local/share/fonts on Linux, ~/Library/Fonts on macOS. Returns the installed files
export async function installForUser(environment: MachineEnvironment, family: string, files: readonly { name: string; bytes: Buffer; fullName: string }[]): Promise<string[]>
{
    const home = os.homedir();
    const folder = "win32" === environment.platform ? path.join(environment.variables.LOCALAPPDATA ?? path.join(home, "AppData", "Local"), "Microsoft", "Windows", "Fonts")
        : "darwin" === environment.platform ? path.join(home, "Library", "Fonts")
        : path.join(environment.variables.XDG_DATA_HOME ?? path.join(home, ".local", "share"), "fonts", family.replace(/[\\/:*?"<>|]/g, ""));
    const installed: string[] = [];
    await mkdir(folder, { recursive: true });

    for (const file of files)
    {
        const target = path.join(folder, file.name);
        const present = await readFile(target).catch(() => undefined);

        //A font in use can't be overwritten on Windows; the same file needs nothing anyway
        if (!present?.equals(file.bytes))
            await writeFile(target, file.bytes);

        if ("win32" === environment.platform)
        {
            const kind = "OTTO" === file.bytes.toString("latin1", 0, 4) ? " (OpenType)" : " (TrueType)";
            const added = await runProcess("reg", ["add", "HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts", "/v", file.fullName + kind, "/t", "REG_SZ", "/d", target, "/f"]);

            if (undefined === added)
                throw new Error(file.name + " was copied to " + folder + ", but Windows' font list couldn't be changed.");
        }

        installed.push(target);
    }

    if ("linux" === environment.platform)
        await runProcess("fc-cache", ["-f", folder], 60000);

    return installed;
}

//onOutput: each piece of standard output as it arrives
function runTool(file: string, args: string[], environment: NodeJS.ProcessEnv, onOutput: (chunk: string) => void = () => undefined): Promise<{ code: number; output: string }>
{
    return new Promise(resolve =>
    {
        const child = spawn(file, args, { env: environment, windowsHide: true });
        let output = "";
        child.stdin.end();
        child.stdout.setEncoding("utf8").on("data", chunk =>
        {
            output += chunk;
            onOutput(chunk);
        });
        child.stderr.setEncoding("utf8").on("data", chunk => { output += chunk; });
        child.on("error", error => resolve({ code: -1, output: error.message }));
        child.on("close", code => resolve({ code: code ?? -1, output: output }));
    });
}

function lastLines(output: string): string
{
    return output.trim().split(/\r?\n/).slice(-6).join("\n");
}