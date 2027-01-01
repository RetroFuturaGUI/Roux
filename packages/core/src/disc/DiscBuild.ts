//The disc image of a built project, beside its program (.bechaml/Plan.md 3.4). Build and Run make it, and roux disc for builds made without Roux
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { OutputNote, ProjectValues } from "@retrofuturagui/roux-protocol";
import { besideFiles } from "../build/BesideFiles.js";
import { discPlatforms } from "../project/Catalog.js";
import { makeBanner } from "./Banner.js";
import { readBannerPicture } from "./BannerChecks.js";
import { consoleOf, discNotes } from "./DiscChecks.js";
import { makeDiscImage, makeFilesImage } from "./DiscImage.js";
import { writeDiscImage } from "./DiscWriter.js";

export interface DiscBuild
{
    readonly file: string; //the image, whether or not it could be made
    readonly isWritten: boolean; //false when it already was as it should be
    readonly notes: readonly OutputNote[];
    readonly problem: string; //why there's no image, else empty
}

export function makesDiscImage(values: ProjectValues | undefined, platform: string): boolean
{
    return discPlatforms.includes(platform) && true === values?.platforms.includes(platform) && "DiscImage" === values.platformSettings[platform]?.output;
}

export function discImageFile(buildFolder: string, values: ProjectValues): string
{
    return path.join(buildFolder, values.name + ".iso");
}

//Puts the program the build made on a disc with the project's settings
export async function buildDiscImage(projectFolder: string, buildFolder: string, values: ProjectValues, platform: string): Promise<DiscBuild>
{
    const file = discImageFile(buildFolder, values);
    const { disc, banner } = values.platformSettings[platform] ?? {};
    const notes = await discNotes(disc, banner, projectFolder, values.name, values.authors);
    const failed = (problem: string): DiscBuild => ({ file: file, isWritten: false, notes: notes, problem: problem });

    if (!disc || notes.some(note => "error" === note.severity))
        return failed("The disc's settings in Project.bechaml have errors.");

    const program = await readFile(path.join(buildFolder, values.name + ".dol")).catch(() => undefined);

    if (!program)
        return failed("There's no " + values.name + ".dol in " + buildFolder + ": build the project first.");

    const apploader = await readFile(path.join(buildFolder, "Apploader.img")).catch(() => undefined);

    if (!apploader)
        return failed("There's no Apploader.img in " + buildFolder + ", which starts the program from a disc: run Generate, then build again.");

    const beside = await besideFiles(buildFolder, values.name);

    if (beside.problem)
        return failed(beside.problem);

    const picture = banner?.image ? (await readBannerPicture(projectFolder, banner.image)).picture : undefined;
    const made = makeDiscImage({ disc: disc, title: values.name, program: program, apploader: apploader, banner: makeBanner(banner, consoleOf(disc), picture, values.name, values.authors), files: beside.files });

    if ("problem" in made)
        return failed(made.problem);

    try
    {
        return { file: file, isWritten: await writeDiscImage(file, made.image), notes: notes, problem: "" };
    }
    catch (error)
    {
        return failed("Can't write " + file + ". Is it still open in Dolphin? (" + (error instanceof Error ? error.message : String(error)) + ")");
    }
}

//The disc Dolphin gets with a program it starts by itself, as it has no SD card for the GameCube. file is undefined when the program has no files beside it
export async function buildFilesDisc(buildFolder: string, name: string, file: string): Promise<{ readonly file?: string; readonly problem: string }>
{
    const beside = await besideFiles(buildFolder, name);

    if (beside.problem || 0 === beside.files.length)
        return { problem: beside.problem };

    const made = makeFilesImage(name, beside.files);

    if ("problem" in made)
        return { problem: made.problem };

    try
    {
        await writeDiscImage(file, made.image);
        return { file: file, problem: "" };
    }
    catch (error)
    {
        return { problem: "Can't write " + file + ". Is it still open in Dolphin? (" + (error instanceof Error ? error.message : String(error)) + ")" };
    }
}
