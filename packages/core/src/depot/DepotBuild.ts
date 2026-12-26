//The Dolphin Depot package of a built project, beside its program (.bechaml/Plan.md 3.5). Build makes it, and roux package for builds made without Roux
import { readFile, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import type { OutputNote, ProjectValues } from "@retrofuturagui/roux-protocol";
import { writeChangedFile } from "../build/ChangedFile.js";
import { configuredBuildType } from "../build/Toolset.js";
import { makeBanner } from "../disc/Banner.js";
import { readBannerPicture } from "../disc/BannerChecks.js";
import { discPlatforms } from "../project/Catalog.js";
import { depotEntry, depotNotes } from "./DepotChecks.js";
import { fontNotes, type FindLicense } from "./FontNotes.js";
import { installFolder, makeManifest } from "./Manifest.js";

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

    const entry = depotEntry(depot, banner, values);
    const picture = banner?.image ? await readBannerPicture(projectFolder, banner.image) : undefined;
    const openingBanner = makeBanner(banner, "America", picture?.picture, values.name, values.authors);
    const card = "sd/" + installFolder(entry.slug) + "/";
    const registry = "registry/" + entry.slug + "/";

    const files = new Map<string, Buffer>(
    [
        [card + "default.dol", program],
        [card + "opening.bnr", openingBanner],
        [registry + "manifest.json", Buffer.from(makeManifest(depot, entry, programName))],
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

        for (const [name, contents] of files)
        {
            if (await writeChangedFile(path.join(folder, name), contents))
                written.push(name);
        }

        removed = await removeOldFiles(folder, files);
        await writeChangedFile(path.join(folder, recordName), Buffer.from(JSON.stringify([...files.keys()], null, 4) + "\n"));
    }
    catch (error)
    {
        return failed("Can't write the package in " + folder + ": " + (error instanceof Error ? error.message : String(error)));
    }

    const nextStep = "Roux uploads nothing. Try " + card + " on a GameCube, attach " + programName + " to a release of " + depot.repository + " on " + depot.host
        + ", then open a pull request with " + registry + " at https://github.com/DolphinDepot/registry. A later version only needs a new release.";

    return { folder: folder, written: written, removed: removed, notes: notes, nextStep: nextStep, problem: "" };
}

//Removes what the last package had and this one doesn't, such as a screenshot or everything under another slug
async function removeOldFiles(folder: string, files: ReadonlyMap<string, Buffer>): Promise<string[]>
{
    const removed: string[] = [];

    for (const name of await recordedFiles(folder))
    {
        if (files.has(name))
            continue;

        const file = path.join(folder, name);
        await rm(file, { force: true });
        removed.push(name);

        //Stays when anything else is in it
        await rmdir(path.dirname(file)).catch(() => undefined);
    }

    return removed;
}

//None when there's no record or it's damaged. Only names Roux could have written count, so nothing outside the package is ever removed
async function recordedFiles(folder: string): Promise<string[]>
{
    const text = await readFile(path.join(folder, recordName), "utf8").catch(() => "[]");

    try
    {
        const names: unknown = JSON.parse(text);
        return Array.isArray(names) ? names.filter((name): name is string => "string" === typeof name && /^(sd\/apps|registry)\/[a-z0-9-]+\/[a-z0-9]+\.[a-z]+$/.test(name)) : [];
    }
    catch
    {
        return [];
    }
}
