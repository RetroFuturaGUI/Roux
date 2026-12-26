//The disc image of a built project, beside its program (.bechaml/Plan.md 3.4). Build and Run make it, and roux disc for builds made without Roux
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { OutputNote, ProjectValues } from "@retrofuturagui/roux-protocol";
import { discPlatforms } from "../project/Catalog.js";
import { makeBanner } from "./Banner.js";
import { readBannerPicture } from "./BannerChecks.js";
import { consoleOf, discNotes } from "./DiscChecks.js";
import { makeDiscImage } from "./DiscImage.js";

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

    const picture = banner?.image ? (await readBannerPicture(projectFolder, banner.image)).picture : undefined;
    const made = makeDiscImage({ disc: disc, title: values.name, program: program, apploader: apploader, banner: makeBanner(banner, consoleOf(disc), picture, values.name, values.authors) });

    if ("problem" in made)
        return failed(made.problem);

    //One that's the same stays, so its time tells when it last changed
    if ((await stat(file).catch(() => undefined))?.size === made.image.length && made.image.equals(await readFile(file)))
        return { file: file, isWritten: false, notes: notes, problem: "" };

    try
    {
        await writeFile(file, made.image);
    }
    catch (error)
    {
        return failed("Can't write " + file + ". Is it still open in Dolphin? (" + (error instanceof Error ? error.message : String(error)) + ")");
    }

    return { file: file, isWritten: true, notes: notes, problem: "" };
}
