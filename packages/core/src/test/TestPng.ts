//Writes PNGs of every kind for the tests, each row with another filter
import { crc32, deflateSync } from "node:zlib";

export interface PngKind
{
    readonly colorType?: 0 | 2 | 3 | 4 | 6; //red, green, blue and alpha when left out
    readonly depth?: number;
    readonly isInterlaced?: boolean;
    readonly palette?: Uint8Array;
    readonly transparency?: Uint8Array;
}

//values gives a pixel's numbers as the kind stores them: four of 0 to 255, or a place in the palette
export function testPng(width: number, height: number, values: (x: number, y: number) => readonly number[], kind: PngKind = {}): Buffer
{
    const { colorType = 6, depth = 8, isInterlaced = false, palette, transparency } = kind;
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header.set([depth, colorType, 0, 0, isInterlaced ? 1 : 0], 8);

    const passes = isInterlaced ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
    const rows: Buffer[] = [];

    for (const [left = 0, top = 0, across = 1, down = 1] of passes)
    {
        let above: Buffer | undefined;

        for (let y = top; left < width && height > y; y += down)
        {
            const bits: string[] = [];

            for (let x = left; width > x; x += across)
                bits.push(...values(x, y).map(value => value.toString(2).padStart(depth, "0")));

            const line = Buffer.from((bits.join("").match(/.{1,8}/g) ?? []).map(byte => parseInt(byte.padEnd(8, "0"), 2)));
            rows.push(filtered(line, above ?? Buffer.alloc(line.length), rows.length % 5, Math.max(1, values(0, 0).length * depth >> 3)));
            above = line;
        }
    }

    const data = deflateSync(Buffer.concat(rows));
    const half = data.length >> 1;

    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk("IHDR", header), ...(palette ? [chunk("PLTE", palette)] : []),
        ...(transparency ? [chunk("tRNS", transparency)] : []), chunk("IDAT", data.subarray(0, half)), chunk("IDAT", data.subarray(half)), chunk("IEND", Buffer.alloc(0))]);
}

function filtered(line: Buffer, above: Buffer, filter: number, pixelBytes: number): Buffer
{
    return Buffer.from([filter, ...line.map((value, index) =>
    {
        const [left, up, upLeft] = [line[index - pixelBytes] ?? 0, above[index] ?? 0, above[index - pixelBytes] ?? 0];
        const closest = [left, up, upLeft].sort((a, b) => Math.abs(left + up - upLeft - a) - Math.abs(left + up - upLeft - b))[0] ?? 0;
        return value - ([0, left, up, (left + up) >> 1, closest][filter] ?? 0);
    })]);
}

function chunk(name: string, data: Uint8Array): Buffer
{
    const content = Buffer.concat([Buffer.from(name, "latin1"), data]);
    const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    check.writeUInt32BE(crc32(content));
    return Buffer.concat([length, content, check]);
}
