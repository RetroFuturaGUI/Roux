//Writes a disc's image piece by piece, as it can be larger than what a program should hold in memory
import { mkdir, open, rename, rm, stat, type FileHandle } from "node:fs/promises";
import path from "node:path";
import type { DiscImage } from "./DiscImage.js";

const pieceSize = 1024 * 1024;

//false when the image is there already as it should be. Else a new one takes the old one's place once it's whole
export async function writeDiscImage(file: string, image: DiscImage): Promise<boolean>
{
    if ((await stat(file).catch(() => undefined))?.size === image.size && await isSame(file, image))
        return false;

    const unfinished = file + ".part";
    await mkdir(path.dirname(file), { recursive: true });

    try
    {
        const target = await open(unfinished, "w");

        try
        {
            await target.truncate(image.size); //what no part covers stays zero
            await eachPiece(image, async (piece, place) =>
            {
                await target.write(piece, 0, piece.length, place);
                return true;
            });
        }
        finally
        {
            await target.close();
        }

        await rename(unfinished, file);
        return true;
    }
    catch (error)
    {
        await rm(unfinished, { force: true });
        throw error;
    }
}

async function isSame(file: string, image: DiscImage): Promise<boolean>
{
    const written = await open(file, "r");

    try
    {
        const found = Buffer.alloc(pieceSize);
        return await eachPiece(image, async (piece, place) => await readWhole(written, found.subarray(0, piece.length), place) && piece.equals(found.subarray(0, piece.length)));
    }
    finally
    {
        await written.close();
    }
}

//Hands on every part in pieces until one answers false, which is returned then
async function eachPiece(image: DiscImage, use: (piece: Buffer, place: number) => Promise<boolean>): Promise<boolean>
{
    const buffer = Buffer.alloc(pieceSize);

    for (const { place, contents } of image.parts)
    {
        if (contents instanceof Uint8Array)
        {
            for (let position = 0; contents.length > position; position += pieceSize)
            {
                if (!await use(Buffer.from(contents.subarray(position, position + pieceSize)), place + position))
                    return false;
            }

            continue;
        }

        const source = await open(contents.file, "r");

        try
        {
            for (let position = 0; contents.size > position; position += pieceSize)
            {
                const piece = buffer.subarray(0, Math.min(pieceSize, contents.size - position));

                if (!await readWhole(source, piece, position))
                    throw new Error(contents.file + " became shorter while the disc was written");

                if (!await use(piece, place + position))
                    return false;
            }
        }
        finally
        {
            await source.close();
        }
    }

    return true;
}

async function readWhole(file: FileHandle, target: Buffer, place: number): Promise<boolean>
{
    for (let count = 0; target.length > count;)
    {
        const { bytesRead } = await file.read(target, count, target.length - count, place + count);

        if (0 === bytesRead)
            return false;

        count += bytesRead;
    }

    return true;
}
