/* 
   Writes packages/core/src/fonts/UnicodeBlocks.ts from Unicode's Blocks.txt and DerivedGeneralCategory.txt.
   For a new Unicode version, download both from https://www.unicode.org/Public/UCD/latest/ucd/ and run it again:
   node tools/MakeUnicodeBlocks.mjs <Blocks.txt> <DerivedGeneralCategory.txt>
*/
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const [blocksFile, categoriesFile] = process.argv.slice(2);

if (!blocksFile || !categoriesFile)
{
    console.error("Usage: node tools/MakeUnicodeBlocks.mjs <Blocks.txt> <DerivedGeneralCategory.txt>");
    process.exit(1);
}

const blocksText = readFileSync(blocksFile, "utf8");
const version = /^# Blocks-([\d.]+)\.txt/m.exec(blocksText)?.[1] ?? "?";
const blocks = [];

for (const line of blocksText.split(/\r?\n/))
{
    const match = /^([0-9A-F]+)\.\.([0-9A-F]+); (.+)$/.exec(line.trim());

    if (match)
        blocks.push({ first: parseInt(match[1], 16), last: parseInt(match[2], 16), name: match[3], drawable: 0 });
}

const undrawable = new Set(["Cn", "Cc", "Cs"]);

for (const line of readFileSync(categoriesFile, "utf8").split(/\r?\n/))
{
    const match = /^([0-9A-F]+)(?:\.\.([0-9A-F]+))?\s*; (\w+)/.exec(line);

    if (!match || undrawable.has(match[3]))
        continue;

    const first = parseInt(match[1], 16);
    const last = match[2] ? parseInt(match[2], 16) : first;

    for (const block of blocks)
        block.drawable += Math.max(0, Math.min(last, block.last) - Math.max(first, block.first) + 1);
}

const hex = number => "0x" + number.toString(16).toUpperCase().padStart(4, "0");
const lines =
[
    "//Made by tools/MakeUnicodeBlocks.mjs from Unicode " + version + "'s Blocks.txt and DerivedGeneralCategory.txt: for a new Unicode",
    "//version, run it again rather than editing this by hand. drawable counts a block's assigned characters except controls",
    "//and surrogates, which no font draws.",
    "",
    "export interface UnicodeBlock",
    "{",
    "    readonly name: string;",
    "    readonly first: number;",
    "    readonly last: number;",
    "    readonly drawable: number;",
    "}",
    "",
    "export const unicodeVersion = \"" + version + "\";",
    "",
    "//[first, last, drawable, name]",
    "const table: readonly (readonly [number, number, number, string])[] =",
    "[",
    ...blocks.map((block, index) => "    [" + hex(block.first) + ", " + hex(block.last) + ", " + block.drawable + ", " + JSON.stringify(block.name) + "]" + (index + 1 < blocks.length ? "," : "")),
    "];",
    "",
    "export const unicodeBlocks: readonly UnicodeBlock[] = table.map(([first, last, drawable, name]) => ({ name: name, first: first, last: last, drawable: drawable }));",
    ""
];

const output = fileURLToPath(new URL("../packages/core/src/fonts/UnicodeBlocks.ts", import.meta.url));
writeFileSync(output, lines.join("\n"));
console.log("Wrote " + blocks.length + " blocks of Unicode " + version + " to " + output);