//The pictures a console's app carries, in its program or beside it. The ones the markup shows its names, and those of <ExtraAssets>,
//converted to what its GPU reads. They lie in source/generated/Pictures/ under the names their files open by
import { readFile } from "node:fs/promises";
import path from "node:path";
import { readPng, type Picture } from "../disc/PngImage.js";
import type { GenerateProblem } from "../generate/Generator.js";
import type { FileUse } from "../generate/MarkupGenerator.js";
import { gxPlatforms } from "../project/Catalog.js";
import { convertedExtension, staleConverted, stampOf, type ConvertedFile, type ConvertedFiles } from "./ConvertedFiles.js";
import { gxHeaderSize, gxMark, gxModelTexture, gxStampSize, gxTexture } from "./GxTexture.js";
import { readJpeg } from "./JpegImage.js";

export const embeddedPicturesFolder = "source/generated/Pictures";

//Raised whenever the same picture is converted to something else
const conversionRevision = 2;
const largeTotal = 6 * 1024 * 1024; //a quarter of the GameCube's memory

//uses. Per platform as the files named by the markup it shows. programSizes. The memory the models take there already, only for the
//platforms whose program carries the files
export async function embedPictures(folder: string, uses: ReadonlyMap<string, readonly FileUse[]>, programSizes: ReadonlyMap<string, number>): Promise<ConvertedFiles>
{
    const problems: GenerateProblem[] = [];
    const converted = new Map<string, Buffer>();
    const byPlatform = new Map<string, readonly ConvertedFile[]>();
    const sources: Record<string, string> = {};
    const totals = new Map<string, number>();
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
        const pictures = new Map<string, ConvertedFile>();

        for (const use of named)
        {
            if ("Svg" === use.kind)
                warn(use, "The " + platform + " doesn't show SVGs, so " + use.file + " stays out there. Name a PNG or JPEG for it in <if TargetPlatform is \"" + platform + "\"> … <endif>, and this one in the <else>!");

            if ("Texture" !== use.kind)
                continue;

            const picture = { file: embeddedPicturesFolder + "/" + use.file + convertedExtension, runtimeFile: use.file };

            if (!sizes.has(use.file))
                sizes.set(use.file, await convert(folder, use.source, picture, converted));

            if (undefined === sizes.get(use.file))
            {
                warn(use, use.file + " can't be converted for the " + platform + ", so it stays out there! It isn't a PNG or JPEG, seems damaged, or it's a printable JPEG (CMYK).");
                sources[path.relative(folder, use.source).split(path.sep).join("/")] = ""; //so Generate notices when it's repaired.
                continue;
            }

            const size = await convertedSize(folder, picture, converted);

            if (use.isRepeated && size && !(isPowerOfTwo(size.width) && isPowerOfTwo(size.height)))
                warn(use, "The " + platform + " repeats only pictures whose sides are powers of two, such as 128 or 256. " + use.file + " is " + size.width + " x " + size.height + " pixels there, so it's shown once.");

            pictures.set(use.file, picture);
            sources[path.relative(folder, use.source).split(path.sep).join("/")] = picture.file;
        }

        const total = [...pictures.keys()].reduce((sum, name) => sum + (sizes.get(name) ?? 0), 0);
        const wholeTotal = total + (programSizes.get(platform) ?? 0);
        const last = named.at(-1);
        totals.set(platform, total);

        if (programSizes.has(platform) && largeTotal < wholeTotal && last)
            warn(last, "The " + platform + "'s pictures " + (total < wholeTotal ? "and models " : "") + "take " + (wholeTotal / 1024 / 1024).toFixed(1) + " MB of its memory, which holds the whole program too. Smaller ones, or fewer, leave more to the app.");

        if (0 < pictures.size)
            byPlatform.set(platform, [...pictures.values()].sort((left, right) => left.runtimeFile < right.runtimeFile ? -1 : 1));
    }

    const stale = await staleConverted(folder, embeddedPicturesFolder, byPlatform, isConverted);
    return { byPlatform: byPlatform, converted: converted, sources: sources, stale: stale, sizes: totals, problems: problems };
}

//Converts a picture unless it already has been, which the stamp in the converted file tells. Returns how much memory it takes,
//undefined for one that can't be read.
//isForModel. With smaller copies and sides that repeat
export async function convert(folder: string, picture: string, target: ConvertedFile, converted: Map<string, Buffer>, isForModel = false): Promise<number | undefined>
{
    const bytes = await readFile(picture).catch(() => undefined);

    if (!bytes)
        return undefined;

    const file = path.join(folder, ...target.file.split("/"));
    const stamp = stampOf(conversionRevision + (isForModel ? " model" : ""), bytes, gxStampSize);
    const existing = await readFile(file).catch(() => undefined);

    if (existing && isConverted(existing) && stamp.equals(existing.subarray(16, 16 + gxStampSize)))
        return existing.length;

    const read: Picture | undefined = readPng(bytes) ?? readJpeg(bytes);

    if (!read)
        return undefined;

    const texture = isForModel ? gxModelTexture(read, stamp) : gxTexture(read, stamp);
    converted.set(file, texture);
    return texture.length;
}

async function convertedSize(folder: string, picture: ConvertedFile, converted: ReadonlyMap<string, Buffer>): Promise<{ width: number; height: number } | undefined>
{
    const file = path.join(folder, ...picture.file.split("/"));
    const bytes = converted.get(file) ?? await readFile(file).catch(() => undefined);
    return bytes && isConverted(bytes) ? { width: bytes.readUInt16BE(4), height: bytes.readUInt16BE(6) } : undefined;
}

export const isConverted = (bytes: Buffer) => gxHeaderSize < bytes.length && gxMark === bytes.toString("latin1", 0, gxMark.length);
const isPowerOfTwo = (side: number) => 0 < side && 0 === (side & (side - 1));