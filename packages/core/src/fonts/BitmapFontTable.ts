import type { BitmapGlyph } from "@retrofuturagui/roux-protocol";
import { bitmapFormats } from "../project/Catalog.js";

//FontCartographer's glyph table (<Name>.txt), beside the pages (<Name>_0.png) it names:
//  FontCartographer 1
//  Name Title / Size 24 / Encoding ShiftJIS-CP932 / Format PNG 8, or Format I4 / Ascender, Descender, LineHeight
//  Pages 1, then one "Page <index> <width> <height> <file>" each
//  Glyphs 95, then "# code codePoint page x y width height bearingX bearingY advance" and one line per glyph.
//# starts a comment line; Roux adds one of its own at the end, naming the recipe the font was baked from

export interface GlyphTable
{
    size: number;
    encoding: string;
    format: string;
    bitDepth: number;
    ascender: number;
    lineHeight: number;
    pageFiles: string[];
    pageSizes: { width: number; height: number }[];
    glyphs: BitmapGlyph[];
    recipe: string; //the recipe's stamp, "" for a table Roux didn't bake
}

const recipePrefix = "# Roux recipe ";

//The table or why the text isn't one
export function readGlyphTable(text: string): GlyphTable | { problem: string }
{
    const all = text.replace(/^\uFEFF/, "").split(/\r?\n/).map(line => line.trim());
    const lines = all.filter(line => "" !== line && !line.startsWith("#"));

    if (!/^FontCartographer \d+$/.test(lines[0] ?? ""))
        return { problem: "It isn't a glyph table of FontCartographer's: its first line isn't \"FontCartographer 1\"." };

    const recipe = all.find(line => line.startsWith(recipePrefix))?.slice(recipePrefix.length) ?? "";
    const table: GlyphTable = { size: 0, encoding: "", format: "PNG", bitDepth: 8, ascender: 0, lineHeight: 0, pageFiles: [], pageSizes: [], glyphs: [], recipe: recipe };
    let isGlyphs = false;

    for (const line of lines.slice(1))
    {
        const parts = line.split(/\s+/);

        if (isGlyphs)
        {
            const [, codePoint, page, x, y, width, height, bearingX, bearingY, advance] = parts.map(Number);

            if (10 > parts.length || parts.some(part => !Number.isInteger(Number(part))))
                return { problem: "A glyph line reads \"" + line + "\"; it needs ten numbers." };

            table.glyphs.push({ codePoint: codePoint!, page: page!, x: x!, y: y!, width: width!, height: height!, bearingX: bearingX!, bearingY: bearingY!, advance: advance! });
            continue;
        }

        switch (parts[0])
        {
            case "Size":
                table.size = Number(parts[1]);
                break;
            case "Encoding":
                table.encoding = parts[1] ?? "";
                break;
            case "Format":
                table.format = parts[1] ?? "";
                table.bitDepth = Number(parts[2] ?? bitmapFormats[table.format]?.[0] ?? 0);
                break;
            case "Ascender":
                table.ascender = Number(parts[1]);
                break;
            case "LineHeight":
                table.lineHeight = Number(parts[1]);
                break;
            case "Page":
                if (5 > parts.length)
                    return { problem: "A page line reads \"" + line + "\"; it needs an index, a width, a height and a file." };

                table.pageFiles.push(parts.slice(4).join(" "));
                table.pageSizes.push({ width: Number(parts[2]), height: Number(parts[3]) });
                break;
            case "Glyphs":
                isGlyphs = true;
                break;
        }
    }

    if (!Number.isInteger(table.size) || 0 >= table.size)
        return { problem: "It names no size in pixels." };

    return table;
}

//The table's text with the stamp of the recipe it was baked from
export function withRecipeStamp(text: string, stamp: string): string
{
    return text.trimEnd() + "\n" + recipePrefix + stamp + "\n";
}

//The table's text for a font of another name. Its Name line and the pages it names
export function renamedGlyphTable(text: string, name: string, newName: string): string
{
    return text.split("\n").map(line =>
    {
        if (/^Name /.test(line))
            return "Name " + newName + (line.endsWith("\r") ? "\r" : "");

        const page = /^(Page \d+ \d+ \d+ )(.+?)(_\d+\.(?:png|i4)\r?)$/.exec(line);
        return page && name === page[2] ? page[1] + newName + page[3] : line;
    }).join("\n");
}

//The code points as sorted ranges, consecutive ones joined
export function rangesOfCodePoints(codePoints: readonly number[]): [number, number][]
{
    const ranges: [number, number][] = [];

    for (const codePoint of [...new Set(codePoints)].sort((left, right) => left - right))
    {
        const last = ranges[ranges.length - 1];

        if (last && last[1] + 1 === codePoint)
            last[1] = codePoint;
        else
            ranges.push([codePoint, codePoint]);
    }

    return ranges;
}
