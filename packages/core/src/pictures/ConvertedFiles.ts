//What Roux converts for a console's program. The files, by platform and by what they were made from
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { GenerateProblem } from "../generate/Generator.js";

export const convertedExtension = ".gx";
export const plgnExtension = ".plgn"; //of a model

//A converted file. Its place in the project and the name it opens under in the program
export interface ConvertedFile
{
    readonly file: string;
    readonly runtimeFile: string;
}

export interface ConvertedFiles
{
    readonly byPlatform: ReadonlyMap<string, readonly ConvertedFile[]>;
    readonly converted: ReadonlyMap<string, Buffer>; //absolute paths with what belongs in them, only where that changed
    readonly sources: Readonly<Record<string, string>>; //what they were made from, with the converted file (relative to the project), or "" for one that couldn't be converted.
    readonly stale: readonly string[]; //absolute paths of the ones nothing names any more
    readonly sizes: ReadonlyMap<string, number>; //by platform, how many bytes of its memory they take
    readonly problems: readonly GenerateProblem[];
}

export async function writeConverted(files: ConvertedFiles): Promise<string[]>
{
    for (const [file, bytes] of files.converted)
    {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, bytes);
    }

    for (const file of files.stale)
        await rm(file, { force: true });

    return [...files.converted.keys()];
}

//What a converted file remembers of the one it was made from. purpose tells different ways to convert the same file apart
export function stampOf(purpose: string, bytes: Uint8Array, size: number): Buffer
{
    return createHash("sha256").update(purpose).update(bytes).digest().subarray(0, size);
}

//The converted files in the folder that none of the platforms needs. Others in there are someone's own and stay
export async function staleConverted(folder: string, generatedFolder: string, byPlatform: ReadonlyMap<string, readonly ConvertedFile[]>, isConverted: (bytes: Buffer) => boolean): Promise<string[]>
{
    const kept = new Set([...byPlatform.values()].flat().map(converted => path.join(folder, ...converted.file.split("/"))));
    return (await convertedIn(path.join(folder, ...generatedFolder.split("/")), isConverted)).filter(file => !kept.has(file));
}

async function convertedIn(folder: string, isConverted: (bytes: Buffer) => boolean): Promise<string[]>
{
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    const files: string[] = [];

    for (const entry of entries)
    {
        const file = path.join(folder, entry.name);

        if (entry.isDirectory())
            files.push(...await convertedIn(file, isConverted));
        else if ([convertedExtension, plgnExtension].includes(path.extname(entry.name)) && isConverted(await readFile(file)))
            files.push(file);
    }

    return files;
}