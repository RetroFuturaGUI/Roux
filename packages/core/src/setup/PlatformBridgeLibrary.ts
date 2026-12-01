import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { CheckStatus } from "@retrofuturagui/roux-protocol";
import { FixList, type Check } from "./Fixes.js";

//PlatformBridge's prebuilt libraries. libs/x64-<System>/<Debug|Release>/, which every build on that system refreshes,
//with PlatformBridge.sources next to them naming the sources they came from (PlatformBridge/cmake/SourceStamp.cmake). A
//build for a system other than this computer's (cross-compiling) can't compile PlatformBridge's code for that system and
//links the prebuilt library instead, so it's only as current as the last build on that system

const libraryNames: Record<string, string> = { "Windows": "PlatformBridge.lib", "Linux": "libPlatformBridge.a", "macOS": "libPlatformBridge.a" };
const systemNames: Record<string, string> = { "Windows": "Windows", "Linux": "Linux", "macOS": "Darwin" };
const configurations = ["Debug", "Release"];
const stampName = "PlatformBridge.sources";

//The state of one configuration's library
export interface LibraryState
{
    configuration: string;
    isPresent: boolean;
    changed: string[]; //the sources that differ from what the library was built from, by path in PlatformBridge
    hasStamp: boolean; //false for a library built before the stamps, compared by date instead
}

//The sources SourceStamp.cmake hashes for the system: the shared headers and the system's own implementation
export function stampedSources(root: string, system: string): string[]
{
    const files: string[] = [];
    const headers = path.join(root, "source");

    for (const entry of safeEntries(headers))
    {
        if (entry.isFile() && entry.name.endsWith(".hpp"))
            files.push("source/" + entry.name);
    }

    const walk = (folder: string, relative: string): void =>
    {
        for (const entry of safeEntries(folder))
        {
            if (entry.isDirectory())
                walk(path.join(folder, entry.name), relative + "/" + entry.name);
            else if (entry.isFile() && /\.(cpp|hpp)$/.test(entry.name))
                files.push(relative + "/" + entry.name);
        }
    };

    walk(path.join(root, "source", "Impl", system), "source/Impl/" + system);
    return files.sort();
}

//A source's hash as SourceStamp.cmake takes it: Windows' line ends counted as Unix'
export function sourceHash(file: string): string
{
    const content = readFileSync(file).toString("latin1").replace(/\r\n/g, "\n");
    return createHash("sha256").update(content, "latin1").digest("hex");
}

//"<hash>  <path>" lines, as sha256sum prints them
export function parseStamp(text: string): Map<string, string>
{
    const hashes = new Map<string, string>();

    for (const line of text.split(/\r?\n/))
    {
        const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line.trim());

        if (match?.[1] && match[2])
            hashes.set(match[2], match[1]);
    }

    return hashes;
}

//Each configuration's library for the platform, and the sources changed since it was built
export function libraryStates(root: string, platform: string): LibraryState[]
{
    const system = systemNames[platform] ?? platform;
    const libraryName = libraryNames[platform] ?? "libPlatformBridge.a";
    const folder = findLibraryFolder(root, system);
    const sources = stampedSources(root, system);

    return configurations.map(configuration =>
    {
        const library = folder ? path.join(folder, configuration, libraryName) : "";

        if (!library || !existsSync(library))
            return { configuration: configuration, isPresent: false, changed: [], hasStamp: false };

        const stampFile = path.join(folder ?? "", configuration, stampName);

        if (existsSync(stampFile))
        {
            const stamp = parseStamp(readFileSync(stampFile, "utf8"));
            const changed = sources.filter(source => stamp.get(source) !== sourceHash(path.join(root, source)));
            const removed = [...stamp.keys()].filter(source => !sources.includes(source));
            return { configuration: configuration, isPresent: true, changed: [...changed, ...removed].sort(), hasStamp: true };
        }

        //Built before the stamps: a source changed later than the library counts as changed since
        const builtAt = statSync(library).mtimeMs;
        const changed = sources.filter(source => statSync(path.join(root, source)).mtimeMs > builtAt);
        return { configuration: configuration, isPresent: true, changed: changed, hasStamp: false };
    });
}

//The Setup row of a platform this computer can't compile PlatformBridge for. Whether its prebuilt libraries are there
//and up to date. None of it can be fixed here: a build on that platform refreshes them
export function checkPrebuiltPlatformBridge(projectFolder: string | undefined, platform: string): Check
{
    const fixes = new FixList();
    const root = projectFolder ? path.join(projectFolder, "RetroFuturaGUI", "PlatformBridge") : "";

    if (!root || !existsSync(path.join(root, "source")))
        return fixes.check({ component: "PlatformBridge", status: "skipped", detail: "needs the project's RetroFuturaGUI/PlatformBridge", installations: [], chosenIndex: -1 });

    const states = libraryStates(root, platform);
    const parts: string[] = [];
    let status: CheckStatus = "ok";

    for (const state of states)
    {
        if (!state.isPresent)
        {
            parts.push(state.configuration + " missing");
            status = "error";
            continue;
        }

        if (0 === state.changed.length)
        {
            parts.push(state.configuration + " up to date" + (state.hasStamp ? "" : " (by date)"));
            continue;
        }

        const shown = state.changed.slice(0, 4).map(source => path.posix.basename(source)).join(", ") + (4 < state.changed.length ? " and " + (state.changed.length - 4) + " more" : "");
        parts.push(state.configuration + ": " + state.changed.length + " source" + (1 === state.changed.length ? "" : "s") + " changed since it was built (" + shown + ")" + (state.hasStamp ? "" : ", by date: built before the stamps"));
        status = "error";
    }

    const advice = "ok" === status ? "" : ". A " + platform + " build refreshes them";
    return fixes.check({ component: "PlatformBridge", status: status, detail: "prebuilt libraries: " + parts.join("; ") + advice, installations: [], chosenIndex: -1 });
}

//libs/x64-<System>, whatever its case: Windows' build writes x64-Windows, which a checkout may hold as x64-windows
function findLibraryFolder(root: string, system: string): string | undefined
{
    const wanted = ("x64-" + system).toLowerCase();
    const entry = safeEntries(path.join(root, "libs")).find(candidate => candidate.isDirectory() && candidate.name.toLowerCase() === wanted);
    return entry ? path.join(root, "libs", entry.name) : undefined;
}

function safeEntries(folder: string)
{
    try
    {
        return readdirSync(folder, { withFileTypes: true });
    }
    catch
    {
        return [];
    }
}