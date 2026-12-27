//The pictures a console's program carries. The ones the markup shows its names, converted to what its GPU reads. They lie
//in source/generated/Pictures/ under the names their files open by and are built in like the baked fonts
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { readPng, type Picture } from "../disc/PngImage.js";
import type { GenerateProblem } from "../generate/Generator.js";
import type { FileUse } from "../generate/MarkupGenerator.js";
import { gxPlatforms } from "../project/Catalog.js";
import { gxHeaderSize, gxMark, gxStampSize, gxTexture } from "./GxTexture.js";
import { readJpeg } from "./JpegImage.js";

export const embeddedPicturesFolder = "source/generated/Pictures";

//Raised whenever the same picture is converted to something else
const conversionRevision = 2;
const convertedExtension = ".gx";
const largeTotal = 6 * 1024 * 1024; //a quarter of the GameCube's memory

//A converted picture. Its place in the project and the name its file opens under
export interface EmbeddedPicture
{
    readonly file: string;
    readonly runtimeFile: string;
}

export interface EmbeddedPictures
{
    readonly byPlatform: ReadonlyMap<string, readonly EmbeddedPicture[]>;
    readonly converted: ReadonlyMap<string, Buffer>; //absolute paths with what belongs in them, only where that changed
    readonly sources: Readonly<Record<string, string>>; //The pictures by their files and the converted ones (relative to the project)
    readonly stale: readonly string[]; //absolute paths of the ones nothing names any more
    readonly problems: readonly GenerateProblem[];
}

//uses. Per platform as the files named by the markup it shows
export async function embedPictures(folder: string, uses: ReadonlyMap<string, readonly FileUse[]>): Promise<EmbeddedPictures>
{
    const problems: GenerateProblem[] = [];
    const converted = new Map<string, Buffer>();
    const byPlatform = new Map<string, readonly EmbeddedPicture[]>();
    const sources: Record<string, string> = {};
    const sizes = new Map<string, number | undefined>(); //by the name in the program. Undefined for one that can't be read
    const warn = (use: FileUse, message: string) =>
    {
        //A picture named on two consoles is one mistake
        if (!problems.some(problem => problem.file === use.markup && problem.line === use.line && problem.column === use.column && problem.message === message))
            problems.push({ file: use.markup, line: use.line, column: use.column, severity: "warning", message: message });
    };

    for (const platform of gxPlatforms)
    {
        const named = uses.get(platform) ?? [];
        const pictures = new Map<string, EmbeddedPicture>();

        for (const use of named)
        {
            if ("Svg" === use.kind)
                warn(use, "The " + platform + " doesn't show SVGs, so " + use.file + " stays out there. Name a PNG or JPEG for it in <if TargetPlatform is \"" + platform + "\"> … <endif>, and this one in the <else>!");

            if ("Texture" !== use.kind)
                continue;

            const picture = { file: embeddedPicturesFolder + "/" + use.file + convertedExtension, runtimeFile: use.file };

            if (!sizes.has(use.file))
                sizes.set(use.file, await convert(folder, use, picture, converted));

            if (undefined === sizes.get(use.file))
            {
                warn(use, use.file + " can't be converted for the " + platform + ", so it stays out there! It isn't a PNG or JPEG, seems damaged, or it's a printable JPEG (CMYK).");
                continue;
            }

            const size = await convertedSize(folder, picture, converted);

            if (use.isRepeated && size && !(isPowerOfTwo(size.width) && isPowerOfTwo(size.height)))
                warn(use, "The " + platform + " repeats only pictures whose sides are powers of two, such as 128 or 256. " + use.file + " is " + size.width + " x " + size.height + " pixels there, so it's shown once.");

            pictures.set(use.file, picture);
            sources[path.relative(folder, use.source).split(path.sep).join("/")] = picture.file;
        }

        const total = [...pictures.keys()].reduce((sum, name) => sum + (sizes.get(name) ?? 0), 0);
        const last = named.at(-1);

        if (largeTotal < total && last)
            warn(last, "The " + platform + "'s pictures take " + (total / 1024 / 1024).toFixed(1) + " MB of its memory, which holds the whole program too. Smaller ones, or fewer, leave more to the app.");

        if (0 < pictures.size)
            byPlatform.set(platform, [...pictures.values()].sort((left, right) => left.runtimeFile < right.runtimeFile ? -1 : 1));
    }

    const kept = new Set([...byPlatform.values()].flat().map(picture => path.join(folder, ...picture.file.split("/"))));
    const stale = (await convertedFiles(path.join(folder, ...embeddedPicturesFolder.split("/")))).filter(file => !kept.has(file));
    return { byPlatform: byPlatform, converted: converted, sources: sources, stale: stale, problems: problems };
}

export async function writePictures(pictures: EmbeddedPictures): Promise<string[]>
{
    for (const [file, bytes] of pictures.converted)
    {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, bytes);
    }

    for (const file of pictures.stale)
        await rm(file, { force: true });

    return [...pictures.converted.keys()];
}

//Converts a picture unless it already has been, which the stamp in the converted file tells. Returns how much memory it takes
async function convert(folder: string, use: FileUse, picture: EmbeddedPicture, converted: Map<string, Buffer>): Promise<number | undefined>
{
    const bytes = await readFile(use.source).catch(() => undefined);

    if (!bytes)
        return undefined;

    const target = path.join(folder, ...picture.file.split("/"));
    const stamp = createHash("sha256").update(String(conversionRevision)).update(bytes).digest().subarray(0, gxStampSize);
    const existing = await readFile(target).catch(() => undefined);

    if (existing && isConverted(existing) && stamp.equals(existing.subarray(16, 16 + gxStampSize)))
        return existing.length;

    const read: Picture | undefined = readPng(bytes) ?? readJpeg(bytes);

    if (!read)
        return undefined;

    const texture = gxTexture(read, stamp);
    converted.set(target, texture);
    return texture.length;
}

async function convertedSize(folder: string, picture: EmbeddedPicture, converted: ReadonlyMap<string, Buffer>): Promise<{ width: number; height: number } | undefined>
{
    const file = path.join(folder, ...picture.file.split("/"));
    const bytes = converted.get(file) ?? await readFile(file).catch(() => undefined);
    return bytes && isConverted(bytes) ? { width: bytes.readUInt16BE(4), height: bytes.readUInt16BE(6) } : undefined;
}

const isConverted = (bytes: Buffer) => gxHeaderSize < bytes.length && gxMark === bytes.toString("latin1", 0, gxMark.length);
const isPowerOfTwo = (side: number) => 0 < side && 0 === (side & (side - 1));

//Every file Roux converted. Others in the folder are someone's own and stay
async function convertedFiles(folder: string): Promise<string[]>
{
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    const files: string[] = [];

    for (const entry of entries)
    {
        const file = path.join(folder, entry.name);

        if (entry.isDirectory())
            files.push(...await convertedFiles(file));
        else if (entry.name.endsWith(convertedExtension) && isConverted(await readFile(file)))
            files.push(file);
    }

    return files;
}