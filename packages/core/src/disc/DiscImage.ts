//A GameCube disc's image, from its header to its files (.bechaml/Plan.md 3.4)
import type { DiscSettings } from "@retrofuturagui/roux-protocol";
import { assetNameMistake, appFileName } from "../project/AssetPlace.js";
import { consoleOf } from "./DiscChecks.js";
import { consoleRegions } from "./GameIds.js";

export interface DiscContents
{
    readonly disc: DiscSettings;
    readonly title: string; //the project's name
    readonly program: Uint8Array; //the .dol
    readonly apploader: Uint8Array; //Apploader.img (RetroFuturaGUI/cmake/Apploader.cmake), its header included
    readonly banner: Uint8Array;
    readonly files: readonly DiscFile[]; //those beside the program
}

//A file by its path on the disc, such as Assets/Images/Logo.png.gx. One in a folder is only read while the disc is written
export interface DiscFile
{
    readonly name: string;
    readonly contents: Uint8Array | { readonly file: string; readonly size: number };
}

//What a disc holds and where. Zeros lie between the parts
export interface DiscImage
{
    readonly size: number;
    readonly parts: readonly { readonly place: number; readonly contents: DiscFile["contents"] }[];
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
export const discSize = 1459978240; //what fits on a GameCube's disc
const bannerName = "opening.bnr";
const largestTable = 512 * 1024; //RetroFuturaGUI takes no bigger one (source/Libogc/DiscFileTable.hpp)

const roundUp = (value: number, step: number) => Math.ceil(value / step) * step;
const hex = (value: number) => "0x" + value.toString(16).toUpperCase();

//The image, or why there can't be one. The settings have to be free of errors (discNotes)
export function makeDiscImage(contents: DiscContents): { readonly image: DiscImage } | { readonly problem: string }
{
    const { disc, title, apploader, banner } = contents;
    const program = Buffer.from(contents.program);

    if (apploaderHeaderSize >= apploader.length || Buffer.from(apploader).readUInt32BE(0x14) !== apploader.length - apploaderHeaderSize)
        return { problem: "The apploader is damaged. Build it again." };

    const programOffset = roundUp(apploaderOffset + apploader.length, alignment);
    const tableOffset = roundUp(programOffset + program.length, alignment);
    const made = filesAt(tableOffset, [{ name: bannerName, contents: banner }, ...contents.files], "Outer" === disc.edge);

    if ("problem" in made)
        return made;

    const problem = programProblem(program, memoryEnd - roundUp(made.tableSize, 0x20) - discInfoSize);

    if (problem)
        return { problem: problem };

    const header = discHeader((disc.system || "G") + disc.game + disc.region + disc.publisher, title, tableOffset, made.tableSize);
    header.writeUInt8(disc.number, 0x06);
    header.writeUInt8(disc.version, 0x07);
    header.writeUInt32BE(programOffset, 0x420);
    header.writeUInt32BE(consoleRegions.indexOf(consoleOf(disc)), 0x458);
    return { image: { size: made.size, parts: [{ place: 0, contents: header }, { place: apploaderOffset, contents: apploader }, { place: programOffset, contents: program }, ...made.parts] } };
}

//A disc with files and nothing that starts, for a program Dolphin runs by itself
export function makeFilesImage(title: string, files: readonly DiscFile[]): { readonly image: DiscImage } | { readonly problem: string }
{
    const made = filesAt(apploaderOffset, files, false);
    return "problem" in made ? made : { image: { size: made.size, parts: [{ place: 0, contents: discHeader("G00E00", title, apploaderOffset, made.tableSize) }, ...made.parts] } };
}

function discHeader(id: string, title: string, tableOffset: number, tableSize: number): Buffer
{
    const header = Buffer.alloc(apploaderOffset);
    header.write(id, 0, "latin1");
    header.writeUInt32BE(0xC2339F3D, 0x1C); //what makes it a GameCube disc
    header.write(title, 0x20, 0x3E0 - 1, "latin1");
    header.writeUInt32BE(tableOffset, 0x424);
    header.writeUInt32BE(tableSize, 0x428);
    header.writeUInt32BE(tableSize, 0x42C); //the largest table in a set of discs
    header.writeUInt32BE(memorySize, 0x444);
    return header;
}

//The list of files and the files behind it in the order given, with where the disc ends.
//isOuter. Up to the disc's outer edge, but for what's read before the app opens anything else
function filesAt(tableOffset: number, files: readonly DiscFile[], isOuter: boolean): { readonly tableSize: number; readonly size: number; readonly parts: DiscImage["parts"] } | { readonly problem: string }
{
    //Roux and the library have the same rules, so a wrong name never makes a disc the app would refuse
    const mistake = files.map(file => appFileName === file.name ? "" : assetNameMistake(file.name, "BesideApp")).find(Boolean);

    if (mistake)
        return { problem: mistake };

    const tableSize = fileTable(files, new Map()).length;

    if (largestTable < tableSize)
        return { problem: "There are too many files for a disc: their list takes " + kilobytes(tableSize) + ", and " + kilobytes(largestTable) + " fit." };

    const first = roundUp(tableOffset + tableSize, alignment);
    const all = placesOf(files, first);
    const size = roundUp(all.end, sectorSize);

    if (discSize < size)
        return { problem: "The files are too big for a disc by " + Math.ceil((size - discSize) / 1024 / 1024) + " MB. It holds " + Math.floor(discSize / 1024 / 1024) + " MB." };

    const near = files.filter(file => [bannerName, appFileName].includes(file.name));
    const far = files.filter(file => !near.includes(file));
    const isApart = isOuter && 0 < far.length;
    const farSize = placesOf(far, 0).end;
    const places = isApart ? new Map([...placesOf(near, first).places, ...placesOf(far, Math.floor((discSize - farSize) / alignment) * alignment).places]) : all.places;
    return { tableSize: tableSize, size: isApart ? discSize : size, parts: [{ place: tableOffset, contents: fileTable(files, places) }, ...[...places].map(([file, place]) => ({ place: place, contents: file.contents }))] };
}

//One file behind the other, and where the last one ends
function placesOf(files: readonly DiscFile[], first: number): { readonly places: ReadonlyMap<DiscFile, number>; readonly end: number }
{
    const places = new Map<DiscFile, number>();
    let end = first;

    for (const file of files)
    {
        const place = roundUp(end, alignment);
        places.set(file, place);
        end = place + sizeOf(file);
    }

    return { places: places, end: end };
}

function sizeOf({ contents }: DiscFile): number
{
    return contents instanceof Uint8Array ? contents.length : contents.size;
}

interface Folder
{
    readonly folders: Map<string, Folder>;
    readonly files: Map<string, DiscFile>;
}

//The list of files with where each one goes. An entry has 12 bytes. For a file where its name starts, its place and its size; for a
//folder a 1 in front, the entry it lies in and the one after its last. The disc's own folder comes first. The names follow
function fileTable(files: readonly DiscFile[], places: ReadonlyMap<DiscFile, number>): Buffer
{
    const root: Folder = { folders: new Map(), files: new Map() };

    for (const file of files)
    {
        let folder = root;

        for (const name of file.name.split("/").slice(0, -1))
        {
            const next: Folder = folder.folders.get(name) ?? { folders: new Map(), files: new Map() };
            folder.folders.set(name, next);
            folder = next;
        }

        folder.files.set(file.name.slice(file.name.lastIndexOf("/") + 1), file);
    }

    const entries: number[][] = [];
    const names: string[] = [];
    let nameSize = 0;

    const addName = (name: string) =>
    {
        const start = nameSize;
        names.push(name + "\0");
        nameSize += name.length + 1;
        return start;
    };

    const addFolder = (folder: Folder, name: number, parent: number) =>
    {
        const index = entries.length;
        const entry = [0x01000000 + name, parent, 0];
        entries.push(entry);

        for (const [fileName, file] of folder.files)
            entries.push([addName(fileName), places.get(file) ?? 0, sizeOf(file)]);

        for (const [folderName, inside] of folder.folders)
            addFolder(inside, addName(folderName), index);

        entry[2] = entries.length;
    };

    addFolder(root, 0, 0);
    const table = Buffer.alloc(entries.length * 12 + nameSize + 1); //ends with one more zero
    entries.flat().forEach((value, index) => table.writeUInt32BE(value, index * 4));
    table.write(names.join(""), entries.length * 12, "latin1");
    return table;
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
