/*
   Writes packages/core/src/disc/GameIdTables.ts from saved copies of two lists:
   - The publishers' codes: the Dolphin wiki's page on game IDs (https://wiki.dolphin-emu.org/index.php?title=GameIDs, CC BY-SA);
   - The taken game codes: Dolphin's Data/Sys/wiitdb-en.txt, which GameTDB makes (https://www.gametdb.com).
   Only codes are written, never the name of a game or a company.
   node tools/MakeGameIdTables.mjs <GameIDs.html> <wiitdb-en.txt>
*/
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const [pageFile, titlesFile] = process.argv.slice(2);

if (!pageFile || !titlesFile)
{
    console.error("Usage: node tools/MakeGameIdTables.mjs <the wiki's GameIDs.html> <Dolphin's wiitdb-en.txt>");
    process.exit(1);
}

const page = readFileSync(pageFile, "utf8");

//The codes in the first column of the first table below a heading
function codesBelow(heading)
{
    const start = page.search(new RegExp("<h2[^>]*>(?:<[^>]*>|\\s)*" + heading));
    const table = page.slice(page.indexOf("<table", start), page.indexOf("</table>", start));

    if (-1 === start || !table)
        throw new Error(pageFile + " has no table below " + heading + ".");

    return [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].slice(1).map(row => (/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/.exec(row[1])?.[1] ?? "").replace(/<[^>]*>/g, "").trim());
}

const publishers = new Set();

for (const code of codesBelow("Publisher code"))
{
    if (!/^[A-Za-z0-9]{2}$/.test(code) || publishers.has(code))
        throw new Error("The publisher table has an unexpected code: " + code);

    publishers.add(code);
}

//5d, beside 5D, is only in a note on the page, as part of the ID GNHE5d
if (!page.includes("GNHE5d"))
    throw new Error(pageFile + " no longer has the publisher code 5d.");

publishers.add("5d");

//The regions are bound to consoles by hand, in GameIds.ts, which has to know every letter on the page
const regions = readFileSync(fileURLToPath(new URL("../packages/core/src/disc/GameIds.ts", import.meta.url)), "utf8");
const missing = codesBelow("Region Code").filter(letter => !regions.includes("letter: \"" + letter + "\""));

if (0 < missing.length)
    throw new Error("GameIds.ts lacks the wiki's region letters " + missing.join(", ") + ".");

//Six characters are a disc's ID; the shorter ones are titles of the Wii
const taken = new Map([..."GDPU"].map(system => [system, new Set()]));

for (const [, system, code] of readFileSync(titlesFile, "utf8").matchAll(/^([A-Za-z0-9])([A-Za-z0-9]{2})[A-Za-z0-9]{3} = /gm))
    taken.get(system)?.add(code);

for (const [system, codes] of taken)
{
    if (0 === codes.size)
        throw new Error(titlesFile + " has no disc of the system " + system + ".");
}

//The codes as one string over several lines, sorted
function wrapped(codeSet, indent)
{
    const codes = [...codeSet].sort((left, right) => left < right ? -1 : 1);
    const lines = [];

    for (let index = 0; index < codes.length; index += 40)
        lines.push(indent + "\"" + codes.slice(index, index + 40).join(" ") + (index + 40 < codes.length ? " \" +" : "\""));

    return lines.join("\n");
}

const output =
[
    "//Made by tools/MakeGameIdTables.mjs. Run it again rather than editing this by hand. Bare codes on purpose, without the",
    "//names of games or companies. Case matters: 5D and 5d are two publishers",
    "",
    "//The publishers' codes in use, from the Dolphin wiki's page on game IDs",
    "//(https://wiki.dolphin-emu.org/index.php?title=GameIDs, CC BY-SA)",
    "export const publisherCodes: ReadonlySet<string> = new Set((",
    wrapped(publishers, "    ") + ").split(\" \"));",
    "",
    "//The two characters of every game known on a disc, by system letter, from GameTDB's list (https://www.gametdb.com) as Dolphin ships it",
    "export const takenGameCodes: Readonly<Record<string, ReadonlySet<string>>> =",
    "{",
    [...taken].map(([system, codes]) => "    " + system + ": new Set((\n" + wrapped(codes, "        ") + ").split(\" \"))").join(",\n"),
    "};",
    ""
];

const file = fileURLToPath(new URL("../packages/core/src/disc/GameIdTables.ts", import.meta.url));
writeFileSync(file, output.join("\n"));
console.log("Wrote " + file + ": " + publishers.size + " publishers, " + [...taken].map(([system, codes]) => codes.size + " games for " + system).join(", ") + ".");
