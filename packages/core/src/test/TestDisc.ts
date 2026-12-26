//What a build leaves for a disc, small enough for the tests

//A .dol with a text and a data section, and what it clears
export function testProgram(change: { dataAddress?: number; dataSize?: number; clearedSize?: number; sizeInFile?: number } = {}): Buffer
{
    const { dataAddress = 0x80004000, dataSize = 0x40, clearedSize = 0x1000, sizeInFile = dataSize } = change;
    const file = Buffer.alloc(0x100 + 0x20 + sizeInFile, 0xAB);
    file.fill(0, 0, 0x100);
    file.writeUInt32BE(0x100, 0x00);
    file.writeUInt32BE(0x80003100, 0x48);
    file.writeUInt32BE(0x20, 0x90);
    file.writeUInt32BE(0x120, 0x1C);
    file.writeUInt32BE(dataAddress, 0x64);
    file.writeUInt32BE(dataSize, 0xAC);
    file.writeUInt32BE(dataAddress + dataSize, 0xD8);
    file.writeUInt32BE(clearedSize, 0xDC);
    file.writeUInt32BE(0x80003100, 0xE0);
    return file;
}

export function testApploader(): Buffer
{
    const file = Buffer.alloc(0x120, 0xCD);
    file.writeUInt32BE(0x100, 0x14);
    return file;
}
