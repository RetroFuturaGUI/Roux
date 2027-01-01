//Where a console's files lie, and the ones its C++ opens without the markup naming them (.bechaml/Plan.md 3.6). <AssetPlace> and
//<ExtraAssets> in a platform's block of Project.bechaml
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { AssetPlace, OutputNote, PlatformSettings } from "@retrofuturagui/roux-protocol";
import { duplicate, relativePathMistake } from "./Values.js";

//What RetroFuturaGUI takes (source/Libogc/DiscFileTable.hpp). A longer or deeper name isn't looked for there
export const longestName = 128; //bytes
export const mostFolders = 15;

//Names the app and its version beside it, so another app's files aren't taken for its own (RetroFuturaGUI/cmake/BesideAssets.cmake)
export const appFileName = "Assets/App.txt";

const libraryFolder = "RetroFuturaGUI/Resources";

//A file <ExtraAssets> brings into the app
export interface ExtraAsset
{
    readonly file: string; //as the built app finds it (Assets/Levels/Level1.txt)
    readonly source: string; //where it lies now (absolute)
    readonly index: number; //of the entry bringing it
    readonly isNamed: boolean; //by the entry itself, not by a folder around it
}

//A disc holds the files anyway. A homebrew app carries them unless it's told otherwise, so it stays one file. A package carries them until it can hold more than the program
export function assetPlaceOf(settings: Pick<PlatformSettings, "output" | "assetPlace"> | undefined): AssetPlace
{
    return settings?.assetPlace ?? ("DiscImage" === settings?.output ? "BesideApp" : "InProgram");
}

//Empty when <ExtraAssets> may be written, else why it can't
export function extraAssetsMistake(names: readonly string[]): string
{
    for (const name of names)
    {
        const mistake = relativePathMistake(name) || (name.split("/").some(part => ".." === part || "." === part) ? "The path names a file or folder inside the project, without . or .. in it." : "");

        if (mistake)
            return (name ? name + ": " : "") + mistake;
    }

    const twice = duplicate(names);
    return undefined === twice ? "" : twice + " is listed twice.";
}

//What's to say about the two settings. Generate also checks the name of every file
export async function assetNotes(settings: PlatformSettings | undefined, folder: string, assetFolders: readonly string[]): Promise<OutputNote[]>
{
    const notes: OutputNote[] = [];
    const names = settings?.extraAssets ?? [];
    const mistake = extraAssetsMistake(names);

    if ("BesideApp" === settings?.assetPlace && "DolphinDepot" === settings.output)
        notes.push({ severity: "warning", field: "AssetPlace", text: "A Dolphin Depot package holds only the program so far, so the installed app won't find these files. Leave them in the program until Roux can pack them." });

    if (mistake)
        return [...notes, { severity: "error", field: "ExtraAssets", text: mistake }];

    for (const name of names)
    {
        const isThere = undefined !== await stat(path.join(folder, ...name.split("/"))).catch(() => undefined);

        if (!isThere)
            notes.push({ severity: "error", field: "ExtraAssets", text: "There's no " + name + " in the project." });
        else if (undefined === runtimeName(name, assetFolders))
            notes.push({ severity: "error", field: "ExtraAssets", text: name + " lies outside the asset folders (" + (assetFolders.join(", ") || "none yet") + "), so the app has no name to open it by. Move it into one, or add its folder to <Assets>." });
    }

    return notes;
}

//Every file the entries bring, sorted by its name in the app. Hidden ones and .bechaml files, which only Roux reads, stay out
export async function extraAssets(folder: string, assetFolders: readonly string[], names: readonly string[]): Promise<ExtraAsset[]>
{
    const found = new Map<string, ExtraAsset>();

    for (const [index, name] of names.entries())
    {
        const source = path.join(folder, ...name.split("/"));
        const isFolder = (await stat(source).catch(() => undefined))?.isDirectory() ?? false;

        for (const relative of isFolder ? await filesIn(folder, name) : [name])
        {
            const file = runtimeName(relative, assetFolders);

            if (undefined === file || relative.endsWith(".bechaml") || (found.get(file)?.isNamed ?? false))
                continue;

            found.set(file, { file: file, source: path.join(folder, ...relative.split("/")), index: index, isNamed: !isFolder });
        }
    }

    return [...found.values()].sort((left, right) => left.file < right.file ? -1 : 1);
}

//Why a file can't go into the app by that name. Empty when it can
export function assetNameMistake(name: string, place: AssetPlace): string
{
    const size = Buffer.byteLength(name);

    if (longestName < size)
        return name + " is too long: the app opens names of up to " + longestName + " bytes, and this one has " + size + ".";

    if (name.split("/").some(part => ["", ".", ".."].includes(part)))
        return name + " names a folder outside of the app's.";

    if ("InProgram" === place)
        return "";

    const foreign = /[^\x20-\x7E]|[\\:*?"<>|;]/u.exec(name)?.[0];

    if (undefined !== foreign)
        return name + " can't lie beside the app, as names there are in ASCII, without \\ : * ? \" < > | and ;. Rename it without " + (/[\0-\x1F\x7F]/.test(foreign) ? "the control character" : foreign) + ".";

    if (mostFolders < name.split("/").length - 1)
        return name + " can't lie beside the app, as it's in more than " + mostFolders + " folders.";

    return appFileName.toLowerCase() === name.toLowerCase() ? name + " can't lie beside the app, as Roux writes a file of that name there." : "";
}

//A project's path as the built app finds it. undefined outside of the asset folders
function runtimeName(name: string, assetFolders: readonly string[]): string | undefined
{
    for (const [folder, runtimeFolder] of [...assetFolders.map(asset => [asset, "Assets"] as const), [libraryFolder, "Resources"] as const])
    {
        if (name === folder || name.startsWith(folder + "/"))
            return runtimeFolder + name.slice(folder.length);
    }

    return undefined;
}

//The files in a folder of the project and in those inside it (relative to the project)
async function filesIn(folder: string, name: string): Promise<string[]>
{
    const entries = await readdir(path.join(folder, ...name.split("/")), { withFileTypes: true }).catch(() => []);
    const files: string[] = [];

    for (const entry of entries.filter(candidate => !candidate.name.startsWith(".")))
    {
        if (entry.isDirectory())
            files.push(...await filesIn(folder, name + "/" + entry.name));
        else if (entry.isFile())
            files.push(name + "/" + entry.name);
    }

    return files;
}
