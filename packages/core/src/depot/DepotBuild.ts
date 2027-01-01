//The Dolphin Depot package of a built project, beside its program (.bechaml/Plan.md 3.5). Build makes it, and roux package for builds made without Roux
import { readFile, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import type { OutputNote, ProjectValues } from "@retrofuturagui/roux-protocol";
import { besideFiles } from "../build/BesideFiles.js";
import { writeChangedFile } from "../build/ChangedFile.js";
import { configuredBuildType } from "../build/Toolset.js";
import { makeBanner } from "../disc/Banner.js";
import { readBannerPicture } from "../disc/BannerChecks.js";
import type { DiscFile } from "../disc/DiscImage.js";
import { writeDiscImage } from "../disc/DiscWriter.js";
import { appFileName, assetNameMistake } from "../project/AssetPlace.js";
import { discPlatforms } from "../project/Catalog.js";
import { depotEntry, depotNotes } from "./DepotChecks.js";
import { fontNotes, type FindLicense } from "./FontNotes.js";
import { installFolder, makeManifest } from "./Manifest.js";
import { writeReleaseZip } from "./ReleaseZip.js";

export interface DepotBuild
{
    readonly folder: string; //the package, whether or not it could be made
    readonly written: readonly string[]; //the files that weren't as they should be, relative to the folder
    readonly removed: readonly string[]; //and those an earlier package had, but this one doesn't
    readonly notes: readonly OutputNote[];
    readonly nextStep: string; //what's left to do by hand, as Roux uploads nothing
    readonly problem: string; //why there's no package, else empty
}

//The files Roux wrote, so it only ever removes its own
const recordName = ".roux-files.json";

const releaseFolder = "release/"; //holds the .zip for an app with files beside it. Without any, the build's .dol is what a release needs

export function makesDepotPackage(values: ProjectValues | undefined, platform: string): boolean
{
    return discPlatforms.includes(platform) && true === values?.platforms.includes(platform) && "DolphinDepot" === values.platformSettings[platform]?.output;
}

//Puts the program the build made into the store's folders. Without findLicense the fonts aren't looked at, as Generate has done that
export async function buildDepotPackage(projectFolder: string, buildFolder: string, values: ProjectValues, platform: string, findLicense?: FindLicense): Promise<DepotBuild>
{
    const folder = path.join(buildFolder, "DolphinDepot");
    const { depot, banner } = values.platformSettings[platform] ?? {};
    const buildType = await configuredBuildType(buildFolder);
    const notes = await depotNotes(depot, banner, values, projectFolder);
    const failed = (problem: string): DepotBuild => ({ folder: folder, written: [], removed: [], notes: notes, nextStep: "", problem: problem });

    if (findLicense)
        notes.push(...await fontNotes(projectFolder, values, platform, findLicense));

    if (undefined !== buildType && "Release" !== buildType)
        notes.push({ severity: "warning", field: "BuildType", text: "This is a " + (buildType ? buildType + " build" : "build without a type") + ". Give the store a Release build, which runs faster." });

    if (!depot || notes.some(note => "error" === note.severity))
        return failed("The package's settings in Project.bechaml have errors.");

    const programName = values.name + ".dol";
    const program = await readFile(path.join(buildFolder, programName)).catch(() => undefined);

    if (!program)
        return failed("There's no " + programName + " in " + buildFolder + ": build the project first.");

    const beside = await besideFiles(buildFolder, values.name);

    if (beside.problem)
        return failed(beside.problem);

    const entry = depotEntry(depot, banner, values);
    const picture = banner?.image ? await readBannerPicture(projectFolder, banner.image) : undefined;
    const openingBanner = makeBanner(banner, "America", picture?.picture, values.name, values.authors);
    const card = "sd/" + installFolder(entry.slug) + "/";
    const registry = "registry/" + entry.slug + "/";

    const hasFiles = 0 < beside.files.length;
    const releaseName = hasFiles ? values.name + ".zip" : programName;

    //A file beside the program is only read while it's copied
    const files = new Map<string, DiscFile["contents"]>(
    [
        [card + "default.dol", program],
        [card + "opening.bnr", openingBanner],
        ...beside.files.map(({ name, contents }) => [card + name, contents] as const),
        [registry + "manifest.json", Buffer.from(makeManifest(depot, entry, releaseName))],
        [registry + "opening.bnr", openingBanner]
    ]);

    if (picture?.bytes)
        files.set(registry + "banner.png", picture.bytes);

    const written: string[] = [];
    let removed: string[];

    try
    {
        for (const [index, name] of depot.screenshots.entries())
            files.set(registry + "screenshot" + index + ".png", await readFile(path.join(projectFolder, name)));

        if (depot.hero)
            files.set(registry + "hero.png", await readFile(path.join(projectFolder, depot.hero)));

        const zip = releaseFolder + releaseName;
        const names = new Set([...files.keys(), ...(hasFiles ? [zip] : [])]);

        //Before writing, as on Windows a file whose name only changed its case is still the same file
        removed = await removeOldFiles(folder, names);

        for (const [name, contents] of files)
        {
            if (await writeFileOf(path.join(folder, name), contents))
                written.push(name);
        }

        if (hasFiles)
        {
            const inFolder = (name: string) => installFolder(entry.slug) + "/" + name;

            if (await writeReleaseZip(path.join(folder, zip), [{ name: inFolder("default.dol"), contents: program }, ...beside.files.map(({ name, contents }) => ({ name: inFolder(name), contents: contents }))]))
                written.push(zip);
        }

        await writeChangedFile(path.join(folder, recordName), Buffer.from(JSON.stringify([...names], null, 4) + "\n"));
    }
    catch (error)
    {
        return failed("Can't write the package in " + folder + ": " + (error instanceof Error ? error.message : String(error)));
    }

    const nextStep = "Roux uploads nothing. Try " + card + " on a GameCube, attach " + (hasFiles ? releaseFolder : "") + releaseName + " to a release of " + depot.repository + " on " + depot.host
        + ", then open a pull request with " + registry + " at https://github.com/DolphinDepot/registry. A later version only needs a new release.";

    return { folder: folder, written: written, removed: removed, notes: notes, nextStep: nextStep, problem: "" };
}

//Removes what the last package had and this one doesn't, such as a screenshot or everything under another slug
async function removeOldFiles(folder: string, files: ReadonlySet<string>): Promise<string[]>
{
    const removed: string[] = [];

    for (const name of await recordedFiles(folder))
    {
        if (files.has(name))
            continue;

        const file = path.join(folder, name);
        await rm(file, { force: true });
        removed.push(name);

        //A folder stays when anything else is in it
        for (let parent = path.dirname(name); "." !== parent; parent = path.dirname(parent))
        {
            if (!await rmdir(path.join(folder, parent)).then(() => true, () => false))
                break;
        }
    }

    return removed;
}

//false when the file is there already as it should be
async function writeFileOf(file: string, contents: DiscFile["contents"]): Promise<boolean>
{
    if (contents instanceof Uint8Array)
        return writeChangedFile(file, Buffer.from(contents));

    return writeDiscImage(file, { size: contents.size, parts: [{ place: 0, contents: contents }] });
}

//None when there's no record or it's damaged. Only names Roux could have written count, so nothing outside the package is ever removed
async function recordedFiles(folder: string): Promise<string[]>
{
    const text = await readFile(path.join(folder, recordName), "utf8").catch(() => "[]");

    try
    {
        const names: unknown = JSON.parse(text);
        return Array.isArray(names) ? names.filter((name): name is string => "string" === typeof name && isOwnName(name)) : [];
    }
    catch
    {
        return [];
    }
}

function isOwnName(name: string): boolean
{
    if (/^(sd\/apps|registry)\/[a-z0-9-]+\/[a-z0-9]+\.[a-z]+$/.test(name) || /^release\/[A-Za-z0-9_-]+\.zip$/.test(name))
        return true;

    const asset = /^sd\/apps\/[a-z0-9-]+\/((?:Assets|Resources)\/.+)$/.exec(name)?.[1];
    return undefined !== asset && (appFileName === asset || !assetNameMistake(asset, "BesideApp"));
}
