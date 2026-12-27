//Pictures built into a console's program. Reading JPEGs and what GX takes
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Picture } from "../disc/PngImage.js";
import { gxFormatFor, gxFormats, gxHeaderSize, gxSize, gxTexture } from "../pictures/GxTexture.js";
import { jpegSize, readJpeg } from "../pictures/JpegImage.js";

//24 x 17 pixels baseline with its colors at half the size. A pixel is 40 + 8x, 60 + 10y, 200 - 6x
const smallJpeg = Buffer.from([
    "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAgMDAwMDBAcFBAQEBAkGBwUHCgkLCwoJCgoMDREODAwQDAoKDhQPEBESExMTCw4UFhQSFhESExL/2wBDAQMDAwQEBAgFBQgSDAoMEhISEhISEhISEhIS",
    "EhISEhISEhISEhISEhISEhISEhISEhISEhISEhISEhISEhISEhL/wAARCAARABgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIh",
    "MUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXG",
    "x8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAV",
    "YnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq",
    "8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDyvT/BXT93+ldJp/gnp+7/AEr1nT/BXT93+ldLp/gnp+7/AEr6rjXij4vePjOCOM/h948m0/wT0/d/pRXvun+Cun7v9KK/mDOOKP8Aan7x/UuTcZ/7KveG2Hauk0/qKKK/",
    "VONftH+ffBP2TpLDtRRRX8v5x/vLP6lyb/dUf//Z"
].join(""), "base64");

const stamp = new Uint8Array(16).fill(7);

function picture(width: number, height: number, pixel: (x: number, y: number) => readonly [number, number, number, number]): Picture
{
    const pixels = new Uint8Array(width * height * 4);

    for (let index = 0; width * height > index; ++index)
        pixels.set(pixel(index % width, Math.floor(index / width)), index * 4);

    return { width: width, height: height, pixels: pixels };
}

test("reads a JPEG close to the colors it was made from", () =>
{
    assert.deepEqual(jpegSize(smallJpeg), { width: 24, height: 17 });
    const read = readJpeg(smallJpeg);
    assert.ok(read);
    assert.deepEqual([read.width, read.height, read.pixels.length], [24, 17, 24 * 17 * 4]);

    for (let y = 0; 17 > y; ++y)
    {
        for (let x = 0; 24 > x; ++x)
        {
            const at = (y * 24 + x) * 4;
            [40 + 8 * x, 60 + 10 * y, 200 - 6 * x].forEach((value, channel) => assert.ok(12 >= Math.abs((read.pixels[at + channel] ?? 0) - value), [x, y, channel, read.pixels[at + channel], value].join(" ")));
            assert.equal(read.pixels[at + 3], 255);
        }
    }
});

test("refuses what isn't a JPEG or seems damaged, and shows what one cut short picture still has", () =>
{
    assert.equal(readJpeg(Buffer.from("not a picture")), undefined);
    assert.equal(jpegSize(Buffer.alloc(0)), undefined);
    assert.equal(readJpeg(smallJpeg.subarray(0, 300)), undefined, "it ends before its picture");
    assert.equal(readJpeg(smallJpeg.subarray(0, smallJpeg.length - 40))?.width, 24);
});

test("picks a format by what the picture holds", () =>
{
    assert.equal(gxFormatFor(picture(8, 8, x => [x, x, x, 255])), "I8", "grays");
    assert.equal(gxFormatFor(picture(8, 8, x => [x, x, x, x])), "RGB5A3", "see-through grays");
    assert.equal(gxFormatFor(picture(256, 256, x => [x, 0, 0, 255])), "RGB565");
    assert.equal(gxFormatFor(picture(257, 4, x => [x & 255, 0, 0, 255])), "CMPR");
});

test("writes the header and the pixels in GX's blocks", () =>
{
    //Wider than a block, so the second one starts with the fifth pixel; past the edge the last pixel goes on
    const file = gxTexture(picture(5, 2, (x, y) => [x === 4 ? 255 : 0, y * 255, 0, 255]), stamp);
    assert.equal(file.toString("latin1", 0, 4), "RFGX");
    assert.deepEqual([file.readUInt16BE(4), file.readUInt16BE(6), file.readUInt32BE(8)], [5, 2, gxFormats.RGB565]);
    assert.deepEqual([file.readUInt16BE(12), file.readUInt16BE(14)], [5, 2]);
    assert.deepEqual([...file.subarray(16, 32)], [...stamp]);
    assert.equal(file.length, gxHeaderSize + 2 * 32);
    const pixel = (block: number, x: number, y: number) => file.readUInt16BE(gxHeaderSize + block * 32 + (y * 4 + x) * 2);
    assert.deepEqual([pixel(0, 0, 0), pixel(0, 3, 1), pixel(1, 0, 0), pixel(1, 0, 1), pixel(1, 3, 3)], [0, 0x07E0, 0xF800, 0xFFE0, 0xFFE0]);

    const gray = gxTexture(picture(9, 1, x => [x * 10, x * 10, x * 10, 255]), stamp);
    assert.deepEqual([gray.readUInt32BE(8), gray.length, gray[gxHeaderSize + 7], gray[gxHeaderSize + 32]], [gxFormats.I8, gxHeaderSize + 64, 70, 80]);

    const seeThrough = gxTexture(picture(4, 4, x => 0 === x ? [255, 255, 255, 255] : [255, 0, 0, 0 === x % 2 ? 0 : 128]), stamp);
    assert.deepEqual([0, 1, 2].map(x => seeThrough.readUInt16BE(gxHeaderSize + x * 2)), [0xFFFF, 0x4F00, 0x0F00]);
});

test("compresses blocks of two colors without loss (the higher one first)", () =>
{
    const file = gxTexture(picture(300, 8, x => 0 === x % 2 ? [255, 0, 0, 255] : [0, 0, 255, 255]), stamp);
    assert.equal(file.readUInt32BE(8), gxFormats.CMPR);
    assert.equal(file.length, gxHeaderSize + 38 * 32);

    for (let at = gxHeaderSize; file.length > at + 8; at += 8)
    {
        if (gxHeaderSize + 37 * 32 > at)
            assert.deepEqual([file.readUInt16BE(at), file.readUInt16BE(at + 2), file.readUInt32BE(at + 4)], [0xF800, 0x001F, 0x11111111]);
    }
});

test("scales a picture down to GX's biggest side and lets see-through pixels keep their color to themselves", () =>
{
    assert.deepEqual(gxSize(4096, 1690), { width: 1024, height: 423 });
    assert.deepEqual(gxSize(1024, 3), { width: 1024, height: 3 });
    const file = gxTexture(picture(2048, 2, x => 0 === x % 2 ? [255, 255, 255, 255] : [0, 0, 0, 0]), stamp);
    assert.deepEqual([file.readUInt16BE(4), file.readUInt16BE(6)], [1024, 1]);
    assert.deepEqual([file.readUInt16BE(12), file.readUInt16BE(14)], [2048, 2], "the size it had stays known");
    assert.equal(file.readUInt16BE(gxHeaderSize), 0x4FFF, "white, half see-through");
});