//Reads JPEGs for the pictures built into a console's program. Baseline and progressive, gray or in color, 8 bits per channel
import type { Picture } from "../disc/PngImage.js";

//The places of a block's 64 values in the order a JPEG stores them
const zigzag = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];

//cosines[position * 8 + frequency] scaled, so that a block's rows and columns are summed up without further factors
const cosines = Float64Array.from({ length: 64 }, (_, index) => (0 === index % 8 ? Math.SQRT1_2 : 1) * Math.cos((2 * (index >> 3) + 1) * (index % 8) * Math.PI / 16) / 2);

interface HuffmanTable
{
    readonly values: Uint8Array; //By 16 bits read ahead. The value of the code they start with
    readonly lengths: Uint8Array; //and how many of them it takes (0 for no code)
}

interface Component
{
    readonly id: number;
    readonly across: number; //blocks per unit (across and down)
    readonly down: number;
    readonly quantization: number;
    readonly blocksPerLine: number; //of the picture itself as a scan of this component alone stores them
    readonly blocksPerColumn: number;
    readonly storedBlocksPerLine: number; //whole units
    readonly coefficients: Int16Array;
    dcTable: HuffmanTable | undefined;
    acTable: HuffmanTable | undefined;
    lastDc: number;
}

interface Frame
{
    readonly width: number;
    readonly height: number;
    readonly isProgressive: boolean;
    readonly unitsPerLine: number;
    readonly unitsPerColumn: number;
    readonly mostAcross: number;
    readonly mostDown: number;
    readonly components: readonly Component[];
}

class DamagedJpeg extends Error {}

//The size, from the header of the picture's data. Undefined for a file that isn't a JPEG
export function jpegSize(bytes: Uint8Array): { readonly width: number; readonly height: number } | undefined
{
    for (const { marker, start, end } of segments(bytes))
    {
        if (isFrame(marker) && 5 <= end - start)
            return { width: (bytes[start + 3] ?? 0) << 8 | (bytes[start + 4] ?? 0), height: (bytes[start + 1] ?? 0) << 8 | (bytes[start + 2] ?? 0) };
    }

    return undefined;
}

//Every pixel, all opaque. Undefined for a file that isn't a JPEG, damaged or is of a kind not read here (CMYK, 12 bits)
export function readJpeg(bytes: Uint8Array): Picture | undefined
{
    try
    {
        return decode(bytes);
    }
    catch (error)
    {
        if (error instanceof DamagedJpeg)
            return undefined;

        throw error;
    }
}

const isFrame = (marker: number) => 0xC0 <= marker && 0xCF >= marker && 0xC4 !== marker && 0xC8 !== marker && 0xCC !== marker;

//The file's segments up to the picture's end. A scan's compressed data (which follows its segment) is skipped
function* segments(bytes: Uint8Array): Generator<{ marker: number; start: number; end: number }>
{
    if (0xFF !== bytes[0] || 0xD8 !== bytes[1])
        return;

    for (let at = 2; bytes.length > at + 3;)
    {
        const marker = bytes[at + 1] ?? 0;

        //Between segments only a marker counts. FF 00 (a restart marker) or a filling FF is part of what is skipped
        if (0xFF !== bytes[at] || 0 === marker || 0xFF === marker || (0xD0 <= marker && 0xD8 >= marker))
        {
            ++at;
            continue;
        }

        if (0xD9 === marker)
            return;

        const start = at + 4;
        const end = at + 2 + ((bytes[at + 2] ?? 0) << 8 | (bytes[at + 3] ?? 0));

        if (start > end || bytes.length < end)
            return;

        yield { marker: marker, start: start, end: end };
        at = end;
    }
}

function decode(bytes: Uint8Array): Picture | undefined
{
    const quantizations: (Uint16Array | undefined)[] = [];
    const dcTables: (HuffmanTable | undefined)[] = [];
    const acTables: (HuffmanTable | undefined)[] = [];
    let frame: Frame | undefined;
    let restartInterval = 0;
    let adobeTransform: number | undefined;
    let hasScan = false;

    for (const { marker, start, end } of segments(bytes))
    {
        const data = bytes.subarray(start, end);

        if (0xDB === marker)
            readQuantizations(data, quantizations);
        else if (0xC4 === marker)
            readHuffmanTables(data, dcTables, acTables);
        else if (0xDD === marker)
            restartInterval = (data[0] ?? 0) << 8 | (data[1] ?? 0);
        else if (0xEE === marker && 12 <= data.length && "Adobe" === String.fromCharCode(...data.subarray(0, 5)))
            adobeTransform = data[11];
        else if (isFrame(marker))
        {
            if (frame || 0xC2 < marker)
                return undefined;

            frame = readFrame(data, 0xC2 === marker);
        }
        else if (0xDA === marker)
        {
            if (!frame)
                return undefined;

            hasScan = true;
            readScan(bytes, end, data, frame, dcTables, acTables, restartInterval);
        }
    }

    return frame && hasScan ? toPicture(frame, quantizations, adobeTransform) : undefined;
}

function readQuantizations(data: Uint8Array, tables: (Uint16Array | undefined)[]): void
{
    for (let at = 0; data.length > at;)
    {
        const isWide = 0 !== (data[at] ?? 0) >> 4;
        const table = new Uint16Array(64);
        const index = (data[at++] ?? 0) & 15;

        for (const place of zigzag)
        {
            table[place] = isWide ? (data[at] ?? 0) << 8 | (data[at + 1] ?? 0) : data[at] ?? 0;
            at += isWide ? 2 : 1;
        }

        tables[index] = table;
    }
}

function readHuffmanTables(data: Uint8Array, dcTables: (HuffmanTable | undefined)[], acTables: (HuffmanTable | undefined)[]): void
{
    for (let at = 0; data.length >= at + 17;)
    {
        const kind = data[at] ?? 0;
        const counts = data.subarray(at + 1, at + 17);
        const table = { values: new Uint8Array(65536), lengths: new Uint8Array(65536) };
        let code = 0;
        at += 17;

        for (let length = 1; 16 >= length; ++length)
        {
            for (let index = 0; (counts[length - 1] ?? 0) > index; ++index)
            {
                const from = code << (16 - length);
                const to = (code + 1) << (16 - length);

                if (65536 < to)
                    throw new DamagedJpeg();

                table.values.fill(data[at] ?? 0, from, to);
                table.lengths.fill(length, from, to);
                ++code;
                ++at;
            }

            code <<= 1;
        }

        (0 === kind >> 4 ? dcTables : acTables)[kind & 15] = table;
    }
}

function readFrame(data: Uint8Array, isProgressive: boolean): Frame
{
    const height = (data[1] ?? 0) << 8 | (data[2] ?? 0);
    const width = (data[3] ?? 0) << 8 | (data[4] ?? 0);
    const count = data[5] ?? 0;

    if (8 !== data[0] || 0 === width || 0 === height || (1 !== count && 3 !== count) || 6 + count * 3 > data.length)
        throw new DamagedJpeg();

    const read = Array.from({ length: count }, (_, index) =>
    {
        const [id = 0, sampling = 0, quantization = 0] = data.subarray(6 + index * 3, 9 + index * 3);
        return { id: id, across: sampling >> 4, down: sampling & 15, quantization: quantization };
    });

    if (read.some(({ across, down }) => 1 > across || 4 < across || 1 > down || 4 < down))
        throw new DamagedJpeg();

    const mostAcross = Math.max(...read.map(component => component.across));
    const mostDown = Math.max(...read.map(component => component.down));
    const unitsPerLine = Math.ceil(width / (8 * mostAcross));
    const unitsPerColumn = Math.ceil(height / (8 * mostDown));

    const components = read.map(component =>
    ({
        ...component,
        blocksPerLine: Math.ceil(Math.ceil(width * component.across / mostAcross) / 8),
        blocksPerColumn: Math.ceil(Math.ceil(height * component.down / mostDown) / 8),
        storedBlocksPerLine: unitsPerLine * component.across,
        coefficients: new Int16Array(unitsPerLine * component.across * unitsPerColumn * component.down * 64),
        dcTable: undefined,
        acTable: undefined,
        lastDc: 0
    }));

    return { width: width, height: height, isProgressive: isProgressive, unitsPerLine: unitsPerLine, unitsPerColumn: unitsPerColumn, mostAcross: mostAcross, mostDown: mostDown, components: components };
}

//The bits of a scan. After its data end it gives zeros, so a file cut short still shows what is there
class BitReader
{
    private readonly _bytes: Uint8Array;
    private _at: number;
    private _bits = 0;
    private _count = 0;

    constructor(bytes: Uint8Array, start: number)
    {
        this._bytes = bytes;
        this._at = start;
    }

    peek16(): number
    {
        while (16 > this._count)
        {
            this._bits = (this._bits << 8 | this.nextByte()) & 0xFFFFFF;
            this._count += 8;
        }

        return this._bits >> (this._count - 16) & 0xFFFF;
    }

    take(count: number): number
    {
        if (0 === count)
            return 0;

        const value = this.peek16() >> (16 - count);
        this._count -= count;
        return value;
    }

    //A number of that many bits whose lower half stands for the negative ones
    takeSigned(count: number): number
    {
        const value = this.take(count);
        return 0 < count && value < 1 << (count - 1) ? value - (1 << count) + 1 : value;
    }

    takeCode(table: HuffmanTable | undefined): number
    {
        const bits = this.peek16();
        const length = table?.lengths[bits] ?? 0;

        if (!table || 0 === length)
            throw new DamagedJpeg();

        this._count -= length;
        return table.values[bits] ?? 0;
    }

    //Goes on after the next restart marker
    restart(): void
    {
        this._bits = 0;
        this._count = 0;

        while (this._bytes.length > this._at + 1)
        {
            const marker = this._bytes[this._at + 1] ?? 0;

            if (0xFF === this._bytes[this._at] && 0xD0 <= marker && 0xD7 >= marker)
            {
                this._at += 2;
                return;
            }

            if (0xFF === this._bytes[this._at] && 0 !== marker && 0xFF !== marker)
                return; //the scan is over

            ++this._at;
        }
    }

    private nextByte(): number
    {
        const byte = this._bytes[this._at] ?? 0;

        if (0xFF !== byte)
        {
            ++this._at;
            return byte;
        }

        if (0 !== this._bytes[this._at + 1])
            return 0; //End of data

        this._at += 2;
        return 0xFF;
    }
}

function readScan(bytes: Uint8Array, dataStart: number, header: Uint8Array, frame: Frame, dcTables: readonly (HuffmanTable | undefined)[], acTables: readonly (HuffmanTable | undefined)[], restartInterval: number): void
{
    const count = header[0] ?? 0;
    const scanned: Component[] = [];

    for (let index = 0; count > index; ++index)
    {
        const component = frame.components.find(candidate => candidate.id === header[1 + index * 2]);
        const tables = header[2 + index * 2] ?? 0;

        if (!component)
            throw new DamagedJpeg();

        component.dcTable = dcTables[tables >> 4];
        component.acTable = acTables[tables & 15];
        component.lastDc = 0;
        scanned.push(component);
    }

    const [first = 0, last = 63, precision = 0] = header.subarray(1 + count * 2);
    const reader = new BitReader(bytes, dataStart);
    const readBlock = blockReader(reader, frame.isProgressive, first, last, precision >> 4, precision & 15);
    const only = 1 === scanned.length ? scanned[0] : undefined;
    const total = only ? only.blocksPerLine * only.blocksPerColumn : frame.unitsPerLine * frame.unitsPerColumn;

    for (let unit = 0; total > unit; ++unit)
    {
        if (0 < restartInterval && 0 < unit && 0 === unit % restartInterval)
        {
            reader.restart();
            readBlock.reset();
            scanned.forEach(component => { component.lastDc = 0; });
        }

        //One component alone is stored block by block. Several take turns, each with its blocks of a unit
        if (only)
        {
            readBlock.read(only, (Math.floor(unit / only.blocksPerLine) * only.storedBlocksPerLine + unit % only.blocksPerLine) * 64);
            continue;
        }

        const row = Math.floor(unit / frame.unitsPerLine);
        const column = unit % frame.unitsPerLine;

        for (const component of scanned)
        {
            for (let block = 0; component.across * component.down > block; ++block)
            {
                const y = row * component.down + Math.floor(block / component.across);
                const x = column * component.across + block % component.across;
                readBlock.read(component, (y * component.storedBlocksPerLine + x) * 64);
            }
        }
    }
}

//What reads one block's values of a scan. A progressive picture's scans each bring some of them, or one more bit of each
function blockReader(reader: BitReader, isProgressive: boolean, first: number, last: number, high: number, low: number): { read: (component: Component, at: number) => void; reset: () => void }
{
    let emptyBlocks = 0; //how many blocks have nothing more in this scan

    const readDc = (component: Component, at: number) =>
    {
        component.lastDc += reader.takeSigned(reader.takeCode(component.dcTable));
        component.coefficients[at] = component.lastDc << low;
    };

    const readAc = (component: Component, at: number, from: number) =>
    {
        if (0 < emptyBlocks)
        {
            --emptyBlocks;
            return;
        }

        for (let index = from; last >= index; ++index)
        {
            const code = reader.takeCode(component.acTable);
            const zeros = code >> 4;
            const size = code & 15;

            if (0 === size && 15 > zeros)
            {
                emptyBlocks = (1 << zeros) - 1 + (isProgressive ? reader.take(zeros) : 0);
                return;
            }

            index += zeros;

            if (0 !== size && 63 >= index)
                component.coefficients[at + (zigzag[index] ?? 0)] = reader.takeSigned(size) * (1 << low);
        }
    };

    //One more bit for the values known already and the new ones of this bit's size between them
    const refineAc = (component: Component, at: number) =>
    {
        const values = component.coefficients;
        const bit = 1 << low;
        const refine = (place: number) =>
        {
            const value = values[place] ?? 0;

            if (1 === reader.take(1) && 0 === (Math.abs(value) & bit))
                values[place] = value + (0 < value ? bit : -bit);
        };

        let index = first;

        while (0 === emptyBlocks && last >= index)
        {
            const code = reader.takeCode(component.acTable);
            let zeros = code >> 4;
            let added = 0;

            if (0 !== (code & 15))
                added = 1 === reader.take(1) ? bit : -bit;
            else if (15 > zeros)
            {
                emptyBlocks = (1 << zeros) + reader.take(zeros);
                break;
            }

            for (; last >= index; ++index)
            {
                const place = at + (zigzag[index] ?? 0);

                if (0 !== values[place])
                    refine(place);
                else if (0 === zeros--)
                {
                    if (0 !== added)
                        values[place] = added;

                    ++index;
                    break;
                }
            }
        }

        if (0 === emptyBlocks)
            return;

        for (; last >= index; ++index)
        {
            const place = at + (zigzag[index] ?? 0);

            if (0 !== values[place])
                refine(place);
        }

        --emptyBlocks;
    };

    const read = (component: Component, at: number) =>
    {
        if (!isProgressive)
        {
            readDc(component, at);
            readAc(component, at, 1);
        }
        else if (0 === first && 0 === high)
            readDc(component, at);
        else if (0 === first)
            component.coefficients[at] = (component.coefficients[at] ?? 0) | reader.take(1) << low;
        else if (0 === high)
            readAc(component, at, first);
        else
            refineAc(component, at);
    };

    return { read: read, reset: () => { emptyBlocks = 0; } };
}

//A component's values as a picture of its own (0 to 255)
function toPlane(component: Component, quantization: Uint16Array): { readonly width: number; readonly samples: Uint8ClampedArray }
{
    const width = component.storedBlocksPerLine * 8;
    const blocks = component.coefficients.length / 64;
    const samples = new Uint8ClampedArray(component.coefficients.length);
    const rows = new Float64Array(64);

    for (let block = 0; blocks > block; ++block)
    {
        const at = block * 64;
        const target = Math.floor(block / component.storedBlocksPerLine) * 8 * width + block % component.storedBlocksPerLine * 8;

        //First along each row of frequencies, then down each column
        for (let row = 0; 8 > row; ++row)
        {
            for (let x = 0; 8 > x; ++x)
            {
                let sum = 0;

                for (let frequency = 0; 8 > frequency; ++frequency)
                {
                    const value = component.coefficients[at + row * 8 + frequency] ?? 0;

                    if (0 !== value)
                        sum += value * (quantization[row * 8 + frequency] ?? 0) * (cosines[x * 8 + frequency] ?? 0);
                }

                rows[row * 8 + x] = sum;
            }
        }

        for (let y = 0; 8 > y; ++y)
        {
            for (let x = 0; 8 > x; ++x)
            {
                let sum = 128;

                for (let frequency = 0; 8 > frequency; ++frequency)
                    sum += (rows[frequency * 8 + x] ?? 0) * (cosines[y * 8 + frequency] ?? 0);

                samples[target + y * width + x] = sum;
            }
        }
    }

    return { width: width, samples: samples };
}

function toPicture(frame: Frame, quantizations: readonly (Uint16Array | undefined)[], adobeTransform: number | undefined): Picture
{
    const planes = frame.components.map(component =>
    {
        const quantization = quantizations[component.quantization];

        if (!quantization)
            throw new DamagedJpeg();

        const plane = toPlane(component, quantization);
        const [scaleX, scaleY] = [component.across / frame.mostAcross, component.down / frame.mostDown];
        const [lastX, lastY] = [Math.ceil(frame.width * scaleX) - 1, Math.ceil(frame.height * scaleY) - 1];

        //Colors stored at half the size blend into each other, or their edges would show as steps
        return (x: number, y: number) =>
        {
            if (1 === scaleX && 1 === scaleY)
                return plane.samples[y * plane.width + x] ?? 0;

            const left = Math.max(0, (x + 0.5) * scaleX - 0.5);
            const top = Math.max(0, (y + 0.5) * scaleY - 0.5);
            const [x0, y0] = [Math.floor(left), Math.floor(top)];
            const [x1, y1] = [Math.min(x0 + 1, lastX), Math.min(y0 + 1, lastY)];
            const [toRight, toBottom] = [left - x0, top - y0];
            const at = (column: number, row: number) => plane.samples[row * plane.width + column] ?? 0;
            return (at(x0, y0) * (1 - toRight) + at(x1, y0) * toRight) * (1 - toBottom) + (at(x0, y1) * (1 - toRight) + at(x1, y1) * toRight) * toBottom;
        };
    });

    const pixels = new Uint8ClampedArray(frame.width * frame.height * 4);
    const [first, second, third] = planes;
    //Red, green and blue stored as they are instead of brightness and two color differences. Only Adobe's marker tells
    const isRgb = 0 === adobeTransform && 3 === planes.length;

    for (let y = 0; frame.height > y; ++y)
    {
        for (let x = 0; frame.width > x; ++x)
        {
            const at = (y * frame.width + x) * 4;
            const brightness = first?.(x, y) ?? 0;
            pixels[at + 3] = 255;

            if (!second || !third)
            {
                pixels.fill(brightness, at, at + 3);
                continue;
            }

            const [blueness, redness] = [second(x, y), third(x, y)];
            pixels[at] = isRgb ? brightness : brightness + 1.402 * (redness - 128);
            pixels[at + 1] = isRgb ? blueness : brightness - 0.344136 * (blueness - 128) - 0.714136 * (redness - 128);
            pixels[at + 2] = isRgb ? redness : brightness + 1.772 * (blueness - 128);
        }
    }

    return { width: frame.width, height: frame.height, pixels: new Uint8Array(pixels.buffer) };
}