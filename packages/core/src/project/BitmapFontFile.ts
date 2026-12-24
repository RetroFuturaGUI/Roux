import type { BitmapFontBlock, BitmapFontRecipe, BitmapFontSource } from "@retrofuturagui/roux-protocol";
import { formatInteger, formatString } from "../bechaml/Edit.js";
import { BechamlEditor, stringAttribute } from "../bechaml/Editor.js";
import { parseBechaml } from "../bechaml/Parser.js";
import type { Diagnostic, Document, Element } from "../bechaml/Syntax.js";
import { unicodeBlocks } from "../fonts/UnicodeBlocks.js";
import { bitmapEncodings, bitmapFormats } from "./Catalog.js";
import { duplicate, ValueReader } from "./Values.js";

/*
  A bitmap font's recipe (.bechaml plan 4.1): Resources/Fonts/Bitmap/Text/Text.bechaml, beside the Text.txt and
  Text_0.png FontCartographer bakes from it. The file's name is the font's.
  <BitmapFont Size=16 Encoding="ShiftJIS-CP932" Format="I4">
      <Block File="Fonts/Arial/arial.ttf">"Basic Latin"</Block>
      <Block Family="Yu Gothic" Style="Regular">"Hiragana"</Block>
      <Fallback Family="Segoe UI Symbol"/>
  </BitmapFont>
  Format="PNG" comes with a BitDepth= of 1, 2, 4 or 8. Without a Format it's an 8 bit PNG
*/

//It names the font's files, so it keeps to what every file system takes
const namePattern = /^[A-Za-z0-9](?:[A-Za-z0-9 _-]*[A-Za-z0-9_-])?$/;
const largestSize = 512;

export function readBitmapFont(document: Document, fileName: string): { recipe: BitmapFontRecipe; problems: Diagnostic[] }
{
    const root = document.root;
    const reader = new ValueReader();
    reader.rootIs(root, "BitmapFont", fileName);
    const recipe: BitmapFontRecipe = { size: 0, encoding: bitmapEncodings[0]!, format: "PNG", bitDepth: 8, blocks: [], fallbacks: [] };

    if (!root)
        return { recipe: recipe, problems: reader.problems };

    const size = root.attributes.find(attribute => "Size" === attribute.name);
    recipe.size = Number(reader.numberText(size?.value, "A bitmap font's size"));
    recipe.encoding = stringAttribute(root, "Encoding") ?? recipe.encoding;
    recipe.format = stringAttribute(root, "Format") ?? recipe.format;
    const bitDepth = root.attributes.find(attribute => "BitDepth" === attribute.name);
    recipe.bitDepth = bitDepth ? Number(reader.numberText(bitDepth.value, "A bitmap font's bit depth")) : bitmapFormats[recipe.format]?.[0] ?? 0;

    for (const child of root.elements)
    {
        if ("Block" === child.name)
            recipe.blocks.push({ block: reader.string(child, "\"Basic Latin\""), ...readSource(child, reader) });
        else if ("Fallback" === child.name)
            recipe.fallbacks.push(readSource(child, reader));
        else
            reader.problems.push({ start: (child.nameToken ?? child).start, end: (child.nameToken ?? child).end, message: "<BitmapFont> holds <Block>s and <Fallback>s, not <" + child.name + ">." });
    }

    return { recipe: recipe, problems: reader.problems };
}

//A <Block>'s or <Fallback>'s font: File=, or Family= with Style=, and Face= for a collection
function readSource(element: Element, reader: ValueReader): BitmapFontSource
{
    const source: BitmapFontSource = {};

    for (const key of ["file", "family", "style"] as const)
    {
        const value = stringAttribute(element, key.charAt(0).toUpperCase() + key.slice(1));

        if (undefined !== value)
            source[key] = value;
    }

    const face = element.attributes.find(attribute => "Face" === attribute.name);
    const faceText = reader.numberText(face?.value, "A font's face");

    if (faceText)
        source.face = Number(faceText);

    return source;
}

//These check that a value from outside has its shape, so the rest of the core can trust the types
export function isBitmapFontRecipe(value: unknown): value is BitmapFontRecipe
{
    if ("object" !== typeof value || null === value)
        return false;

    const recipe = value as Partial<BitmapFontRecipe>;
    return "number" === typeof recipe.size && "string" === typeof recipe.encoding && "string" === typeof recipe.format && "number" === typeof recipe.bitDepth && Array.isArray(recipe.blocks) && recipe.blocks.every(isBitmapFontBlock) && Array.isArray(recipe.fallbacks) && recipe.fallbacks.every(isBitmapFontSource);
}

export function isBitmapFontBlock(value: unknown): value is BitmapFontBlock
{
    return isBitmapFontSource(value) && "string" === typeof (value as Partial<BitmapFontBlock>).block;
}

export function isBitmapFontSource(value: unknown): value is BitmapFontSource
{
    if ("object" !== typeof value || null === value)
        return false;

    const source = value as Record<string, unknown>;
    const isOptionalString = (key: string) => undefined === source[key] || "string" === typeof source[key];
    return isOptionalString("file") && isOptionalString("family") && isOptionalString("style") && (undefined === source.face || Number.isInteger(source.face));
}

//Empty when the name can be a font's, else why it can't
export function bitmapFontNameMistake(name: string): string
{
    return namePattern.test(name) ? "" : "A bitmap font's name is letters, digits, spaces, _ and -, and starts with a letter or digit: it names its files too.";
}

//Empty when the recipe can be written, else why it cannot. A block or fallback may still lack its font so the tab adds it first and the font after. Generating reports it!
export function bitmapFontMistake(recipe: BitmapFontRecipe): string
{
    if (!Number.isInteger(recipe.size) || 1 > recipe.size || largestSize < recipe.size)
        return "A size is a whole number of pixels from 1 to " + largestSize + ", such as 16.";

    if (!bitmapEncodings.includes(recipe.encoding))
        return "There's no encoding " + recipe.encoding + ". They are " + bitmapEncodings.join(", ") + ".";

    const bitDepths = Object.hasOwn(bitmapFormats, recipe.format) ? bitmapFormats[recipe.format]! : undefined;

    if (!bitDepths)
        return "There's no format " + recipe.format + ". They are " + Object.keys(bitmapFormats).join(", ") + ".";

    if (!bitDepths.includes(recipe.bitDepth))
        return recipe.format + " has " + bitDepths.toSorted((first, second) => first - second).join(", ").replace(/, (\d+)$/, " or $1") + " bits per pixel, not " + recipe.bitDepth + ".";

    for (const block of recipe.blocks)
    {
        if (!unicodeBlocks.some(entry => entry.name === block.block))
            return "There's no Unicode block named " + block.block + ".";
    }

    for (const [owner, source] of [...recipe.blocks.map(block => [block.block, block] as const), ...recipe.fallbacks.map((fallback, index) => ["Fallback " + (index + 1), fallback] as const)])
    {
        const mistake = sourceMistake(source, owner);

        if (mistake)
            return mistake;
    }

    const twice = duplicate(recipe.blocks.map(block => block.block));

    if (undefined !== twice)
        return twice + " is listed twice.";

    const fallbackTwice = duplicate(recipe.fallbacks.map(sourceText).filter(text => "" !== text));
    return undefined === fallbackTwice ? "" : "The fallback " + fallbackTwice + " is listed twice.";
}

//Why a block's or fallback's font cannot be written. Named as owner, empty when it can
function sourceMistake(source: BitmapFontSource, owner: string): string
{
    if (source.file && source.family)
        return owner + " takes a font file or an installed family, not both.";

    if (undefined !== source.file && !isAssetPath(source.file))
        return owner + "'s font file is a path relative to an asset folder, with /.";

    if (undefined !== source.family && "" === source.family.trim())
        return owner + "'s installed font needs a family.";

    if (undefined !== source.style && undefined === source.family)
        return owner + " has a style without a family.";

    if (undefined !== source.face && 0 > source.face)
        return owner + "'s face is a number from 0.";

    return "";
}

//"Fonts/Arial/arial.ttf", "Yu Gothic Regular", with ", face 1" for a collection's other face. "" without a font
function sourceText(source: BitmapFontSource): string
{
    const name = source.file ?? (source.family ? source.family + (source.style ? " " + source.style : "") : "");
    return name && source.face ? name + ", face " + source.face : name;
}

//Relative, with /, inside its folder.
function isAssetPath(file: string): boolean
{
    return "" !== file && !file.includes("\\") && !/^[A-Za-z]:|^\//.test(file) && file.split("/").every(part => "" !== part.trim() && "." !== part && ".." !== part);
}

//The recipe's file: source with what changed, or a new one. The blocks and fallbacks have no key, so when any of them
//changed they're all written anew in their order, and a comment between them goes with them
export function bitmapFontText(recipe: BitmapFontRecipe, source = "<BitmapFont>\n</BitmapFont>\n"): { text: string } | { message: string }
{
    const mistake = bitmapFontMistake(recipe);

    if (mistake)
        return { message: mistake };

    const document = parseBechaml(source);
    const old = readBitmapFont(document, "The recipe").recipe;
    const editor = new BechamlEditor(document);
    editor.setAttribute([], "Size", formatInteger(recipe.size));
    editor.setAttribute([], "Encoding", formatString(recipe.encoding));
    editor.setAttribute([], "Format", formatString(recipe.format));

    if (1 < bitmapFormats[recipe.format]!.length)
        editor.setAttribute([], "BitDepth", formatInteger(recipe.bitDepth));
    else
        editor.removeAttribute([], "BitDepth");

    if (JSON.stringify([old.blocks, old.fallbacks].map(sources => sources.map(sourceElement))) !== JSON.stringify([recipe.blocks, recipe.fallbacks].map(sources => sources.map(sourceElement))))
    {
        for (const name of ["Block", "Fallback"])
        {
            while (!editor.refusal && editor.find([{ name: name }]))
                editor.remove([{ name: name }]);
        }

        for (const child of [...recipe.blocks, ...recipe.fallbacks])
            editor.append([], sourceElement(child));
    }

    if (editor.refusal)
        return { message: "Can't write this: " + (editor.refusal[0]?.message ?? "the file would have an error.") };

    return { text: editor.text };
}

//<Block File="Fonts/Arial/arial.ttf">"Basic Latin"</Block>, <Fallback Family="Yu Gothic" Style="Regular" Face=1/>
function sourceElement(source: BitmapFontBlock | BitmapFontSource): string
{
    let attributes = "";

    if (source.file)
        attributes += " File=" + formatString(source.file);

    if (source.family)
        attributes += " Family=" + formatString(source.family) + (source.style ? " Style=" + formatString(source.style) : "");

    if (source.face)
        attributes += " Face=" + formatInteger(source.face);

    return "block" in source ? "<Block" + attributes + ">" + formatString(source.block) + "</Block>" : "<Fallback" + attributes + "/>";
}
