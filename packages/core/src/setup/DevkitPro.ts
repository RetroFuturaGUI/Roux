import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Installation } from "@retrofuturagui/roux-protocol";
import { variable, type MachineEnvironment } from "./Environment.js";
import { commandLine, FixList, type Check } from "./Fixes.js";
import { runProcess } from "./Process.js";
import { chosenIndexOf, fileKey } from "./Tool.js";
import { compareVersions } from "./Version.js";

//A console devkitPro builds for with libogc. The Wii follows with Wii.cmake, "wii" and wii-dev
export interface LibogcConsole
{
    toolchainFile: string; //In devkitPro's cmake folder
    portlibs: string; //Its folder in portlibs
    packageGroup: string; //The pacman group that installs everything its builds need
    toolsPackage: string; //The package with elf2dol
    targetPlatform: string; //TARGETPLATFORM for CMake as the project's and RetroFuturaGUI's CMakeLists.txt name it
}

export const libogcConsoles: Readonly<Record<string, LibogcConsole>> =
{
    "GameCube": { toolchainFile: "GameCube.cmake", portlibs: "gamecube", packageGroup: "gamecube-dev", toolsPackage: "gamecube-tools", targetPlatform: "ppc-GameCube" }
};

//libogc 3.0 brings std::thread through devkitPPC r49's system calls, and RetroFuturaGUI's signals use threads
export const requiredDevkitPpcRelease = "49";
export const requiredLibogcVersion = "3.0.0";

const setupSection = "Setup.md, section 11";

//Finds devkitPro: DEVKITPRO, else where its installer puts it. On Windows the installer sets DEVKITPRO to the MSYS2
//path "/opt/devkitPro", which only its own MSYS2 understands, so it's mapped to the Windows folder through MSYS2's mount
//table. A choice in Machine.bechaml is taken while it's a devkitPro folder, even where nothing else would find it
export function findDevkitPro(environment: MachineEnvironment, chosenPath?: string): Check
{
    const fixes = new FixList();
    const value = variable(environment, "DEVKITPRO");
    const fromVariable = value ? nativeDevkitProPath(environment, value) : "";
    const candidates: { path: string; source: string }[] = [];

    if (chosenPath)
        candidates.push({ path: chosenPath, source: "Machine.bechaml" });

    if (fromVariable)
        candidates.push({ path: fromVariable, source: "DEVKITPRO" });

    candidates.push({ path: defaultDevkitProRoot(environment), source: "default folder" });

    const seen = new Set<string>();
    const installations: Installation[] = [];

    for (const candidate of candidates)
    {
        const key = fileKey(candidate.path);

        if (seen.has(key) || !isDevkitProRoot(candidate.path))
            continue;

        seen.add(key);
        installations.push({ version: devkitPpcPackageVersion(candidate.path) ?? "no devkitPPC", path: candidate.path, source: candidate.source, isOnPath: false });
    }

    if (0 === installations.length)
    {
        if ("win32" === environment.platform)
            fixes.link("Installer", "https://github.com/devkitPro/installer/releases");
        else
            fixes.link("devkitPro pacman", "https://devkitpro.org/wiki/devkitPro_pacman");

        const where = value ? "DEVKITPRO is " + value + ", which isn't a devkitPro folder" : "DEVKITPRO isn't set";
        return fixes.check({ component: "devkitPro", status: "error", detail: "not found: " + where + ", and it isn't in " + defaultDevkitProRoot(environment) + " (" + setupSection + ")", installations: [], chosenIndex: -1 });
    }

    const chosen = chosenIndexOf(installations, chosenPath);
    const notes: string[] = [];
    let isWarning = false;

    if (!value)
        notes.push("DEVKITPRO isn't set; Roux sets it for its builds");
    else if (!fromVariable || !isDevkitProRoot(fromVariable))
    {
        notes.push("DEVKITPRO=" + value + " isn't a devkitPro folder Roux can reach");
        isWarning = true;
    }
    else if (fromVariable !== value)
        notes.push("DEVKITPRO=" + value + " is " + fromVariable + " in devkitPro's MSYS2");

    if (chosenPath && 0 > chosen)
    {
        notes.push("the chosen " + chosenPath + " is gone");
        isWarning = true;
    }

    return fixes.check({ component: "devkitPro", status: isWarning ? "warning" : "ok", detail: notes.join("; "), installations: installations, chosenIndex: 0 <= chosen ? chosen : 0 });
}

//devkitPPC's compiler, for its release: libogc 3 needs r49.
export async function checkDevkitPpc(environment: MachineEnvironment, root: string | undefined, console: LibogcConsole): Promise<Check>
{
    if (!root)
        return needsDevkitPro("devkitPPC");

    const compiler = path.join(root, "devkitPPC", "bin", executable(environment, "powerpc-eabi-gcc"));

    if (!existsSync(compiler))
        return devkitPpcCheck(environment, root, console, compiler, undefined);

    return devkitPpcCheck(environment, root, console, compiler, devkitPpcVersion(await runProcess(compiler, ["--version"]) ?? "", root) ?? "unknown");
}

//version is undefined when devkitPPC isn't installed, and "unknown" when its compiler doesn't tell its release
export function devkitPpcCheck(environment: MachineEnvironment, root: string, console: LibogcConsole, compiler: string, version: DevkitPpcVersion | "unknown" | undefined): Check
{
    const fixes = new FixList();

    if (!version || "unknown" === version)
    {
        addPacmanFix(fixes, environment, root, [console.packageGroup], "Install");
        const detail = version ? path.basename(compiler) + " doesn't tell its devkitPPC release" : "not installed in " + root;
        return fixes.check({ component: "devkitPPC", status: "error", detail: detail, installations: [], chosenIndex: -1 });
    }

    const installation: Installation = { version: "r" + version.release, path: compiler, source: "devkitPro", isOnPath: false };

    if (0 > compareVersions(version.release, requiredDevkitPpcRelease))
    {
        addPacmanFix(fixes, environment, root, [console.packageGroup], "Update");
        return fixes.check({ component: "devkitPPC", status: "error", detail: "r" + version.release + " is older than r" + requiredDevkitPpcRelease + ", which libogc 3's std::thread needs", installations: [installation], chosenIndex: 0 });
    }

    return fixes.check({ component: "devkitPPC", status: "ok", detail: "GCC " + version.gcc, installations: [installation], chosenIndex: 0 });
}

export interface DevkitPpcVersion
{
    release: string;
    gcc: string;
}

//Reads "powerpc-eabi-gcc.exe (devkitPPC release 46.1) 14.2.0". Newer compilers leave the release out ("(devkitPPC) 16.2.0"
//in r51), so it comes from pacman's record of the package then.
export function devkitPpcVersion(output: string, root: string): DevkitPpcVersion | undefined
{
    const match = /\(devkitPPC(?: release (\d+(?:\.\d+)*))?\)\s+(\d+(?:\.\d+)*)/.exec(output);
    const release = match?.[1] ?? /^r(\d+(?:\.\d+)*)-\d+$/.exec(pacmanPackageVersion(root, "devkitPPC") ?? "")?.[1];
    return match?.[2] && release ? { release: release, gcc: match[2] } : undefined;
}

//libogc's version, from its libversion.h, else from pacman's record of the package
export function checkLibogc(environment: MachineEnvironment, root: string | undefined, console: LibogcConsole): Check
{
    if (!root)
        return needsDevkitPro("libogc");

    const fixes = new FixList();
    const header = libversionHeader(root);
    const version = (header ? parseLibogcVersion(readFileSync(header, "utf8")) : undefined) ?? pacmanPackageVersion(root, "libogc")?.replace(/-\d+$/, "");
    const folder = path.join(root, "libogc");

    if (!version)
    {
        addPacmanFix(fixes, environment, root, [console.packageGroup], "Install");
        return fixes.check({ component: "libogc", status: "error", detail: "not installed in " + root, installations: [], chosenIndex: -1 });
    }

    const installation: Installation = { version: version, path: folder, source: "devkitPro", isOnPath: false };

    if (0 > compareVersions(version, requiredLibogcVersion))
    {
        addPacmanFix(fixes, environment, root, [console.packageGroup], "Update");
        return fixes.check({ component: "libogc", status: "error", detail: version + " is older than " + requiredLibogcVersion + ", the first with std::thread", installations: [installation], chosenIndex: 0 });
    }

    return fixes.check({ component: "libogc", status: "ok", detail: "", installations: [installation], chosenIndex: 0 });
}

//Reads _V_MAJOR_, _V_MINOR_ and _V_PATCH_ from libversion.h.
export function parseLibogcVersion(text: string): string | undefined
{
    const part = (name: string) => new RegExp("#define\\s+_V_" + name + "_\\s+(\\d+)").exec(text)?.[1];
    const major = part("MAJOR");
    const minor = part("MINOR");
    const patch = part("PATCH");
    return undefined !== major && undefined !== minor && undefined !== patch ? major + "." + minor + "." + patch : undefined;
}

//What configuring and building needs besides the compiler: the console's toolchain file, libogc's CMake platform file
//with ogc_create_dol, pkg-config (ogc-common.cmake stops without it) and elf2dol, which ogc_create_dol runs
export function checkLibogcToolchain(environment: MachineEnvironment, root: string | undefined, console: LibogcConsole): Check
{
    if (!root)
        return needsDevkitPro("Toolchain");

    const fixes = new FixList();
    const toolchainFile = path.join(root, "cmake", console.toolchainFile);
    const platformFile = path.join(root, "cmake", "Platform", "libogc.cmake");
    const required: [string, string][] =
    [
        [toolchainFile, "cmake/" + console.toolchainFile],
        [platformFile, "cmake/Platform/libogc.cmake"],
        [path.join(root, "portlibs", console.portlibs, "bin", "powerpc-eabi-pkg-config"), "powerpc-eabi-pkg-config"],
        [path.join(root, "tools", "bin", executable(environment, "elf2dol")), "elf2dol"]
    ];
    const missing = required.filter(([file]) => !existsSync(file)).map(([, name]) => name);

    if (0 === missing.length && !readFileSync(platformFile, "utf8").includes("ogc_create_dol"))
        missing.push("ogc_create_dol in cmake/Platform/libogc.cmake");

    if (0 < missing.length)
    {
        addPacmanFix(fixes, environment, root, [console.packageGroup], "Install");
        return fixes.check({ component: "Toolchain", status: "error", detail: "missing " + missing.join(", "), installations: [], chosenIndex: -1 });
    }

    const version = pacmanPackageVersion(root, console.toolsPackage);
    const installation: Installation = { version: version ? console.toolsPackage + " " + version : console.toolchainFile, path: toolchainFile, source: "devkitPro", isOnPath: false };
    return fixes.check({ component: "Toolchain", status: "ok", detail: console.toolchainFile + ", elf2dol, pkg-config", installations: [installation], chosenIndex: 0 });
}

//devkitPPC's gdb steps through a program in Dolphin. No build needs it, so a missing one is a warning
export async function checkPowerPcDebugger(environment: MachineEnvironment, root: string | undefined): Promise<Check>
{
    if (!root)
        return needsDevkitPro("Debugger");

    const fixes = new FixList();
    const gdb = path.join(root, "devkitPPC", "bin", executable(environment, "powerpc-eabi-gdb"));
    const version = existsSync(gdb) ? parseGdbVersion(await runProcess(gdb, ["--version"]) ?? "") : "";

    if (!version)
    {
        addPacmanFix(fixes, environment, root, ["devkitPPC-gdb"], "Install");
        return fixes.check({ component: "Debugger", status: "warning", detail: "not found: only needed to step through a program running in Dolphin", installations: [], chosenIndex: -1 });
    }

    return fixes.check({ component: "Debugger", status: "ok", detail: "powerpc-eabi-gdb, for Dolphin's GDB stub", installations: [{ version: version, path: gdb, source: "devkitPro", isOnPath: false }], chosenIndex: 0 });
}

//"GNU gdb (GDB) 14.1"
export function parseGdbVersion(output: string): string
{
    return /^GNU gdb \([^)]*\) (\d+(?:\.\d+)*)/m.exec(output)?.[1] ?? "";
}

//Installs or updates devkitPro's packages with its pacman, in a terminal, since pacman asks before it changes anything.
//-Syu always comes along: pacman never installs from fresh package lists onto an outdated system. On Windows it's
//devkitPro's own MSYS2. On Linux and macOS dkp-pacman, or the system's pacman where devkitPro's repositories are added
export function addPacmanFix(fixes: FixList, environment: MachineEnvironment, root: string, packages: readonly string[], label: string): void
{
    const command = "pacman -Syu --needed " + packages.join(" ");

    if ("win32" === environment.platform)
    {
        const shell = path.join(root, "msys2", "usr", "bin", "bash.exe");

        if (existsSync(shell))
        {
            //Twice, because MSYS2 closes itself after updating its own core (pacman, bash), before it gets to the other
            //packages. With nothing left to do. The second run only says so
            const run = commandLine(shell, ["-lc", command]);
            fixes.terminal(label, run + " & " + run);
            return;
        }
    }
    else
    {
        const dkpPacman = ["/usr/bin/dkp-pacman", "/usr/local/bin/dkp-pacman", "/opt/devkitpro/pacman/bin/pacman"].find(file => existsSync(file));

        if (dkpPacman)
        {
            fixes.terminal(label, "sudo " + dkpPacman + command.slice("pacman".length));
            return;
        }

        if (existsSync("/usr/bin/pacman") && readText("/etc/pacman.conf")?.includes("[dkp-libs]"))
        {
            fixes.terminal(label, "sudo " + command);
            return;
        }
    }

    fixes.link("devkitPro pacman", "https://devkitpro.org/wiki/devkitPro_pacman");
}

//The Windows folder of an MSYS2 path such as /opt/devkitPro, by the mount table of devkitPro's MSYS2 (which mounts
//c:\devkitPro on /opt/devkitpro), or /c/devkitPro's drive. "" when it can't be mapped. Other systems take it as it is.
//Git Bash hands its programs /opt/devkitPro as its own folder's opt\devkitPro, so a Roux started there gets that
export function nativeDevkitProPath(environment: MachineEnvironment, value: string): string
{
    if ("win32" !== environment.platform)
        return value;

    const gitBashPath = /[\\/](opt[\\/]devkitpro(?:[\\/].*)?)$/i.exec(value);
    const msysPath = value.startsWith("/") ? value : gitBashPath?.[1] && !isDevkitProRoot(value) ? "/" + gitBashPath[1].replace(/\\/g, "/") : "";

    if (!msysPath)
        return value;

    return mapMsysPath(msysPath, readText(path.join(defaultDevkitProRoot(environment), "msys2", "etc", "fstab")) ?? "");
}

//Maps an MSYS2 path through fstab's lines ("c:\devkitPro /opt/devkitpro"), ignoring case as Windows does. A drive path
//such as /c/devkitPro maps without one
export function mapMsysPath(value: string, fstab: string): string
{
    const lowerValue = value.toLowerCase();

    for (const line of fstab.split(/\r?\n/))
    {
        const [windowsPath, mountPoint] = line.trim().split(/\s+/);

        if (!windowsPath || !mountPoint || windowsPath.startsWith("#") || "none" === windowsPath || !/^[a-z]:/i.test(windowsPath))
            continue;

        const lowerMount = mountPoint.toLowerCase().replace(/\/$/, "");

        if (lowerValue === lowerMount || lowerValue.startsWith(lowerMount + "/"))
            return path.win32.join(windowsPath.charAt(0).toUpperCase() + windowsPath.slice(1), value.slice(lowerMount.length));
    }

    const drive = /^\/([a-z])(\/.*)?$/i.exec(value);
    return drive?.[1] ? path.win32.join(drive[1].toUpperCase() + ":\\", drive[2] ?? "") : "";
}

//Where devkitPro's installer and dkp-pacman put it
function defaultDevkitProRoot(environment: MachineEnvironment): string
{
    return "win32" === environment.platform ? (variable(environment, "SystemDrive") || "C:") + "\\devkitPro" : "/opt/devkitpro";
}

//A devkitPro folder holds its CMake files or one of its toolchains
function isDevkitProRoot(folder: string): boolean
{
    return ["cmake", "devkitPPC", "devkitARM", "devkitA64", "msys2"].some(name => existsSync(path.join(folder, name)));
}

//devkitPPC's release as pacman records it, such as "r46.1", for the devkitPro row
function devkitPpcPackageVersion(root: string): string | undefined
{
    const version = pacmanPackageVersion(root, "devkitPPC");
    return version ? "devkitPPC " + version.replace(/-\d+$/, "") : undefined;
}

//A package's version and release ("2.10.0-1") from pacman's database of installed packages: one folder per package, named <name>-<version>-<release>
export function pacmanPackageVersion(root: string, name: string): string | undefined
{
    for (const database of pacmanDatabases(root))
    {
        let folders: string[];

        try
        {
            folders = readdirSync(database);
        }
        catch
        {
            continue;
        }

        const prefix = name + "-";
        const folder = folders.find(entry => entry.startsWith(prefix) && /^[^-]+-\d+$/.test(entry.slice(prefix.length)));

        if (folder)
            return folder.slice(prefix.length);
    }

    return undefined;
}

//Where pacman keeps that database: devkitPro's MSYS2 on Windows, dkp-pacman's own folder, or the system's
function pacmanDatabases(root: string): string[]
{
    return [path.join(root, "msys2", "var", "lib", "pacman", "local"), path.join(root, "pacman", "var", "lib", "pacman", "local"), "/var/lib/pacman/local"];
}

//libogc 2 keeps libversion.h in libogc/include/ogc. libogc 3 installs it there too, maybe under a folder per console
function libversionHeader(root: string): string | undefined
{
    const folder = path.join(root, "libogc");
    const direct = path.join(folder, "include", "ogc", "libversion.h");

    if (existsSync(direct))
        return direct;

    try
    {
        return readdirSync(folder).map(entry => path.join(folder, entry, "include", "ogc", "libversion.h")).find(file => existsSync(file));
    }
    catch
    {
        return undefined;
    }
}

function needsDevkitPro(component: string): Check
{
    return new FixList().check({ component: component, status: "skipped", detail: "needs devkitPro", installations: [], chosenIndex: -1 });
}

function executable(environment: MachineEnvironment, name: string): string
{
    return "win32" === environment.platform ? name + ".exe" : name;
}

function readText(file: string): string | undefined
{
    try
    {
        return readFileSync(file, "utf8");
    }
    catch
    {
        return undefined;
    }
}
