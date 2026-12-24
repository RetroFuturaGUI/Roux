import { copyFile, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BitmapFontBlock, BitmapFontSource, BlockCoverage, FontClash, FontCoverageMatch, FontExportPlan, FontFace, FontFamily, FontLicense, FontList, FontSlant, FontSource, FontStyle } from "@retrofuturagui/roux-protocol";
import { InvalidParamsError } from "../JsonRpcServer.js";
import { freeName, isFile } from "../project/Assets.js";
import type { MachineEnvironment } from "../setup/Environment.js";
import { blockCoverage, bufferSource, fileSource, fontExtensions, readCodePoints, readFontFaces, singleFace } from "./FontFile.js";
import { GoogleFonts, regularStyle, subsetsOfBlock, type GoogleFile } from "./GoogleFonts.js";
import { installForUser, InstalledFonts } from "./InstalledFonts.js";
import { unicodeBlocks } from "./UnicodeBlocks.js";

/*
  The fonts in the Assets tab (Roux plan, 12.1). The project's font files, the fonts installed on this computer and
  Google Fonts, each family with its styles, a sample, the Unicode blocks it draws, and a way into the project's
  Resources: installed fonts are exported, Google's downloaded. Google's can be installed for the user, too
*/

//A face Roux has the file of. The project's, or an installed one
interface LocalFace
{
    style: FontStyle;
    file: string; //absolute
    faceIndex: number;
}

const maximumSampleBytes = 8 * 1024 * 1024; //a bigger face (a CJK font) is drawn by its name, so a page isn't sent megabytes per row
const sampleText = "Sample";
const coverageReaders = 8; //font files read at once for a coverage search
const licenseFileName = "License.txt";
const googleLicenses: Record<string, string> = { "OFL.TXT": "SIL Open Font License", "LICENSE.TXT": "Apache License", "UFL.TXT": "Ubuntu Font Licence" };
const slantOrder: Record<string, number> = { "normal": 0, "italic": 1, "oblique": 2 };

export class FontSession
{
    private readonly _folder: string;
    private readonly _assetFolders: () => Promise<readonly string[]>;
    private readonly _environment: MachineEnvironment;
    private readonly _installed: InstalledFonts;
    private readonly _google: GoogleFonts;
    private readonly _faces = new Map<FontSource, Map<string, LocalFace[]>>(); //by family, from the last list
    private readonly _coverage = new Map<string, BlockCoverage[]>();
    private readonly _codePoints = new Map<string, [number, number][]>(); //a font set block's face by file#face

    constructor(folder: string, assetFolders: () => Promise<readonly string[]>, environment: MachineEnvironment, installed: InstalledFonts, google: GoogleFonts)
    {
        this._folder = folder;
        this._assetFolders = assetFolders;
        this._environment = environment;
        this._installed = installed;
        this._google = google;
    }

    async list(source: FontSource): Promise<FontList>
    {
        if ("google" === source)
        {
            try
            {
                return { source: source, families: await this._google.catalog(), problem: "" };
            }
            catch (error)
            {
                return { source: source, families: [], problem: error instanceof Error ? error.message : String(error) };
            }
        }

        let faces: Map<string, LocalFace[]>;
        let problem = "";

        if ("installed" === source)
        {
            this._installed.forget();
            const listed = await this._installed.list();
            faces = new Map();
            problem = listed.problem;

            for (const face of listed.faces)
                addFace(faces, face.family, { style: { name: face.style, weight: String(face.weight), slant: face.slant }, file: face.path, faceIndex: face.faceIndex });
        }
        else
        {
            faces = await this.projectFaces();
        }

        this._faces.set(source, faces);

        for (const key of [...this._coverage.keys()].filter(key => key.startsWith(source + "/")))
            this._coverage.delete(key);

        const families = [...faces].map(([family, members]) =>
        {
            const entry: FontFamily = { family: family, styles: uniqueStyles(members.map(face => face.style)) };

            if ("project" === source && members[0])
                entry.folder = path.relative(this._folder, path.dirname(members[0].file)).split(path.sep).join("/");

            return entry;
        });

        return { source: source, families: families.sort((first, second) => first.family.localeCompare(second.family)), problem: problem };
    }

    async sample(source: FontSource, family: string): Promise<{ data: string; weight: string; slant: FontSlant }>
    {
        if ("google" === source)
        {
            const { data, style } = await this._google.sample(await this.googleFamily(family), sampleText);
            return { data: data.toString("base64"), weight: style.weight, slant: style.slant };
        }

        const face = await this.regularFace(source, family);
        const none = { data: "", weight: face.style.weight, slant: face.style.slant };

        if (4 * maximumSampleBytes < (await stat(face.file)).size)
            return none;

        const bytes = await singleFace(fileSource(face.file), face.faceIndex);
        return bytes && maximumSampleBytes >= bytes.length ? { ...none, data: bytes.toString("base64") } : none;
    }

    //The blocks of the family's regular face. Google's needs its file, so it's downloaded first
    async coverage(source: FontSource, family: string): Promise<{ blocks: BlockCoverage[] }>
    {
        const key = source + "/" + family;
        let blocks = this._coverage.get(key);

        if (!blocks)
        {
            if ("google" === source)
            {
                const files = (await this._google.files((await this.googleFamily(family)).family)).filter(file => file.url);
                const regular = files.find(file => !/italic/i.test(file.name)) ?? files[0];

                if (!regular?.url)
                    throw new InvalidParamsError("Google Fonts has no file of " + family + ".");

                blocks = blockCoverage(await readCodePoints(bufferSource(await this._google.download(regular.url)), 0));
            }
            else
            {
                const face = await this.regularFace(source, family);
                blocks = blockCoverage(await readCodePoints(fileSource(face.file), face.faceIndex));
            }

            this._coverage.set(key, blocks);
        }

        return { blocks: blocks };
    }

    //What the family's regular face says about its license. Google's comes from the license file its download holds
    async license(source: FontSource, family: string): Promise<FontLicense>
    {
        if ("google" === source)
        {
            const entry = await this.googleFamily(family);
            return { ...googleLicense(await this._google.files(entry.family)), designer: (entry.designers ?? []).join(", ") };
        }

        const regular = await this.regularFace(source, family);
        return (await readFontFaces(fileSource(regular.file))).find(face => face.faceIndex === regular.faceIndex)?.license ?? emptyLicense();
    }

    //What the font a bitmap font's block or fallback names says about its license
    async sourceLicense(font: BitmapFontSource): Promise<FontLicense>
    {
        const face = await this.sourceFace(font, "The font");
        return (await readFontFaces(fileSource(face.file))).find(entry => entry.faceIndex === face.faceIndex)?.license ?? emptyLicense();
    }

    //What a bitmap font's block can pick: the project's faces by their file, relative to the asset folder they're in, and the installed ones by family and style
    async faces(source: "project" | "installed"): Promise<{ faces: FontFace[]; problem: string }>
    {
        const list = await this.list(source);
        const assetFolders = "project" === source ? (await this._assetFolders()).map(folder => path.join(this._folder, folder)) : [];
        const faces: FontFace[] = [];

        for (const [family, members] of this._faces.get(source) ?? [])
        {
            for (const member of members)
            {
                const face: FontFace = { family: family, style: member.style.name, face: member.faceIndex };

                if ("project" === source)
                {
                    const folder = assetFolders.find(candidate => isInside(candidate, member.file));

                    if (!folder)
                        continue;

                    face.file = path.relative(folder, member.file).split(path.sep).join("/");
                }

                faces.push(face);
            }
        }

        faces.sort((first, second) => first.family.localeCompare(second.family) || first.style.localeCompare(second.style));
        return { faces: faces, problem: list.problem };
    }

    //How much of its block a bitmap font's block's font draws, together with the fallbacks. A fallback still waiting for its font draws nothing yet
    async blockCoverage(font: BitmapFontBlock, fallbacks: readonly BitmapFontSource[] = []): Promise<BlockCoverage>
    {
        const block = unicodeBlocks.find(entry => entry.name === font.block);

        if (!block)
            throw new InvalidParamsError("There's no Unicode block named " + font.block + ".");

        const ranges = await this.fontRanges(font, font.block);

        for (const [index, fallback] of fallbacks.entries())
        {
            if (fallback.file || fallback.family)
                ranges.push(...await this.fontRanges(fallback, "Fallback " + (index + 1)));
        }

        return blockCoverage(mergedRanges(ranges)).find(entry => entry.block === font.block) ?? { block: font.block, covered: 0, drawable: block.drawable };
    }

    //The code points a block's or fallback's font draws, named as owner in what goes wrong
    private async fontRanges(font: BitmapFontSource, owner: string): Promise<[number, number][]>
    {
        const face = await this.sourceFace(font, owner);
        const key = face.file + "#" + face.faceIndex;
        let ranges = this._codePoints.get(key);

        if (!ranges)
        {
            ranges = await readCodePoints(fileSource(face.file), face.faceIndex);
            this._codePoints.set(key, ranges);
        }

        return [...ranges];
    }

    //A project file named relative to an asset folder, with /
    private async assetFile(relative: string): Promise<string>
    {
        for (const folder of await this._assetFolders())
        {
            const root = path.join(this._folder, folder);
            const file = path.join(root, ...relative.split("/"));

            if (isInside(root, file) && await isFile(file))
                return file;
        }

        throw new InvalidParamsError(relative + " isn't in an asset folder.");
    }

    //The file of the font a block or fallback names, owner being which one in what goes wrong. A font file is found in the
    //asset folders, an installed font through this computer's list
    async sourceFace(font: BitmapFontSource, owner: string): Promise<{ file: string; faceIndex: number }>
    {
        if (font.file)
            return { file: await this.assetFile(font.file), faceIndex: font.face ?? 0 };

        if (!font.family)
            throw new InvalidParamsError(owner + " has no font yet.");

        //A character set's font is a family only. Installed, or else one of the project's
        const wanted = font.family.toLowerCase();
        let members: LocalFace[] | undefined;

        for (const source of ["installed", "project"] as const)
        {
            if (members)
                break;

            if (!this._faces.has(source))
                await this.list(source);

            members = [...this._faces.get(source) ?? []].find(([family]) => family.toLowerCase() === wanted)?.[1];
        }

        if (!members)
            throw new InvalidParamsError(font.family + " is neither installed on this computer nor in the project.");

        const style = (font.style ?? "").toLowerCase();
        const member = members.find(candidate => candidate.style.name.toLowerCase() === style) ?? (style ? undefined : members.find(candidate => candidate.style === regularStyle(members.map(entry => entry.style))));

        if (!member)
            throw new InvalidParamsError(font.family + " " + font.style + " is neither installed on this computer nor in the project.");

        return { file: member.file, faceIndex: member.faceIndex };
    }

    //The blocks a coverage search can name: those holding characters a font can draw
    blocks(): { blocks: string[] }
    {
        return { blocks: unicodeBlocks.filter(block => 0 < block.drawable).map(block => block.name) };
    }

    //The families drawing at least half of every block named. Local fonts by their files, each family's blocks read once
    //and kept until the list is read again. Google's by the subsets they're served in, since their files aren't here
    async covering(source: FontSource, blocks: readonly string[]): Promise<{ matches: FontCoverageMatch[] }>
    {
        const unknown = blocks.filter(name => !unicodeBlocks.some(block => block.name === name));

        if (0 === blocks.length || 0 < unknown.length)
            throw new InvalidParamsError(0 === blocks.length ? "Name a Unicode block to search for." : "There's no Unicode block named " + unknown.join(", ") + ".");

        if ("google" === source)
        {
            const matches: FontCoverageMatch[] = [];

            for (const entry of await this._google.catalog())
            {
                const subsets = blocks.map(block => subsetsOfBlock(block).filter(subset => entry.subsets?.includes(subset)));

                if (subsets.every(found => 0 < found.length))
                    matches.push({ family: entry.family, blocks: [], subsets: [...new Set(subsets.flat())] });
            }

            return { matches: matches };
        }

        if (!this._faces.has(source))
            await this.list(source);

        const families = [...(this._faces.get(source)?.keys() ?? [])];
        const matches: FontCoverageMatch[] = [];
        let next = 0;

        const work = async () =>
        {
            for (let family = families[next++]; undefined !== family; family = families[next++])
            {
                const coverage = await this.coverage(source, family).catch(() => ({ blocks: [] }));
                const found = blocks.map(block => coverage.blocks.find(entry => entry.block === block));

                if (found.every(entry => entry && entry.drawable <= 2 * entry.covered))
                    matches.push({ family: family, blocks: found as BlockCoverage[] });
            }
        };

        await Promise.all(Array.from({ length: coverageReaders }, work));
        return { matches: matches.sort((first, second) => first.family.localeCompare(second.family)) };
    }

    //Where an export or download of the family goes, and its files. Taken names are found here, so the page can ask
    async prepareExport(source: FontSource, family: string): Promise<FontExportPlan>
    {
        const { destination, files, license } = await this.exportFiles(source, family);
        const taken = await Promise.all(files.map(file => isFile(path.join(this._folder, destination, file.name))));
        return { destination: destination, files: files.map((file, index) => ({ name: file.name, isTaken: taken[index] ?? false })), license: license };
    }

    //A taken name the page didn't decide on is kept beside the one there, so nothing is overwritten unasked.
    async export(source: FontSource, family: string, clashes: Readonly<Record<string, FontClash>>): Promise<{ saved: string[] }>
    {
        const { destination, files } = await this.exportFiles(source, family);
        const folder = path.join(this._folder, destination);
        const saved: string[] = [];
        await mkdir(folder, { recursive: true });

        for (const file of files)
        {
            const isTaken = await isFile(path.join(folder, file.name));
            const choice = isTaken ? clashes[file.name] ?? "keepBoth" : "replace";

            if ("skip" === choice)
                continue;

            const name = "replace" === choice ? file.name : await freeName(folder, file.name);
            await file.write(path.join(folder, name));
            saved.push(destination + "/" + name);
        }

        return { saved: saved };
    }

    //Installs a Google family's fonts for this computer's user. The installed list is read again afterwards
    async install(family: string): Promise<{ installed: string[] }>
    {
        const entry = await this.googleFamily(family);
        const fonts: { name: string; bytes: Buffer; fullName: string }[] = [];

        for (const file of await this._google.files(entry.family))
        {
            if (!file.url)
                continue;

            const bytes = await this._google.download(file.url);
            const face = (await readFontFaces(bufferSource(bytes)))[0];
            fonts.push({ name: file.name, bytes: bytes, fullName: face?.fullName ?? path.parse(file.name).name });
        }

        const installed = await installForUser(this._environment, entry.family, fonts);
        this._installed.forget();
        return { installed: installed };
    }

    private async exportFiles(source: FontSource, family: string): Promise<{ destination: string; files: { name: string; write: (target: string) => Promise<void> }[]; license: FontLicense }>
    {
        const first = (await this._assetFolders())[0];

        if (!first)
            throw new InvalidParamsError("The project names no asset folder: add one in the Project tab first.");

        const destination = first.replace(/\\/g, "/").replace(/\/+$/, "") + "/Fonts/" + folderName(family);

        if ("google" === source)
        {
            const entry = await this.googleFamily(family);
            const files = await this._google.files(entry.family);
            return { destination: destination, files: files.map(file => ({ name: file.name, write: target => this.writeGoogleFile(file, target) })), license: await this.license(source, family) };
        }

        if ("installed" !== source)
            throw new InvalidParamsError("Only installed fonts are exported; the project's are in it already.");

        const faces = await this.familyFaces(source, family);
        const license = await this.license(source, family);
        const files = [...new Set(faces.map(face => face.file))].map(file => ({ name: path.basename(file), write: (target: string) => copyFile(file, target) }));

        if (license.description || license.url || license.copyright)
            files.push({ name: licenseFileName, write: target => writeFile(target, licenseText(family, license)) });

        return { destination: destination, files: files, license: license };
    }

    private async writeGoogleFile(file: GoogleFile, target: string): Promise<void>
    {
        await writeFile(target, file.url ? await this._google.download(file.url) : file.contents ?? "");
    }

    //The font files in the project's asset folders and the folders inside them, by family
    private async projectFaces(): Promise<Map<string, LocalFace[]>>
    {
        const faces = new Map<string, LocalFace[]>();

        const walk = async (directory: string) =>
        {
            const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);

            for (const entry of entries.sort((first, second) => first.name.localeCompare(second.name)))
            {
                const absolute = path.join(directory, entry.name);

                if (entry.name.startsWith("."))
                    continue;

                if (entry.isDirectory())
                    await walk(absolute);
                else if (entry.isFile() && fontExtensions.includes(path.extname(entry.name).toLowerCase()))
                {
                    for (const face of await readFontFaces(fileSource(absolute)).catch(() => []))
                        addFace(faces, face.family, { style: { name: face.style, weight: face.weight, slant: face.slant }, file: absolute, faceIndex: face.faceIndex });
                }
            }
        };

        for (const folder of await this._assetFolders())
            await walk(path.join(this._folder, folder));

        return faces;
    }

    //A family the last list showed. Listed again when there was none yet, as after a restart of the page
    private async familyFaces(source: FontSource, family: string): Promise<LocalFace[]>
    {
        if (!this._faces.has(source))
            await this.list(source);

        const faces = this._faces.get(source)?.get(family);

        if (!faces)
            throw new InvalidParamsError(family + " isn't a listed font family.");

        return faces;
    }

    private async regularFace(source: FontSource, family: string): Promise<LocalFace>
    {
        const faces = await this.familyFaces(source, family);
        const style = regularStyle(faces.map(face => face.style));
        return faces.find(face => face.style === style) ?? faces[0] as LocalFace;
    }

    private async googleFamily(family: string): Promise<FontFamily>
    {
        const entry = (await this._google.catalog()).find(candidate => candidate.family === family);

        if (!entry)
            throw new InvalidParamsError(family + " isn't a Google Fonts family.");

        return entry;
    }
}

function addFace(faces: Map<string, LocalFace[]>, family: string, face: LocalFace): void
{
    const members = faces.get(family);

    if (members)
        members.push(face);
    else
        faces.set(family, [face]);
}

//By weight, upright first. A style listed twice (from two files) once
function uniqueStyles(styles: readonly FontStyle[]): FontStyle[]
{
    const seen = new Set<string>();
    const unique = styles.filter(style =>
    {
        const key = style.name + "|" + style.weight + "|" + style.slant;

        if (seen.has(key))
            return false;

        seen.add(key);
        return true;
    });

    return unique.sort((first, second) => parseInt(first.weight) - parseInt(second.weight) || (slantOrder[first.slant] ?? 0) - (slantOrder[second.slant] ?? 0));
}

//A family's name as a folder name. Without the characters a file system refuses
function folderName(family: string): string
{
    return family.replace(/[\\/:*?"<>|]/g, "").trim() || "Font";
}

//Google ships every family with its license, named by the file: OFL.txt, LICENSE.txt (Apache) or UFL.txt. Its text is
//the description. an OFL text starts with the family's copyright
function googleLicense(files: readonly GoogleFile[]): FontLicense
{
    const file = files.find(candidate => undefined !== candidate.contents);
    const name = googleLicenses[file?.name.toUpperCase() ?? ""] ?? "";
    const text = (file?.contents ?? "").replace(/\r\n/g, "\n").trim();
    const first = text.split("\n")[0] ?? "";
    return { ...emptyLicense(), name: name, isBundlable: "" !== name, description: text, copyright: /copyright|©/i.test(first) ? first : "" };
}

function emptyLicense(): FontLicense
{
    return { name: "", isBundlable: false, description: "", url: "", vendor: "", designer: "", copyright: "", trademark: "", embedding: "installable" };
}

function licenseText(family: string, license: FontLicense): string
{
    const lines =
    [
        family,
        "",
        license.copyright ? "Copyright: " + license.copyright : "",
        license.trademark ? "Trademark: " + license.trademark : "",
        license.vendor ? "Vendor: " + license.vendor : "",
        license.designer ? "Designer: " + license.designer : "",
        license.description ? "License: " + license.description : "",
        license.url ? "License address: " + license.url : ""
    ];

    return lines.filter((line, index) => 2 > index || "" !== line).join("\n") + "\n";
}

//Whether file lies in folder or below it, so a path from the page can't reach outside the asset folders
function isInside(folder: string, file: string): boolean
{
    const relative = path.relative(folder, file);
    return "" !== relative && !relative.startsWith("..") && !path.isAbsolute(relative);
}

//Ranges sorted and joined where they overlap or touch, so a code point several fonts draw counts once
function mergedRanges(ranges: readonly (readonly [number, number])[]): [number, number][]
{
    const merged: [number, number][] = [];

    for (const [first, last] of [...ranges].sort((left, right) => left[0] - right[0]))
    {
        const previous = merged[merged.length - 1];

        if (previous && first <= previous[1] + 1)
            previous[1] = Math.max(previous[1], last);
        else
            merged.push([first, last]);
    }

    return merged;
}
