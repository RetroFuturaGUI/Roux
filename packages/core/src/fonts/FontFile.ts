import { open } from "node:fs/promises";
import type { BlockCoverage, FontEmbedding, FontLicense, FontSlant } from "@retrofuturagui/roux-protocol";
import { unicodeBlocks } from "./UnicodeBlocks.js";

/*
  Reads what the Assets tab shows of a font file (OpenType or TrueType, a collection's faces too). Its names, weight,
  slant, license and the characters it draws. Only the tables it needs are read, so a large CJK font isn't loaded whole
*/

export const fontExtensions: readonly string[] = [".ttf", ".otf", ".ttc", ".otc"];

//Bytes of a font, from a file or from memory.
export type ByteSource = (offset: number, length: number) => Promise<Buffer>;

//One face of a font file, as its own tables describe it.
export interface FontFileFace
{
    faceIndex: number;
    family: string;   //the typographic family ("Segoe UI"), else the legacy one
    style: string;    //"Bold Italic"
    fullName: string; //"Segoe UI Bold Italic", what Windows registers the face by
    weight: string;   //as a CSS value: "700", "100 900" for a variable font's range
    slant: FontSlant;
    license: FontLicense;
}

interface Table
{
    offset: number;
    length: number;
}

//The licenses that allow shipping a font with a program. How a license description says the font is under one, and
//the license's own address. Merely naming a license isn't enough. Arial's description quotes the MIT license for a
//part of its Hebrew layout, under terms that forbid anything else
const bundlableLicenses: readonly (readonly [RegExp, RegExp | undefined, string])[] =
[
    [/licen[cs]ed under the (SIL )?Open Font Licen[cs]e/i, /scripts\.sil\.org\/OFL|openfontlicense\.org/i, "SIL Open Font License"],
    [/licen[cs]ed under the Apache Licen[cs]e/i, /apache\.org\/licenses/i, "Apache License"],
    [/licen[cs]ed under the Ubuntu Font Licen[cs]e/i, /font\.ubuntu\.com\/(ufl|licence)/i, "Ubuntu Font Licence"],
    [/licen[cs]ed under the MIT Licen[cs]e/i, /opensource\.org\/licenses\/MIT/i, "MIT License"],
    [/licen[cs]ed under the GUST Font Licen[cs]e/i, /gust\.org\.pl\/projects\/e-foundry\/licenses/i, "GUST Font License"],
    //DejaVu's and Vera's: the license text itself, which names no license
    [/Permission is hereby granted, free of charge, to any person obtaining a copy of the fonts accompanying this license/i, undefined, "Bitstream Vera License"]
];

//Words of a license that limits the font to the product it came with, whatever else it quotes.
const restrictions = /prohibited|\bEULA\b|end[ -]user licen[cs]e|may not be|terms of use/i;

export function fileSource(file: string): ByteSource
{
    return async (offset, length) =>
    {
        const handle = await open(file, "r");

        try
        {
            const bytes = Buffer.alloc(length);
            const { bytesRead } = await handle.read(bytes, 0, length, offset);
            return bytes.subarray(0, bytesRead);
        }
        finally
        {
            await handle.close();
        }
    };
}

export function bufferSource(buffer: Buffer): ByteSource
{
    return async (offset, length) => buffer.subarray(offset, offset + length);
}

//Every face of the file. Empty for a file that isn't a font
export async function readFontFaces(source: ByteSource): Promise<FontFileFace[]>
{
    const faces: FontFileFace[] = [];
    const offsets = await faceOffsets(source);

    for (const [faceIndex, offset] of offsets.entries())
    {
        const face = await readFace(source, offset, faceIndex);

        if (face)
            faces.push(face);
    }

    return faces;
}

//The code points the face draws, as ranges of first and last
export async function readCodePoints(source: ByteSource, faceIndex: number): Promise<[number, number][]>
{
    const offset = (await faceOffsets(source))[faceIndex];

    if (undefined === offset)
        return [];

    const cmap = (await readTables(source, offset)).get("cmap");
    return cmap ? codePointRanges(await source(cmap.offset, cmap.length)) : [];
}

//How much of each Unicode block the ranges draw, for the blocks they reach at all
export function blockCoverage(ranges: readonly (readonly [number, number])[]): BlockCoverage[]
{
    const coverage: BlockCoverage[] = [];

    for (const block of unicodeBlocks)
    {
        if (0 === block.drawable)
            continue;

        let covered = 0;

        for (const [first, last] of ranges)
            covered += Math.max(0, Math.min(last, block.last) - Math.max(first, block.first) + 1);

        if (0 < covered)
            coverage.push({ block: block.name, covered: Math.min(covered, block.drawable), drawable: block.drawable });
    }

    return coverage;
}

//One face of a collection as a font file of its own, since a page's FontFace takes no face index. A file with one face comes back as it is
export async function singleFace(source: ByteSource, faceIndex: number): Promise<Buffer | undefined>
{
    const offsets = await faceOffsets(source);
    const offset = offsets[faceIndex];

    if (undefined === offset)
        return undefined;

    const header = await source(offset, 12);
    const tables = await readTables(source, offset);
    const tags = [...tables.keys()];
    let position = 12 + 16 * tags.length;
    const records = Buffer.alloc(position);
    header.copy(records, 0, 0, 12);
    const bodies: Buffer[] = [];

    for (const [index, tag] of tags.entries())
    {
        const table = tables.get(tag) as Table;
        const body = await source(table.offset, table.length);
        const padded = Buffer.alloc((body.length + 3) & ~3);
        body.copy(padded);
        const record = 12 + 16 * index;
        records.write(tag, record, 4, "latin1");
        records.writeUInt32BE(0, record + 4); //no checksum: a page doesn't check them
        records.writeUInt32BE(position, record + 8);
        records.writeUInt32BE(body.length, record + 12);
        bodies.push(padded);
        position += padded.length;
    }

    return Buffer.concat([records, ...bodies]);
}

//The CSS weight of an OS/2 weight class, to the nearest hundred as the library takes it. Some old fonts count 1 to 9
export function cssWeight(weightClass: number): number
{
    const weight = 10 > weightClass ? weightClass * 100 : weightClass;
    return Math.min(900, Math.max(100, Math.round(weight / 100) * 100));
}

//The bundlable license a font's description and license address name, "" for none or for terms that restrict it
export function recognizedLicense(description: string, url: string): string
{
    if (restrictions.test(description))
        return "";

    return bundlableLicenses.find(([statement, address]) => statement.test(description) || (!!address && !!url && address.test(url)))?.[2] ?? "";
}

async function faceOffsets(source: ByteSource): Promise<number[]>
{
    const header = await source(0, 12);

    if (12 > header.length)
        return [];

    const tag = header.toString("latin1", 0, 4);

    if ("ttcf" !== tag)
        return [0x00010000, 0x4F54544F, 0x74727565].includes(header.readUInt32BE(0)) ? [0] : []; //TrueType, "OTTO", "true"

    const count = Math.min(header.readUInt32BE(8), 4096);
    const offsets = await source(12, 4 * count);
    return Array.from({ length: Math.floor(offsets.length / 4) }, (_, index) => offsets.readUInt32BE(4 * index));
}

async function readTables(source: ByteSource, faceOffset: number): Promise<Map<string, Table>>
{
    const header = await source(faceOffset, 12);
    const tables = new Map<string, Table>();

    if (12 > header.length)
        return tables;

    const count = header.readUInt16BE(4);
    const records = await source(faceOffset + 12, 16 * count);

    for (let record = 0; record + 16 <= records.length; record += 16)
        tables.set(records.toString("latin1", record, record + 4), { offset: records.readUInt32BE(record + 8), length: records.readUInt32BE(record + 12) });

    return tables;
}

async function readFace(source: ByteSource, faceOffset: number, faceIndex: number): Promise<FontFileFace | undefined>
{
    const tables = await readTables(source, faceOffset);
    const read = async (tag: string) =>
    {
        const table = tables.get(tag);
        return table ? source(table.offset, table.length) : Buffer.alloc(0);
    };

    const name = await read("name");

    if (6 > name.length)
        return undefined;

    const names = (id: number) => readName(name, id);
    const os2 = await read("OS/2");
    const head = await read("head");
    const fvar = await read("fvar");

    const family = names(16) || names(1);
    const style = names(17) || names(2) || "Regular";
    const weightClass = 6 <= os2.length ? os2.readUInt16BE(4) : 400;
    const weightRange = variableWeights(fvar);
    const selection = 64 <= os2.length ? os2.readUInt16BE(62) : 0;
    const macStyle = 46 <= head.length ? head.readUInt16BE(44) : 0;
    const slant: FontSlant = 0 !== (selection & 0x0001) || 0 !== (macStyle & 0x0002) ? "italic" : 0 !== (selection & 0x0200) ? "oblique" : "normal";

    if (!family)
        return undefined;

    const description = names(13);
    const url = names(14);
    const license = recognizedLicense(description, url);

    return {
        faceIndex: faceIndex,
        family: family,
        style: style,
        fullName: names(4) || family + " " + style,
        weight: weightRange ? weightRange.join(" ") : String(cssWeight(weightClass)),
        slant: slant,
        license:
        {
            name: license,
            isBundlable: "" !== license,
            description: description,
            url: url,
            vendor: names(8),
            designer: names(9),
            copyright: names(0),
            trademark: names(7),
            embedding: embedding(10 <= os2.length ? os2.readUInt16BE(8) : 0)
        }
    };
}

//A variable font's weight axis as [lightest, boldest], undefined for a font without one
function variableWeights(fvar: Buffer): [number, number] | undefined
{
    if (16 > fvar.length)
        return undefined;

    const axesOffset = fvar.readUInt16BE(4);
    const axisCount = fvar.readUInt16BE(8);
    const axisSize = fvar.readUInt16BE(10);

    for (let axis = 0; axis < axisCount; ++axis)
    {
        const offset = axesOffset + axis * axisSize;

        if (offset + 20 > fvar.length || "wght" !== fvar.toString("latin1", offset, offset + 4))
            continue;

        const lightest = Math.round(fvar.readInt32BE(offset + 4) / 65536);
        const boldest = Math.round(fvar.readInt32BE(offset + 12) / 65536);
        return lightest === boldest ? undefined : [lightest, boldest];
    }

    return undefined;
}

//OS/2's fsType. What the vendor lets documents embed. Restricted forbids embedding at all
function embedding(fsType: number): FontEmbedding
{
    if (0 !== (fsType & 0x0002) && 0 === (fsType & 0x000C))
        return "restricted";

    if (0 !== (fsType & 0x0004))
        return "preview";

    return 0 !== (fsType & 0x0008) ? "editable" : "installable";
}

//The name with the id, in US English if the font has it, else in its first Windows language, else its Mac name
function readName(table: Buffer, wantedId: number): string
{
    const count = table.readUInt16BE(2);
    const strings = table.readUInt16BE(4);
    let english = "";
    let otherWindows = "";
    let mac = "";

    for (let index = 0; index < count; ++index)
    {
        const record = 6 + 12 * index;

        if (record + 12 > table.length)
            break;

        const platform = table.readUInt16BE(record);
        const encoding = table.readUInt16BE(record + 2);
        const language = table.readUInt16BE(record + 4);
        const id = table.readUInt16BE(record + 6);
        const length = table.readUInt16BE(record + 8);
        const start = strings + table.readUInt16BE(record + 10);

        if (wantedId !== id || start + length > table.length)
            continue;

        if (3 === platform && (1 === encoding || 10 === encoding))
        {
            const text = Buffer.from(table.subarray(start, start + (length & ~1))).swap16().toString("utf16le");

            if (0x0409 === language)
                english = text;
            else if (!otherWindows)
                otherWindows = text;
        }
        else if (1 === platform && 0 === encoding && !mac)
        {
            mac = table.toString("latin1", start, start + length);
        }
    }

    return (english || otherWindows || mac).trim();
}

//The cmap table's best Unicode subtable as ranges. A full one (format 12) before a 16-bit one (format 4)
function codePointRanges(cmap: Buffer): [number, number][]
{
    if (4 > cmap.length)
        return [];

    const count = cmap.readUInt16BE(2);
    const subtables: { platform: number; encoding: number; offset: number }[] = [];

    for (let index = 0; index < count && 4 + 8 * index + 8 <= cmap.length; ++index)
    {
        const record = 4 + 8 * index;
        subtables.push({ platform: cmap.readUInt16BE(record), encoding: cmap.readUInt16BE(record + 2), offset: cmap.readUInt32BE(record + 4) });
    }

    const format = (offset: number) => offset + 2 <= cmap.length ? cmap.readUInt16BE(offset) : -1;
    const isUnicode = (subtable: { platform: number; encoding: number }) => 0 === subtable.platform || (3 === subtable.platform && (1 === subtable.encoding || 10 === subtable.encoding));
    const full = subtables.find(subtable => isUnicode(subtable) && 12 === format(subtable.offset));
    const basic = subtables.find(subtable => isUnicode(subtable) && 4 === format(subtable.offset));
    const symbol = subtables.find(subtable => 3 === subtable.platform && 0 === subtable.encoding && 4 === format(subtable.offset));

    if (full)
        return mergeRanges(format12Ranges(cmap, full.offset));

    const chosen = basic ?? symbol;
    return chosen ? mergeRanges(format4Ranges(cmap, chosen.offset)) : [];
}

function format12Ranges(cmap: Buffer, offset: number): [number, number][]
{
    const ranges: [number, number][] = [];
    const groups = offset + 16 <= cmap.length ? cmap.readUInt32BE(offset + 12) : 0;

    for (let group = 0; group < groups; ++group)
    {
        const record = offset + 16 + 12 * group;

        if (record + 12 > cmap.length)
            break;

        const first = cmap.readUInt32BE(record);
        const last = cmap.readUInt32BE(record + 4);
        const glyph = cmap.readUInt32BE(record + 8);
        const start = 0 === glyph ? first + 1 : first; //glyph 0 is the missing-character box

        if (start <= last)
            ranges.push([start, last]);
    }

    return ranges;
}

//Format 4's segments, each code point checked, since a segment may map some of its characters to the missing glyph
function format4Ranges(cmap: Buffer, offset: number): [number, number][]
{
    const ranges: [number, number][] = [];

    if (offset + 14 > cmap.length)
        return ranges;

    const segments = cmap.readUInt16BE(offset + 6) / 2;
    const ends = offset + 14;
    const starts = ends + 2 * segments + 2;
    const deltas = starts + 2 * segments;
    const rangeOffsets = deltas + 2 * segments;

    if (rangeOffsets + 2 * segments > cmap.length)
        return ranges;

    for (let segment = 0; segment < segments; ++segment)
    {
        const end = cmap.readUInt16BE(ends + 2 * segment);
        const start = cmap.readUInt16BE(starts + 2 * segment);
        const delta = cmap.readUInt16BE(deltas + 2 * segment);
        const rangeOffsetPlace = rangeOffsets + 2 * segment;
        const rangeOffset = cmap.readUInt16BE(rangeOffsetPlace);

        for (let codePoint = start; codePoint <= end && 0xFFFF !== codePoint; ++codePoint)
        {
            let glyph: number;

            if (0 === rangeOffset)
                glyph = (codePoint + delta) & 0xFFFF;
            else
            {
                const place = rangeOffsetPlace + rangeOffset + 2 * (codePoint - start);
                glyph = place + 2 <= cmap.length ? cmap.readUInt16BE(place) : 0;
                glyph = 0 === glyph ? 0 : (glyph + delta) & 0xFFFF;
            }

            if (0 === glyph)
                continue;

            const last = ranges[ranges.length - 1];

            if (last && last[1] + 1 === codePoint)
                last[1] = codePoint;
            else
                ranges.push([codePoint, codePoint]);
        }
    }

    return ranges;
}

function mergeRanges(ranges: [number, number][]): [number, number][]
{
    const merged: [number, number][] = [];

    for (const range of ranges.sort((first, second) => first[0] - second[0]))
    {
        const last = merged[merged.length - 1];

        if (last && range[0] <= last[1] + 1)
            last[1] = Math.max(last[1], range[1]);
        else
            merged.push([range[0], range[1]]);
    }

    return merged;
}