import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { BitmapFontEdit, BitmapFontInfo, BitmapFontRecipe, BitmapFontResult, BitmapFontSample, BitmapFontSource } from "@retrofuturagui/roux-protocol";
import { parseBechaml } from "../bechaml/Parser.js";
import { InvalidParamsError } from "../JsonRpcServer.js";
import { isFile } from "../project/Assets.js";
import { bitmapFontMistake, bitmapFontNameMistake, bitmapFontText, readBitmapFont } from "../project/BitmapFontFile.js";
import { toFileProblems } from "../project/Values.js";
import { readGlyphTable, rangesOfCodePoints, renamedGlyphTable, withRecipeStamp, type GlyphTable } from "./BitmapFontTable.js";
import type { Bake } from "./FontCartographer.js";
import { blockCoverage } from "./FontFile.js";
import { i4ToPng } from "./I4Texture.js";
import { unicodeBlocks } from "./UnicodeBlocks.js";

/*
  The project's bitmap fonts (.bechaml plan 4.1): what the bitmap platforms draw text with, whichever of them it is. They
  lie in each asset folder's Fonts/Bitmap/, each in a folder of its own, Text/. Text.bechaml is the recipe, Text.txt and
  Text_0.png (or .i4) what FontCartographer baked from it. One baked elsewhere has no recipe
*/
export const bitmapFontFolder = "Fonts/Bitmap";

const sampleText = "Sample"; //what the Fonts view shows every font with

//Finds the file of a font a recipe names, owner being the block or fallback in what goes wrong
export type FindFont = (font: BitmapFontSource, owner: string) => Promise<{ file: string; faceIndex: number }>;

export interface Place
{
    name: string;
    folder: string; //where its files lie, relative to the project, with /
    root: string; //the Fonts/Bitmap/ it's in. The folder itself for a font lying there loose
}

export class BitmapFonts
{
    private readonly _folder: string;
    private readonly _assetFolders: () => Promise<readonly string[]>;
    private readonly _findFont: FindFont;
    private readonly _bake: Bake;
    private readonly _progress: (text: string) => void;
    private _queue: Promise<unknown> = Promise.resolve();

    constructor(folder: string, assetFolders: () => Promise<readonly string[]>, findFont: FindFont, bake: Bake, progress: (text: string) => void = () => undefined)
    {
        this._folder = folder;
        this._assetFolders = assetFolders;
        this._findFont = findFont;
        this._bake = bake;
        this._progress = progress;
    }

    async list(): Promise<{ fonts: BitmapFontInfo[]; problem: string }>
    {
        const fonts = await Promise.all((await this.places()).map(place => this.info(place)));
        const problem = 0 === (await this._assetFolders()).length ? "The project names no asset folder: add one in the Project tab first." : "";
        return { fonts: fonts, problem: problem };
    }

    //"Sample" in the font, or its first letters, else glyphs, when it lacks one of these
    async sample(name: string): Promise<BitmapFontSample>
    {
        const place = await this.place(name);
        const table = readGlyphTable(place ? await readFile(this.file(place, ".txt"), "utf8").catch(() => "") : "");

        if (!place || "problem" in table)
            throw new InvalidParamsError("There's no baked bitmap font named " + name + ".");

        const letters = [...sampleText].map(letter => table.glyphs.find(glyph => letter.codePointAt(0) === glyph.codePoint));
        const drawn = table.glyphs.filter(glyph => 0 < glyph.width);
        const others = drawn.filter(glyph => /[\p{Lu}\p{Ll}\p{Lo}]/u.test(String.fromCodePoint(glyph.codePoint)));
        const glyphs = letters.every(glyph => undefined !== glyph) ? letters : (0 < others.length ? others : drawn).slice(0, sampleText.length);
        const pages: Record<number, string> = {};

        for (const page of new Set(glyphs.map(glyph => glyph.page)))
        {
            const file = table.pageFiles[page];

            if (undefined === file)
                throw new InvalidParamsError(name + ".txt names no page " + page + ".");

            const bytes = await readFile(path.join(this._folder, place.folder, path.basename(file))).catch(() => undefined);

            if (!bytes)
                throw new InvalidParamsError("Its page " + file + " is missing.");

            const size = table.pageSizes[page]!;
            const png = "I4" === table.format ? i4ToPng(bytes, size.width, size.height) : bytes;

            if (!png)
                throw new InvalidParamsError("Its page " + file + " isn't I4 data of " + size.width + " x " + size.height + " pixels.");

            pages[page] = "data:image/png;base64," + png.toString("base64");
        }

        return { ascender: table.ascender, lineHeight: table.lineHeight, glyphs: glyphs, pages: pages };
    }

    edit(edit: BitmapFontEdit): Promise<{ isWritten: boolean; message: string; fonts: BitmapFontInfo[] }>
    {
        return this.serialized(async () =>
        {
            const message = "save" === edit.kind ? await this.save(edit.name, edit.recipe)
                : "rename" === edit.kind ? await this.rename(edit.name, edit.newName)
                : "copy" === edit.kind ? await this.copy(edit.name, edit.newName)
                : await this.remove(edit.name);
            return { isWritten: "" === message, message: message, fonts: (await this.list()).fonts };
        });
    }

    //Bakes the recipes named, one after another, or all of them. A font that can't be baked keeps the files it had
    generate(names: readonly string[]): Promise<{ results: BitmapFontResult[]; fonts: BitmapFontInfo[] }>
    {
        return this.serialized(async () =>
        {
            const places = await this.places();
            const results: BitmapFontResult[] = [];

            for (const place of places.filter(entry => 0 === names.length || names.includes(entry.name)))
            {
                if (!await isFile(this.file(place, ".bechaml")))
                {
                    if (names.includes(place.name))
                        results.push({ name: place.name, problem: "It has no recipe: it was baked elsewhere.", warnings: [] });

                    continue;
                }

                this._progress("Baking " + place.name + "…");
                const result = await this.settled(place).then(settled => this.bake(settled)).catch(error => ({ problem: error instanceof Error ? error.message : String(error), warnings: [] }));
                results.push({ name: place.name, ...result });
            }

            for (const name of names.filter(entry => !places.some(place => entry === place.name)))
                results.push({ name: name, problem: "There's no bitmap font named " + name + ".", warnings: [] });

            this._progress("");
            return { results: results, fonts: (await this.list()).fonts };
        });
    }

    private async places(): Promise<Place[]>
    {
        return bitmapFontPlaces(this._folder, await this._assetFolders());
    }

    private file(place: Place, ending: string): string
    {
        return path.join(this._folder, place.folder, place.name + ending);
    }

    private async info(place: Place): Promise<BitmapFontInfo>
    {
        const info: BitmapFontInfo = { name: place.name, folder: place.folder, problems: [] };
        const recipeText = await readFile(this.file(place, ".bechaml"), "utf8").catch(() => undefined);
        const tableText = await readFile(this.file(place, ".txt"), "utf8").catch(() => undefined);
        const read = undefined === recipeText ? undefined : readRecipe(recipeText, place.name + ".bechaml");

        if (read)
        {
            if ("problem" in read)
                info.problems.push({ severity: "error", text: read.problem });
            else
                info.recipe = read;
        }

        if (undefined === tableText)
        {
            info.problems.push({ severity: "warning", text: "It isn't generated yet." });
            return info;
        }

        const table = readGlyphTable(tableText);

        if ("problem" in table)
        {
            info.problems.push({ severity: "error", text: place.name + ".txt can't be used. " + table.problem });
            return info;
        }

        info.table = { size: table.size, encoding: table.encoding, format: table.format, bitDepth: table.bitDepth, glyphCount: table.glyphs.length, pageCount: table.pageFiles.length, blocks: blockCoverage(rangesOfCodePoints(table.glyphs.map(glyph => glyph.codePoint))) };

        for (const page of table.pageFiles)
        {
            if (!await isFile(path.join(this._folder, place.folder, path.basename(page))))
                info.problems.push({ severity: "error", text: "Its page " + page + " is missing." });
        }

        if (info.recipe)
            info.problems.push(...differences(info.recipe, table));

        return info;
    }

    private async save(name: string, recipe: BitmapFontRecipe): Promise<string>
    {
        const place = await this.place(name);
        const mistake = place ? "" : bitmapFontNameMistake(name);

        if (mistake)
            return mistake;

        const first = (await this._assetFolders())[0];

        if (!place && !first)
            return "The project names no asset folder: add one in the Project tab first.";

        const result = bitmapFontText(recipe, place && await readFile(this.file(place, ".bechaml"), "utf8").catch(() => undefined));

        if ("message" in result)
            return result.message;

        const target = place ? await this.settled(place) : ownPlace(name, bitmapRoot(first!));
        await mkdir(path.join(this._folder, target.folder), { recursive: true });
        await writeFile(this.file(target, ".bechaml"), result.text);
        return "";
    }

    //Moves a font lying loose in Fonts/Bitmap/ into its own folder
    private async settled(place: Place): Promise<Place>
    {
        return place.folder === place.root ? this.move(place, ownPlace(place.name, place.root)) : place;
    }

    //Moves a font's files, under the target's name. The folder they leave goes when nothing else is in it
    private async move(place: Place, target: Place): Promise<Place>
    {
        await mkdir(path.join(this._folder, target.folder), { recursive: true });

        for (const page of await this.pages(place))
            await rename(path.join(this._folder, place.folder, page), path.join(this._folder, target.folder, target.name + page.slice(place.name.length)));

        for (const ending of [".bechaml", ".txt"])
        {
            if (await isFile(this.file(place, ending)))
                await rename(this.file(place, ending), this.file(target, ending));
        }

        await this.removeEmptyFolder(place);
        return target;
    }

    private async removeEmptyFolder(place: Place): Promise<void>
    {
        if (place.folder !== place.root)
            await rmdir(path.join(this._folder, place.folder)).catch(() => undefined); //fails for one that holds more
    }

    //Another font from the same recipe, comments and all. It isn't generated yet
    private async copy(name: string, newName: string): Promise<string>
    {
        const place = await this.place(name);
        const recipe = place && await readFile(this.file(place, ".bechaml"), "utf8").catch(() => undefined);

        if (!place || undefined === recipe)
            return "There's no recipe of a bitmap font named " + name + ".";

        const mistake = bitmapFontNameMistake(newName) || (await this.place(newName) ? "There's a bitmap font named " + newName + " already." : "");

        if (mistake)
            return mistake;

        const target = ownPlace(newName, place.root);
        await mkdir(path.join(this._folder, target.folder), { recursive: true });
        await writeFile(this.file(target, ".bechaml"), recipe);
        return "";
    }

    private async rename(name: string, newName: string): Promise<string>
    {
        const place = await this.place(name);

        if (!place)
            return "There's no bitmap font named " + name + ".";

        const mistake = bitmapFontNameMistake(newName);

        if (mistake)
            return mistake;

        const taken = await this.place(newName);

        if (taken && taken.name !== place.name)
            return "There's a bitmap font named " + newName + " already.";

        const target = await this.move(place, ownPlace(newName, place.root));
        const table = await readFile(this.file(target, ".txt"), "utf8").catch(() => undefined);

        if (undefined !== table)
            await writeFile(this.file(target, ".txt"), renamedGlyphTable(table, place.name, newName));

        return "";
    }

    private async remove(name: string): Promise<string>
    {
        const place = await this.place(name);

        if (!place)
            return "There's no bitmap font named " + name + ".";

        for (const file of [this.file(place, ".bechaml"), this.file(place, ".txt"), ...(await this.pages(place)).map(page => path.join(this._folder, place.folder, page))])
            await rm(file, { force: true });

        await this.removeEmptyFolder(place);
        return "";
    }

    //The pages lying beside the font, <Name>_<number>.png or .i4, also those its table names no more
    private async pages(place: Place): Promise<string[]>
    {
        const entries = await readdir(path.join(this._folder, place.folder)).catch(() => []);
        return entries.filter(entry => entry.startsWith(place.name + "_") && /^\d+\.(png|i4)$/.test(entry.slice(place.name.length + 1)));
    }

    private async place(name: string): Promise<Place | undefined>
    {
        return (await this.places()).find(place => name.toLowerCase() === place.name.toLowerCase());
    }

    private async bake(place: Place): Promise<{ problem: string; warnings: string[] }>
    {
        const recipe = readRecipe(await readFile(this.file(place, ".bechaml"), "utf8"), place.name + ".bechaml");

        if ("problem" in recipe)
            return { problem: recipe.problem, warnings: [] };

        const folder = await mkdtemp(path.join(os.tmpdir(), "roux-bitmap-font-"));

        try
        {
            const job = await this.job(place.name, recipe, folder);

            if ("problem" in job)
                return { problem: job.problem, warnings: [] };

            const baked = await this._bake(job.text);

            if (baked.problem)
                return { problem: baked.problem, warnings: baked.warnings };

            //In place only once all of it is baked. A page the font no longer has goes
            for (const page of await this.pages(place))
                await rm(path.join(this._folder, place.folder, page), { force: true });

            for (const file of (await readdir(folder)).filter(entry => /\.(png|i4)$/.test(entry)))
                await copyFile(path.join(folder, file), path.join(this._folder, place.folder, file));

            await writeFile(this.file(place, ".txt"), withRecipeStamp(await readFile(path.join(folder, place.name + ".txt"), "utf8"), recipeStamp(recipe)));
            return { problem: "", warnings: baked.warnings };
        }
        finally
        {
            await rm(folder, { recursive: true, force: true });
        }
    }

    //FontCartographer's job file. Each block with its own font, the fallbacks as the chain after it
    private async job(name: string, recipe: BitmapFontRecipe, output: string): Promise<{ text: string } | { problem: string }>
    {
        if (0 === recipe.blocks.length)
            return { problem: "It has no blocks." };

        const slashes = (file: string) => file.split(path.sep).join("/");
        const isPicked = (font: BitmapFontSource) => Boolean(font.file || font.family);
        const lines = ["Name " + name, "Output " + slashes(output), "Size " + recipe.size, "Encoding " + recipe.encoding, "Format " + recipe.format + " " + recipe.bitDepth];

        for (const [index, fallback] of recipe.fallbacks.entries())
        {
            if (!isPicked(fallback))
                return { problem: "Fallback " + (index + 1) + " has no font yet." };

            const font = await this._findFont(fallback, "Fallback " + (index + 1));
            lines.push("Font " + font.faceIndex + " " + slashes(font.file));
        }

        for (const block of recipe.blocks)
        {
            const range = unicodeBlocks.find(entry => entry.name === block.block);

            if (!range)
                return { problem: "There's no Unicode block named " + block.block + "." };

            if (!isPicked(block))
                return { problem: block.block + " has no font yet." };

            const font = await this._findFont(block, block.block);
            lines.push("Block " + range.first + " " + range.last + " " + font.faceIndex + " " + slashes(font.file));
        }

        return { text: lines.join("\n") + "\n" };
    }

    //One after another. An edit waits for a bake to end, so a font's files never change under it
    private serialized<T>(task: () => Promise<T>): Promise<T>
    {
        const result = this._queue.then(task);
        this._queue = result.catch(() => undefined);
        return result;
    }
}

//Every font by name, the first asset folder's before the others'. A name is one font everywhere
export async function bitmapFontPlaces(projectFolder: string, assetFolders: readonly string[]): Promise<Place[]>
{
    const places = new Map<string, Place>();

    for (const assetFolder of assetFolders)
    {
        const root = bitmapRoot(assetFolder);
        const folders = (await readdir(path.join(projectFolder, root), { withFileTypes: true }).catch(() => [])).filter(entry => entry.isDirectory()).map(entry => root + "/" + entry.name);

        //The root last. A font lies there loose from before each had its folder or put there by hand
        for (const folder of [...folders, root])
        {
            for (const entry of await readdir(path.join(projectFolder, folder), { withFileTypes: true }).catch(() => []))
            {
                const extension = path.extname(entry.name).toLowerCase();
                const name = path.basename(entry.name, path.extname(entry.name));

                if (entry.isFile() && (".bechaml" === extension || ".txt" === extension) && !places.has(name.toLowerCase()))
                    places.set(name.toLowerCase(), { name: name, folder: folder, root: root });
            }
        }
    }

    return [...places.values()].sort((first, second) => first.name.localeCompare(second.name));
}

//A baked font's glyph table in the built app whose Assets folder holds what the project's asset folders do
export function runtimeGlyphTable(place: Place): string
{
    return "Assets/" + place.folder.slice(place.root.length - bitmapFontFolder.length) + "/" + place.name + ".txt";
}

function bitmapRoot(assetFolder: string): string
{
    return assetFolder.replace(/\\/g, "/").replace(/\/+$/, "") + "/" + bitmapFontFolder;
}

function ownPlace(name: string, root: string): Place
{
    return { name: name, folder: root + "/" + name, root: root };
}

function readRecipe(text: string, fileName: string): BitmapFontRecipe | { problem: string }
{
    const document = parseBechaml(text);
    const { recipe, problems } = readBitmapFont(document, fileName);
    const first = toFileProblems(text, [...document.diagnostics, ...problems])[0];

    if (first)
        return { problem: fileName + ", line " + first.line + ": " + first.message };

    const mistake = bitmapFontMistake(recipe);
    return mistake ? { problem: fileName + ": " + mistake } : recipe;
}

//Names the recipe a table was baked from, whatever the file's layout and comments
function recipeStamp(recipe: BitmapFontRecipe): string
{
    const font = (source: BitmapFontSource) => [source.file ?? "", source.family ?? "", source.style ?? "", source.face ?? 0];
    const content: unknown[] = [recipe.size, recipe.encoding, recipe.blocks.map(block => [block.block, ...font(block)]), recipe.fallbacks.map(font)];

    //8 bit PNGs were all there was at first. A font baked then still has the recipe's stamp
    if ("PNG" !== recipe.format || 8 !== recipe.bitDepth)
        content.push(recipe.format, recipe.bitDepth);

    return createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 16);
}

//Where the baked files don't fit their recipe. A size a pixel off is a warning, more an error, and so is another encoding
//(user, 2026-12-22): the text's codes would show other characters
function differences(recipe: BitmapFontRecipe, table: GlyphTable): BitmapFontInfo["problems"]
{
    const problems: BitmapFontInfo["problems"] = [];

    if (table.encoding !== recipe.encoding)
        problems.push({ severity: "error", text: "It's baked in " + (table.encoding || "no encoding") + ", but its recipe says " + recipe.encoding + ". Generate it again." });

    if (table.size !== recipe.size)
        problems.push({ severity: 1 === Math.abs(table.size - recipe.size) ? "warning" : "error", text: "It's baked at " + table.size + " px, but its recipe says " + recipe.size + " px. Generate it again." });

    if (table.format !== recipe.format || table.bitDepth !== recipe.bitDepth)
        problems.push({ severity: "warning", text: "Its pages are " + formatName(table) + ", but its recipe says " + formatName(recipe) + ". Generate it again." });

    if (0 === problems.length && table.recipe && table.recipe !== recipeStamp(recipe))
        problems.push({ severity: "warning", text: "Its recipe changed since it was generated." });

    return problems;
}

function formatName(font: { format: string; bitDepth: number }): string
{
    return "PNG" === font.format ? font.bitDepth + " bit PNG" : font.format;
}
