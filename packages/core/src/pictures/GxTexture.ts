//Pictures as the GameCube's and Wii's GPU reads them with a header RetroFuturaGUI knows them by (Libogc/GxDraw)
import type { Picture } from "../disc/PngImage.js";

//GX's numbers of the formats used
export const gxFormats = { I8: 1, RGB565: 4, RGB5A3: 5, CMPR: 14 } as const;
export type GxFormat = keyof typeof gxFormats;

//Starts every file. "RFGX", width and height (16 bits each), how many smaller copies follow (8 bits), the format (24 bits), the size before it was scaled down (16 bits each), then a stamp of what it was made from
//32 bytes, so the pixels after it lie where GX wants them
export const gxMark = "RFGX";
export const gxHeaderSize = 32;
export const gxStampSize = 16;
export const gxMaximumSide = 1024;
export const gxMaximumModelSide = 512; //enough for a model on a television and a quarter of the memory
const largestUncompressed = 256; //the side up to which an opaque picture keeps its own colors

//How many pixels one of GX's blocks spans. A block is 32 bytes
const blockSides: Readonly<Record<GxFormat, readonly [number, number]>> = { I8: [8, 4], RGB565: [4, 4], RGB5A3: [4, 4], CMPR: [8, 8] };

//Gray for a picture in grays without alpha, such as a mask. See-through pixels need RGB5A3. A big opaque one is compressed
export function gxFormatFor(picture: Picture): GxFormat
{
    let isGray = true;

    for (let at = 0; picture.pixels.length > at; at += 4)
    {
        if (255 !== picture.pixels[at + 3])
            return "RGB5A3";

        isGray &&= picture.pixels[at] === picture.pixels[at + 1] && picture.pixels[at] === picture.pixels[at + 2];
    }

    if (isGray)
        return "I8";

    return largestUncompressed < picture.width || largestUncompressed < picture.height ? "CMPR" : "RGB565";
}

//The size it gets on the console, where no side may be longer than 1024 pixels
export function gxSize(width: number, height: number): { readonly width: number; readonly height: number }
{
    const factor = Math.min(1, gxMaximumSide / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) };
}

export function gxTexture(picture: Picture, stamp: Uint8Array): Buffer
{
    const { width, height } = gxSize(picture.width, picture.height);
    return gxFile(picture, [resize(picture, width, height)], stamp);
}

//A model's picture. Its sides are powers of two, so it can repeat, and smaller copies follow it, each half as large as the one before, which GX shows farther away
export function gxModelTexture(picture: Picture, stamp: Uint8Array): Buffer
{
    const { width, height } = gxModelSize(picture.width, picture.height);
    const levels = [resize(picture, width, height)];

    for (let last: Picture | undefined = levels[0]; last && 1 < Math.max(last.width, last.height); last = levels.at(-1))
        levels.push(resize(last, Math.max(1, last.width >> 1), Math.max(1, last.height >> 1)));

    return gxFile(picture, levels, stamp);
}

//The nearest powers of two to the size it has on the console, where a model's picture has at most 512 pixels a side
export function gxModelSize(width: number, height: number): { readonly width: number; readonly height: number }
{
    const factor = Math.min(1, gxMaximumModelSide / Math.max(width, height));
    const nearest = (side: number) => 2 ** Math.max(0, Math.round(Math.log2(side * factor)));
    return { width: nearest(width), height: nearest(height) };
}

//levels. The picture as it's shown, then its smaller copies
function gxFile(picture: Picture, levels: readonly Picture[], stamp: Uint8Array): Buffer
{
    const shown = levels[0] ?? picture;
    const format = gxFormatFor(shown);
    const header = Buffer.alloc(gxHeaderSize);
    header.write(gxMark, 0, "latin1");
    header.writeUInt16BE(shown.width, 4);
    header.writeUInt16BE(shown.height, 6);
    header.writeUInt32BE(gxFormats[format], 8);
    header.writeUInt8(levels.length - 1, 8);
    header.writeUInt16BE(Math.min(picture.width, 0xFFFF), 12);
    header.writeUInt16BE(Math.min(picture.height, 0xFFFF), 14);
    header.set(stamp.subarray(0, gxStampSize), 16);
    return Buffer.concat([header, ...levels.map(level => gxPixels(level, format))]);
}

function gxPixels(shown: Picture, format: GxFormat): Buffer
{
    const [blockWidth, blockHeight] = blockSides[format];
    const [across, down] = [Math.ceil(shown.width / blockWidth), Math.ceil(shown.height / blockHeight)];
    const file = Buffer.alloc(across * down * 32);

    //Past the edges the last pixels go on, so nothing foreign is blended in there
    const pixelAt = (x: number, y: number) => (Math.min(y, shown.height - 1) * shown.width + Math.min(x, shown.width - 1)) * 4;
    const { pixels } = shown;
    let at = 0;

    for (let block = 0; across * down > block; ++block)
    {
        const [left, top] = [block % across * blockWidth, Math.floor(block / across) * blockHeight];

        if ("CMPR" === format)
        {
            for (const [x, y] of [[0, 0], [4, 0], [0, 4], [4, 4]] as const)
                at = writeCompressed(file, at, pixels, Array.from({ length: 16 }, (_, index) => pixelAt(left + x + index % 4, top + y + (index >> 2))));

            continue;
        }

        for (let index = 0; blockWidth * blockHeight > index; ++index)
        {
            const source = pixelAt(left + index % blockWidth, top + Math.floor(index / blockWidth));

            if ("I8" === format)
                at = file.writeUInt8(pixels[source] ?? 0, at);
            else
                at = file.writeUInt16BE("RGB565" === format ? toRgb565(pixels, source) : toRgb5a3(pixels, source), at);
        }
    }

    return file;
}

//A picture of that size stays as it is. Each pixel is the average of those it covers. See-through ones count less, or their hidden color would show at the edges
function resize(picture: Picture, width: number, height: number): Picture
{
    if (width === picture.width && height === picture.height)
        return picture;

    const pixels = new Uint8Array(width * height * 4);

    for (let y = 0; height > y; ++y)
    {
        const [top, bottom] = [y * picture.height / height, (y + 1) * picture.height / height];

        for (let x = 0; width > x; ++x)
        {
            const [left, right] = [x * picture.width / width, (x + 1) * picture.width / width];
            let [red, green, blue, alpha, area] = [0, 0, 0, 0, 0];

            for (let row = Math.floor(top); Math.min(Math.ceil(bottom), picture.height) > row; ++row)
            {
                const covered = Math.min(row + 1, bottom) - Math.max(row, top);

                for (let column = Math.floor(left); Math.min(Math.ceil(right), picture.width) > column; ++column)
                {
                    const at = (row * picture.width + column) * 4;
                    const part = covered * (Math.min(column + 1, right) - Math.max(column, left));
                    const weight = part * (picture.pixels[at + 3] ?? 0);
                    red += weight * (picture.pixels[at] ?? 0);
                    green += weight * (picture.pixels[at + 1] ?? 0);
                    blue += weight * (picture.pixels[at + 2] ?? 0);
                    alpha += weight;
                    area += part;
                }
            }

            const target = (y * width + x) * 4;
            const color = (sum: number) => 0 < alpha ? Math.round(sum / alpha) : 0;
            pixels.set([color(red), color(green), color(blue), Math.round(alpha / area)], target);
        }
    }

    return { width: width, height: height, pixels: pixels };
}

const toLevels = (value: number, levels: number) => Math.round(value * (levels - 1) / 255);

function toRgb565(pixels: Uint8Array, at: number): number
{
    return toLevels(pixels[at] ?? 0, 32) << 11 | toLevels(pixels[at + 1] ?? 0, 64) << 5 | toLevels(pixels[at + 2] ?? 0, 32);
}

//An opaque pixel has 5 bits per color, a see-through one 4 and 3 bits of alpha
function toRgb5a3(pixels: Uint8Array, at: number): number
{
    const alpha = toLevels(pixels[at + 3] ?? 0, 8);
    const levels = 7 === alpha ? 32 : 16;
    const [red, green, blue] = [0, 1, 2].map(channel => toLevels(pixels[at + channel] ?? 0, levels)) as [number, number, number];
    return 7 === alpha ? 0x8000 | red << 10 | green << 5 | blue : alpha << 12 | red << 8 | green << 4 | blue;
}

const fromRgb565 = (color: number) => [(color >> 11) * 255 / 31, (color >> 5 & 63) * 255 / 63, (color & 31) * 255 / 31] as const;

//4 by 4 pixels in 8 bytes: two colors, and for each pixel one of them or one of two between them
function writeCompressed(file: Buffer, at: number, pixels: Uint8Array, places: readonly number[]): number
{
    const colors = places.map(place => [pixels[place] ?? 0, pixels[place + 1] ?? 0, pixels[place + 2] ?? 0] as const);
    let best = fitColors(colors, farthestColors(colors));

    //The two ends moved to where they suit the pixels that chose them best, as long as that helps
    for (let round = 0; 3 > round && 0 < best.error; ++round)
    {
        const better = fitColors(colors, betterEnds(colors, best.choices) ?? best.ends);

        if (better.error >= best.error)
            break;

        best = better;
    }

    file.writeUInt16BE(best.ends[0], at);
    file.writeUInt16BE(best.ends[1], at + 2);
    file.writeUInt32BE(best.choices.reduce((bits, choice) => bits * 4 + choice, 0), at + 4);
    return at + 8;
}

type Color = readonly [number, number, number];
type Ends = readonly [number, number];

//The block's outermost colors along the line its colors spread along most
function farthestColors(colors: readonly Color[]): Ends
{
    const middle = [0, 1, 2].map(channel => colors.reduce((sum, color) => sum + (color[channel] ?? 0), 0) / colors.length);
    //Starts along the channel that varies most. A start at a right angle to the colors' line, as gray is to red and blue,
    //would never find it
    const spreads = [0, 1, 2].map(channel => colors.reduce((sum, color) => sum + Math.abs((color[channel] ?? 0) - (middle[channel] ?? 0)), 0));
    let axis: number[] = spreads.map((_, channel) => channel === spreads.indexOf(Math.max(...spreads)) ? 1 : 0);

    for (let round = 0; 4 > round; ++round)
    {
        const next = [0, 0, 0];

        for (const color of colors)
        {
            const offset = color.map((value, channel) => value - (middle[channel] ?? 0));
            const along = offset.reduce((sum, value, channel) => sum + value * (axis[channel] ?? 0), 0);
            offset.forEach((value, channel) => { next[channel] = (next[channel] ?? 0) + along * value; });
        }

        const length = Math.hypot(...next);

        if (1e-6 > length)
            break; //one color

        axis = next.map(value => value / length);
    }

    const along = colors.map(color => color.reduce((sum, value, channel) => sum + value * (axis[channel] ?? 0), 0));
    const pack = (value: number) => toRgb565(Uint8Array.from(colors[along.indexOf(value)] ?? [0, 0, 0]), 0);
    return [pack(Math.max(...along)), pack(Math.min(...along))];
}

function fitColors(colors: readonly Color[], ends: Ends): { ends: Ends; choices: number[]; error: number }
{
    //With the higher number first, GX puts two colors between them. The other way around one of them is see-through
    const ordered: Ends = ends[0] >= ends[1] ? ends : [ends[1], ends[0]];
    const [first, second] = [fromRgb565(ordered[0]), fromRgb565(ordered[1])];
    const blend = (part: number) => first.map((value, channel) => value + ((second[channel] ?? 0) - value) * part);
    const offered = ordered[0] === ordered[1] ? [first] : [first, second, blend(3 / 8), blend(5 / 8)];
    let error = 0;

    const choices = colors.map(color =>
    {
        const distances = offered.map(candidate => color.reduce((sum, value, channel) => sum + (value - (candidate[channel] ?? 0)) ** 2, 0));
        const closest = Math.min(...distances);
        error += closest;
        return distances.indexOf(closest);
    });

    return { ends: ordered, choices: choices, error: error };
}

//The ends that make the smallest error for these choices by least squares
function betterEnds(colors: readonly Color[], choices: readonly number[]): Ends | undefined
{
    const parts = choices.map(choice => [1, 0, 5 / 8, 3 / 8][choice] ?? 0);
    const sum = (value: (part: number, index: number) => number) => parts.reduce((total, part, index) => total + value(part, index), 0);
    const [firsts, mixed, seconds] = [sum(part => part * part), sum(part => part * (1 - part)), sum(part => (1 - part) ** 2)];
    const divisor = firsts * seconds - mixed * mixed;

    if (1e-6 > Math.abs(divisor))
        return undefined;

    const solved = [0, 1, 2].map(channel =>
    {
        const toFirst = sum((part, index) => part * (colors[index]?.[channel] ?? 0));
        const toSecond = sum((part, index) => (1 - part) * (colors[index]?.[channel] ?? 0));
        return [(toFirst * seconds - toSecond * mixed) / divisor, (toSecond * firsts - toFirst * mixed) / divisor] as const;
    });

    const pack = (end: 0 | 1) => toRgb565(Uint8ClampedArray.from(solved.map(values => values[end])) as unknown as Uint8Array, 0);
    return [pack(0), pack(1)];
}