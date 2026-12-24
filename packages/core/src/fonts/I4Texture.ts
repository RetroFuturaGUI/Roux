import { crc32, deflateSync } from "node:zlib";

//A page of raw I4 texture data (GX_TF_I4) as a gray PNG, for a web page to show. 4 bits per pixel in tiles of 8 x 8 row
//by row. The left pixel in a byte's high bits. Undefined when the data doesn't have the size's length
export function i4ToPng(texture: Buffer, width: number, height: number): Buffer | undefined
{
    if (0 === width || 0 === height || 0 !== width % 8 || 0 !== height % 8 || width * height / 2 !== texture.length)
        return undefined;

    //A 4 bit PNG packs its pixels the same way, only in whole rows, each after a byte naming its filter (0: none)
    const rowBytes = width / 2 + 1;
    const rows = Buffer.alloc(rowBytes * height);

    for (let at = 0; at < texture.length; at += 4)
    {
        const tile = Math.floor(at / 32);
        const x = tile % (width / 8) * 4;
        const y = Math.floor(tile / (width / 8)) * 8 + at % 32 / 4;
        texture.copy(rows, y * rowBytes + 1 + x, at, at + 4);
    }

    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header.writeUInt8(4, 8); //bits per pixel; the zeros after it: gray, deflate, the standard filters, not interlaced

    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

function chunk(type: string, data: Buffer): Buffer
{
    const content = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(content));
    return Buffer.concat([length, content, checksum]);
}
