import { readFileSync } from "node:fs";
import path from "node:path";
import { toolCheck } from "./CMake.js";
import { variable, type MachineEnvironment } from "./Environment.js";
import type { Check } from "./Fixes.js";
import { runProcess } from "./Process.js";
import { probeCandidates, withPathCandidates, type Candidate } from "./Tool.js";

//Dolphin runs GameCube builds on this computer, and its GDB stub lets devkitPPC's gdb step through them. No build needs
//it, so a missing one is a warning. Dolphin is often only unpacked somewhere, so a path written into Machine.bechaml's <Dolphin> by hand is taken too
export async function findDolphin(environment: MachineEnvironment, chosenPath?: string): Promise<Check>
{
    const isWindows = "win32" === environment.platform;
    const candidates = isWindows ? windowsCandidates(environment) : unixCandidates(environment);

    if (chosenPath)
        candidates.unshift({ path: chosenPath, source: "Machine.bechaml" });

    const executables = isWindows ? ["Dolphin.exe"] : ["dolphin-emu"];
    const installations = await probeCandidates(withPathCandidates(environment, executables, candidates), file => readDolphinVersion(environment, file));
    const check = toolCheck("Dolphin", installations, "", chosenPath, fixes => fixes.link("Download", "https://dolphin-emu.org/download/"));

    if (0 === check.result.installations.length)
        check.result = { ...check.result, status: "warning", detail: "not found: only needed to run GameCube builds on this computer (Setup.md, section 11)" };

    return check;
}

//Windows' Dolphin.exe is a program without a console, so its version comes from its version resource. Elsewhere
//dolphin-emu --version prints it. A Dolphin that tells none is still listed
async function readDolphinVersion(environment: MachineEnvironment, file: string): Promise<string>
{
    if ("win32" === environment.platform)
    {
        try
        {
            return parseFileVersion(readFileSync(file)) || "unknown version";
        }
        catch
        {
            return "";
        }
    }

    return /(\d+(?:\.\d+)+(?:-\d+)?)/.exec(await runProcess(file, ["--version"]) ?? "")?.[1] ?? "unknown version";
}

//The file version of a Windows executable: its VS_FIXEDFILEINFO, found by its signature 0xFEEF04BD, holds it as two
//32-bit numbers, major.minor and build.revision. A trailing ".0" is dropped.
export function parseFileVersion(executable: Buffer): string
{
    const at = executable.indexOf(Buffer.from([0xBD, 0x04, 0xEF, 0xFE]));

    if (0 > at || executable.length < at + 16)
        return "";

    const high = executable.readUInt32LE(at + 8);
    const low = executable.readUInt32LE(at + 12);
    const parts = [high >>> 16, high & 0xFFFF, low >>> 16, low & 0xFFFF];

    while (2 < parts.length && 0 === parts[parts.length - 1])
        parts.pop();

    return parts.join(".");
}

//Dolphin's installer puts it into Program Files. The portable zip is often unpacked into Dolphin-x64 there or next to it
function windowsCandidates(environment: MachineEnvironment): Candidate[]
{
    const candidates: Candidate[] = [];

    for (const programFiles of [variable(environment, "ProgramFiles") || "C:\\Program Files", variable(environment, "ProgramFiles(x86)")])
    {
        if (!programFiles)
            continue;

        candidates.push({ path: path.join(programFiles, "Dolphin", "Dolphin.exe"), source: "Program Files" });
        candidates.push({ path: path.join(programFiles, "Dolphin-x64", "Dolphin.exe"), source: "Program Files" });
    }

    const localAppData = variable(environment, "LOCALAPPDATA");

    if (localAppData)
        candidates.push({ path: path.join(localAppData, "Programs", "Dolphin", "Dolphin.exe"), source: "Programs" });

    const scoop = variable(environment, "SCOOP") || path.join(environment.homeDirectory, "scoop");
    candidates.push({ path: path.join(scoop, "apps", "dolphin", "current", "Dolphin.exe"), source: "Scoop" });

    return candidates;
}

function unixCandidates(environment: MachineEnvironment): Candidate[]
{
    return [
        { path: "/usr/bin/dolphin-emu", source: "System packages" },
        { path: "/usr/games/dolphin-emu", source: "System packages" },
        { path: "/usr/local/bin/dolphin-emu", source: "/usr/local" },
        { path: "/var/lib/flatpak/exports/bin/org.DolphinEmu.dolphin-emu", source: "Flatpak" },
        { path: path.join(environment.homeDirectory, ".local", "share", "flatpak", "exports", "bin", "org.DolphinEmu.dolphin-emu"), source: "Flatpak (user)" },
        { path: "/Applications/Dolphin.app/Contents/MacOS/Dolphin", source: "Dolphin.app" }
    ];
}
