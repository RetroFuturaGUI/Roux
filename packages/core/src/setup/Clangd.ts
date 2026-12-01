import path from "node:path";
import { toolCheck } from "./CMake.js";
import { variable, type MachineEnvironment } from "./Environment.js";
import { hostPlatform } from "../project/Catalog.js";
import { addInstallFix, commandLine, FixList, type Check } from "./Fixes.js";
import { runProcess } from "./Process.js";
import { scriptCommand } from "./Scripts.js";
import { probeCandidates, withPathCandidates, type Candidate } from "./Tool.js";

//clangd, the C++ language server: completion, errors as you type and navigation in VS Code's clangd extension and other
//editors, from the compile_commands.json each build folder has. No build needs it, so it's optional, but recommended. A
//missing one is a warning. Roux's InstallClangd script installs it on Windows and Linux, Homebrew's llvm on macOS
export async function findClangd(environment: MachineEnvironment): Promise<Check>
{
    const isWindows = "win32" === environment.platform;
    const candidates = isWindows ? windowsCandidates(environment) : unixCandidates(environment);
    const installations = await probeCandidates(withPathCandidates(environment, [isWindows ? "clangd.exe" : "clangd"], candidates), async file => parseClangdVersion(await runProcess(file, ["--version"]) ?? ""));

    const fixes = new FixList();
    const check = toolCheck("clangd", installations, "", undefined, list => addFix(list, environment));

    if (0 === check.result.installations.length)
        return { ...check, result: { ...check.result, status: "warning", detail: "not found: the editors' C++ language server, which no build needs" } };

    //.vscode/settings.json hands clangd build/${env:RFG_CLANGD_BUILD}/compile_commands.json: without it, clangd knows no
    //file's flags (Setup.md, section 9)
    const notes = ["the editors' C++ language server"];
    const isOnPath = check.result.installations[check.result.chosenIndex]?.isOnPath ?? false;
    const build = variable(environment, "RFG_CLANGD_BUILD");

    if (!isOnPath)
        notes.push("not on the PATH: point the editor at it (VS Code: clangd.path)");

    if (!build)
    {
        const value = hostPlatform(environment.platform) + "-Debug";
        const shown = "win32" === environment.platform ? commandLine("setx", ["RFG_CLANGD_BUILD", value]) : "echo 'export RFG_CLANGD_BUILD=" + value + "' >> ~/.profile";
        fixes.environment("Set RFG_CLANGD_BUILD", "RFG_CLANGD_BUILD", value, shown);
        notes.push("RFG_CLANGD_BUILD isn't set, so clangd reads no build folder's compile_commands.json");
    }

    return fixes.check({ ...check.result, status: build ? "ok" : "warning", detail: notes.join("; ") });
}

//"clangd version 21.1.6", "Ubuntu clangd version 18.1.3 (1ubuntu1)", "Homebrew clangd version 21.1.6"
export function parseClangdVersion(output: string): string
{
    return /clangd version (\d+\.\d+(?:\.\d+)?)/.exec(output)?.[1] ?? "";
}

function addFix(fixes: FixList, environment: MachineEnvironment): void
{
    if ("win32" === environment.platform || "linux" === environment.platform)
    {
        fixes.terminal("Install", scriptCommand(environment, "InstallClangd"));
        return;
    }

    addInstallFix(fixes, environment, { brew: "llvm", download: "https://clangd.llvm.org/installation" });
}

//LLVM's installer, winget's LLVM.LLVM among them
function windowsCandidates(environment: MachineEnvironment): Candidate[]
{
    const programFiles = variable(environment, "ProgramFiles") || "C:\\Program Files";
    return [{ path: path.join(programFiles, "LLVM", "bin", "clangd.exe"), source: "LLVM" }];
}

//The distributions' packages, InstallClangd's download into ~/.local, and Homebrew's llvm, which isn't on the PATH
function unixCandidates(environment: MachineEnvironment): Candidate[]
{
    const local = path.join(environment.homeDirectory, ".local", "bin", "clangd");
    return [
        ...["/usr/bin/clangd", "/usr/local/bin/clangd"].map(file => ({ path: file, source: path.dirname(file) })),
        { path: local, source: "~/.local/bin" },
        ...["/opt/homebrew/opt/llvm/bin/clangd", "/usr/local/opt/llvm/bin/clangd"].map(file => ({ path: file, source: "Homebrew" }))
    ];
}