//What the disc's banner needs of a PNG: its size and its pixels
import { inflateSync } from "node:zlib";

const signature = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

export interface Picture
{
    readonly width: number;
    readonly height: number;
    readonly pixels: Uint8Array; //red, green, blue and alpha of each pixel, row by row
}

//By color type: the values of one pixel, and how many bits each may have
const colorTypes: Readonly<Record<number, { readonly channels: number; readonly depths: readonly number[] }>> =
{
    0: { channels: 1, depths: [1, 2, 4, 8, 16] }, //gray
    2: { channels: 3, depths: [8, 16] }, //red, green, blue
    3: { channels: 1, depths: [1, 2, 4, 8] }, //a place in the palette
    4: { channels: 2, depths: [8, 16] }, //gray and alpha
    6: { channels: 4, depths: [8, 16] } //red, green, blue, alpha
};

//The passes of an interlaced picture. The first pixel and the steps between them, across and down
const interlacedPasses = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const;
const singlePass = [[0, 0, 1, 1]] as const;

//The picture's size, from the header chunk every PNG starts with. Undefined for a file that isn't one
export function pngSize(bytes: Uint8Array): { readonly width: number; readonly height: number } | undefined
{
    if (24 > bytes.length || !signature.every((byte, index) => byte === bytes[index]) || "IHDR" !== String.fromCharCode(...bytes.subarray(12, 16)))
        return undefined;

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
}

//Every pixel, whatever kind of PNG it is. Undefined for a file that isn't one or is damaged
export function readPng(bytes: Uint8Array): Picture | undefined
{
    const size = pngSize(bytes);

    if (!size || 33 > bytes.length || 0 === size.width || 0 === size.height)
        return undefined;

    const depth = bytes[24] ?? 0;
    const colorType = bytes[25] ?? 0;
    const type = colorTypes[colorType];
    const interlacing = bytes[28] ?? 0;

    if (!type?.depths.includes(depth) || 1 < interlacing)
        return undefined;

    const chunks = pngChunks(bytes);
    const palette = chunks.get("PLTE");

    if (3 === colorType && !palette)
        return undefined;

    const passes = 1 === interlacing ? interlacedPasses : singlePass;
    const bitsPerPixel = depth * type.channels;
    const rowBytes = (width: number) => Math.ceil(width * bitsPerPixel / 8);
    const passSize = ([left, top, across, down]: readonly [number, number, number, number]) => ({ width: Math.ceil((size.width - left) / across), height: Math.ceil((size.height - top) / down) });
    const expected = passes.map(passSize).reduce((sum, pass) => sum + (0 < pass.width ? pass.height * (1 + rowBytes(pass.width)) : 0), 0);
    let data: Uint8Array;

    try
    {
        data = inflateSync(chunks.get("IDAT") ?? new Uint8Array(), { maxOutputLength: expected + 1024 });
    }
    catch
    {
        return undefined;
    }

    if (expected > data.length)
        return undefined;

    const pixels = new Uint8Array(size.width * size.height * 4);
    const toColor = colorReader(colorType, depth, palette, chunks.get("tRNS"));
    let position = 0;

    for (const pass of passes)
    {
        const [left, top, across, down] = pass;
        const { width, height } = passSize(pass);

        if (0 >= width)
            continue;

        let above = new Uint8Array(rowBytes(width));

        for (let row = 0; height > row; ++row)
        {
            const filter = data[position] ?? 0;
            const line = data.slice(position + 1, position + 1 + above.length);
            position += 1 + above.length;

            if (!unfilter(filter, line, above, Math.max(1, bitsPerPixel >> 3)))
                return undefined;

            //The most common kind is stored as it is wanted, which matters for a big picture
            if (6 === colorType && 8 === depth && 1 === passes.length)
            {
                pixels.set(line, row * size.width * 4);
                above = line;
                continue;
            }

            for (let column = 0; width > column; ++column)
            {
                const values = Array.from({ length: type.channels }, (_, channel) => readValue(line, column * type.channels + channel, depth));
                pixels.set(toColor(values), ((top + row * down) * size.width + left + column * across) * 4);
            }

            above = line;
        }
    }

    return { ...size, pixels: pixels };
}

//The chunks by name. The picture's data may be spread over several, which belong together
function pngChunks(bytes: Uint8Array): Map<string, Uint8Array>
{
    const parts = new Map<string, Uint8Array[]>();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    for (let start = 8; bytes.length >= start + 12;)
    {
        const length = view.getUint32(start);
        const name = String.fromCharCode(...bytes.subarray(start + 4, start + 8));
        parts.set(name, [...parts.get(name) ?? [], bytes.subarray(start + 8, start + 8 + length)]);
        start += 12 + length;
    }

    return new Map([...parts].map(([name, pieces]) => [name, Buffer.concat(pieces)]));
}

//Each row is stored as its difference to the pixel before, the row above or both. False for an unknown kind
function unfilter(filter: number, line: Uint8Array, above: Uint8Array, pixelBytes: number): boolean
{
    if (4 < filter)
        return false;

    for (let index = 0; line.length > index; ++index)
    {
        const left = line[index - pixelBytes] ?? 0;
        const up = above[index] ?? 0;
        const guess = 1 === filter ? left : 2 === filter ? up : 3 === filter ? (left + up) >> 1 : 4 === filter ? nearest(left, up, above[index - pixelBytes] ?? 0) : 0;
        line[index] = (line[index] ?? 0) + guess;
    }

    return true;
}

//PNG's "Paeth": whichever of the three is closest to left + up - upLeft, in this order when they tie
function nearest(left: number, up: number, upLeft: number): number
{
    const guess = left + up - upLeft;
    const toLeft = Math.abs(guess - left);
    const toUp = Math.abs(guess - up);
    const toUpLeft = Math.abs(guess - upLeft);
    return toLeft <= toUp && toLeft <= toUpLeft ? left : toUp <= toUpLeft ? up : upLeft;
}

function readValue(line: Uint8Array, index: number, depth: number): number
{
    if (16 === depth)
        return ((line[index * 2] ?? 0) << 8) | (line[index * 2 + 1] ?? 0);

    const bit = index * depth;
    return ((line[bit >> 3] ?? 0) >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
}

//Turns one pixel's values into red, green, blue and alpha. transparency is one color without an alpha, or the palette's alphas
function colorReader(colorType: number, depth: number, palette: Uint8Array | undefined, transparency: Uint8Array | undefined): (values: number[]) => number[]
{
    const scale = (value: number) => Math.round(value * 255 / ((1 << depth) - 1));

    if (3 === colorType)
        return ([index = 0]) => [palette?.[index * 3] ?? 0, palette?.[index * 3 + 1] ?? 0, palette?.[index * 3 + 2] ?? 0, transparency?.[index] ?? 255];

    const clear = transparency ? Array.from({ length: transparency.length >> 1 }, (_, index) => readValue(transparency, index, 16)) : undefined;
    const alpha = (values: number[]) => clear && values.every((value, index) => value === clear[index]) ? 0 : 255;

    switch (colorType)
    {
        case 0:
            return values => [scale(values[0] ?? 0), scale(values[0] ?? 0), scale(values[0] ?? 0), alpha(values)];
        case 2:
            return values => [...values.map(scale), alpha(values)];
        case 4:
            return ([gray = 0, opacity = 0]) => [scale(gray), scale(gray), scale(gray), scale(opacity)];
        default:
            return values => values.map(scale);
    }
}
