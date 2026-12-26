//A GameCube disc's image, from its header to its files (.bechaml/Plan.md 3.4)
import type { DiscSettings } from "@retrofuturagui/roux-protocol";
import { consoleOf } from "./DiscChecks.js";
import { consoleRegions } from "./GameIds.js";

export interface DiscContents
{
    readonly disc: DiscSettings;
    readonly title: string; //the project's name
    readonly program: Uint8Array; //the .dol
    readonly apploader: Uint8Array; //Apploader.img (RetroFuturaGUI/cmake/Apploader.cmake), its header included
    readonly banner: Uint8Array;
}

const apploaderOffset = 0x2440;
const apploaderHeaderSize = 0x20;
const apploaderAddress = 0x81200000;
const memoryEnd = 0x81800000;
const memorySize = 0x01800000;
const discInfoSize = 0x2000; //from 0x440 of the disc, which the apploader loads below the file table
const programHeaderSize = 0x100;
const programSectionCount = 18;
const alignment = 0x100;
const sectorSize = 0x800;

const roundUp = (value: number, step: number) => Math.ceil(value / step) * step;
const hex = (value: number) => "0x" + value.toString(16).toUpperCase();

//The image, or why there can't be one. The settings have to be free of errors (discNotes)
export function makeDiscImage(contents: DiscContents): { readonly image: Buffer } | { readonly problem: string }
{
    const { disc, title, apploader, banner } = contents;
    const program = Buffer.from(contents.program);

    if (apploaderHeaderSize >= apploader.length || Buffer.from(apploader).readUInt32BE(0x14) !== apploader.length - apploaderHeaderSize)
        return { problem: "The apploader is damaged. Build it again." };

    const programOffset = roundUp(apploaderOffset + apploader.length, alignment);
    const tableOffset = roundUp(programOffset + program.length, alignment);
    const files = [{ name: "opening.bnr", bytes: banner }];
    const tableSize = fileTable(files, 0).table.length;
    const { table, places, end } = fileTable(files, roundUp(tableOffset + tableSize, alignment));
    const problem = programProblem(program, memoryEnd - roundUp(tableSize, 0x20) - discInfoSize);

    if (problem)
        return { problem: problem };

    const image = Buffer.alloc(roundUp(end, sectorSize));
    image.write((disc.system || "G") + disc.game + disc.region + disc.publisher, 0, "latin1");
    image.writeUInt8(disc.number, 0x06);
    image.writeUInt8(disc.version, 0x07);
    image.writeUInt32BE(0xC2339F3D, 0x1C); //what makes it a GameCube disc
    image.write(title, 0x20, 0x3E0 - 1, "latin1");
    image.writeUInt32BE(programOffset, 0x420);
    image.writeUInt32BE(tableOffset, 0x424);
    image.writeUInt32BE(tableSize, 0x428);
    image.writeUInt32BE(tableSize, 0x42C); //the largest table in a set of discs
    image.writeUInt32BE(memorySize, 0x444);
    image.writeUInt32BE(consoleRegions.indexOf(consoleOf(disc)), 0x458);
    image.set(apploader, apploaderOffset);
    image.set(program, programOffset);
    image.set(table, tableOffset);
    files.forEach((file, index) => image.set(file.bytes, places[index]));
    return { image: image };
}

//The list of files, all in the disc's root, with where each one goes. An entry has 12 bytes: whether it's a folder and where its
//name starts, its place, its size. The root's own holds the number of entries. The names follow
function fileTable(files: readonly { readonly name: string; readonly bytes: Uint8Array }[], firstPlace: number): { table: Buffer; places: number[]; end: number }
{
    const names = Buffer.from(files.map(file => file.name + "\0").join(""), "latin1");
    const entryCount = files.length + 1;
    const table = Buffer.alloc(entryCount * 12 + names.length + 1); //ends with one more zero
    const places: number[] = [];
    let place = firstPlace;
    let name = 0;

    table.writeUInt32BE(0x01000000, 0);
    table.writeUInt32BE(entryCount, 8);

    files.forEach((file, index) =>
    {
        const entry = (index + 1) * 12;
        table.writeUInt32BE(name, entry);
        table.writeUInt32BE(place, entry + 4);
        table.writeUInt32BE(file.bytes.length, entry + 8);
        places.push(place);
        name += file.name.length + 1;
        place = roundUp(place + file.bytes.length, alignment);
    });

    table.set(names, entryCount * 12);
    return { table: table, places: places, end: place };
}

//Why the console couldn't load the program. "" when it can
function programProblem(program: Buffer, freeMemoryEnd: number): string
{
    const isDamaged = "The program isn't a .dol, or it's damaged. Build it again.";

    if (programHeaderSize > program.length)
        return isDamaged;

    const word = (offset: number) => program.readUInt32BE(offset);
    const sections = Array.from({ length: programSectionCount }, (_, index) => ({ offset: word(index * 4), address: word(0x48 + index * 4), size: word(0x90 + index * 4) })).filter(section => 0 < section.size);

    if (0 === sections.length || sections.some(section => program.length < section.offset + section.size || 0x80000000 > section.address))
        return isDamaged;

    //The console reads whole blocks of 32 bytes to addresses that are multiples of 32, from places that are multiples of 4
    if (sections.some(section => 0 !== section.address % 0x20 || 0 !== section.offset % 4))
        return "The program's sections aren't aligned to 32 bytes, so a disc can't load them.";

    const loadedEnd = Math.max(...sections.map(section => section.address + roundUp(section.size, 0x20)));

    if (apploaderAddress < loadedEnd)
        return "The program is too big for a disc by " + kilobytes(loadedEnd - apploaderAddress) + ": it reaches " + hex(loadedEnd) + ", but from " + hex(apploaderAddress) + " on the memory holds what loads it.";

    const clearedEnd = word(0xD8) + word(0xDC);
    return freeMemoryEnd < clearedEnd ? "The program needs " + kilobytes(clearedEnd - freeMemoryEnd) + " more memory than the console has." : "";
}

function kilobytes(bytes: number): string
{
    return Math.ceil(bytes / 1024) + " KB";
}
