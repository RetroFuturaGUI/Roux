//The .zip a package's release holds when the app has files beside it. It works piece by piece, as the files can be larger
//than what a program should hold in memory. Every entry has the same date, so the same files always make the same .zip
import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32, createDeflateRaw } from "node:zlib";
import type { DiscFile } from "../disc/DiscImage.js";

interface Entry
{
    readonly name: Buffer;
    readonly sum: number; //CRC-32 of the contents
    readonly size: number;
    readonly packedSize: number;
    readonly place: number; //of its header in the .zip
}

const fileHeaderSize = 30;
const listHeaderSize = 46;
const endSize = 22;
const fileMark = 0x04034B50;
const listMark = 0x02014B50;
const endMark = 0x06054B50;
const version = 20; //2.0, the first one with folders and Deflate
const deflate = 8;
const date = 0x21; //1980-01-01, the earliest there is
const largestSize = 0xFFFFFFFF; //beyond it a .zip needs another format
const mostEntries = 0xFFFF;

//false when the .zip is there already with the same files. Else a new one takes the old one's place once it's whole
export async function writeReleaseZip(file: string, files: readonly DiscFile[]): Promise<boolean>
{
    const entries: Entry[] = [];

    for (const { name, contents } of files)
        entries.push({ name: Buffer.from(name), ...await measure(contents), packedSize: 0, place: 0 });

    //Packed contents are rarely larger than before, and then by a few bytes in 16 KB
    const size = entries.reduce((sum, entry) => sum + 1.001 * entry.size + 1024, 0);

    if (largestSize < size || mostEntries < entries.length)
        throw new Error("a .zip holds 4 GB and " + mostEntries + " files at most");

    if ((await readList(file))?.equals(fileList(entries)))
        return false;

    const unfinished = file + ".part";
    await mkdir(path.dirname(file), { recursive: true });

    try
    {
        const target = await open(unfinished, "w");

        try
        {
            let place = 0;
            const write = async (bytes: Uint8Array) =>
            {
                await target.write(bytes, 0, bytes.length, place);
                place += bytes.length;
            };

            for (const [index, { contents }] of files.entries())
            {
                const entry = entries[index] as Entry;
                const start = place;
                place += fileHeaderSize + entry.name.length; //the packed size in the header is known afterwards

                let sum = 0;
                const summed = async function*()
                {
                    for await (const piece of pieces(contents))
                    {
                        sum = crc32(piece, sum);
                        yield piece;
                    }
                };

                await pipeline(Readable.from(summed()), createDeflateRaw({ level: 9 }), async packed =>
                {
                    for await (const piece of packed as AsyncIterable<Buffer>)
                        await write(piece);
                });

                if (entry.sum !== sum)
                    throw new Error(files[index]?.name + " changed while it was packed");

                const done = { ...entry, packedSize: place - start - fileHeaderSize - entry.name.length, place: start };
                const header = fileHeader(done);
                await target.write(header, 0, header.length, start);
                entries[index] = done;
            }

            const listPlace = place;
            const list = fileList(entries);
            await write(list);
            await write(endOfZip(entries.length, list.length, listPlace));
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

async function* pieces(contents: DiscFile["contents"]): AsyncGenerator<Buffer>
{
    if (contents instanceof Uint8Array)
        yield Buffer.from(contents);
    else
        yield* createReadStream(contents.file) as AsyncIterable<Buffer>;
}

async function measure(contents: DiscFile["contents"]): Promise<{ sum: number; size: number }>
{
    let sum = 0;
    let size = 0;

    for await (const piece of pieces(contents))
    {
        sum = crc32(piece, sum);
        size += piece.length;
    }

    return { sum: sum, size: size };
}

function fileHeader(entry: Entry): Buffer
{
    const header = Buffer.alloc(fileHeaderSize);
    header.writeUInt32LE(fileMark, 0);
    writeCommon(header, entry, 4);
    return Buffer.concat([header, entry.name]);
}

//The list at a .zip's end, which programs look files up in
function fileList(entries: readonly Entry[]): Buffer
{
    return Buffer.concat(entries.flatMap(entry =>
    {
        const header = Buffer.alloc(listHeaderSize);
        header.writeUInt32LE(listMark, 0);
        header.writeUInt16LE(version, 4);
        writeCommon(header, entry, 6);
        header.writeUInt32LE(entry.place, 42);
        return [header, entry.name];
    }));
}

//What a file's header and its entry in the list have in common
function writeCommon(header: Buffer, entry: Entry, place: number): void
{
    header.writeUInt16LE(version, place);
    header.writeUInt16LE(deflate, place + 4);
    header.writeUInt16LE(date, place + 8);
    header.writeUInt32LE(entry.sum, place + 10);
    header.writeUInt32LE(entry.packedSize, place + 14);
    header.writeUInt32LE(entry.size, place + 18);
    header.writeUInt16LE(entry.name.length, place + 22);
}

function endOfZip(count: number, listSize: number, listPlace: number): Buffer
{
    const end = Buffer.alloc(endSize);
    end.writeUInt32LE(endMark, 0);
    end.writeUInt16LE(count, 8);
    end.writeUInt16LE(count, 10);
    end.writeUInt32LE(listSize, 12);
    end.writeUInt32LE(listPlace, 16);
    return end;
}

//The list of the .zip that's there, without what's only known after packing. undefined when there's none Roux wrote whole
async function readList(file: string): Promise<Buffer | undefined>
{
    const source = await open(file, "r").catch(() => undefined);

    if (!source)
        return undefined;

    try
    {
        const { size } = await source.stat();
        const end = Buffer.alloc(endSize);

        if (endSize > size || endSize !== (await source.read(end, 0, endSize, size - endSize)).bytesRead || endMark !== end.readUInt32LE(0))
            return undefined;

        const listSize = end.readUInt32LE(12);
        const listPlace = end.readUInt32LE(16);

        if (size !== listPlace + listSize + endSize)
            return undefined;

        const list = Buffer.alloc(listSize);

        if (listSize !== (await source.read(list, 0, listSize, listPlace)).bytesRead)
            return undefined;

        for (let place = 0; list.length >= place + listHeaderSize; place += listHeaderSize + list.readUInt16LE(place + 28))
        {
            list.fill(0, place + 20, place + 24);
            list.fill(0, place + 42, place + 46);
        }

        return list;
    }
    finally
    {
        await source.close();
    }
}
