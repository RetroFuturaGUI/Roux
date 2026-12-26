/*
   Writes FontCartographer/Source/EncodingTablesData.cpp and packages/core/src/fonts/EncodingCharacters.ts. Every table has two
   sources, and nothing is written when they differ
   - ISO 8859: Unicode's 8859-<part>.TXT (https://www.unicode.org/Public/MAPPINGS/ISO8859/), checked against Node's decoders.
     Node has none for part 16, which is checked against MorphText (https://github.com/CosmoCortney/MorphText). MorphText's
     others hold a placeholder where a part has no character, and older editions of parts 7 and 8, so they aren't used;
   - KS X 1001: MorphText's _ks_x_1001_map (MorphText/Lookup.hpp), checked against Node's EUC-KR decoder;
   - GB2312 and Big5: Node's GBK and Big5 decoders, which hold later additions too. Only the standards' own rows are taken,
     and they have to hold as many characters as the standards do.
   node tools/MakeEncodingTables.mjs <Lookup.hpp> <folder with 8859-2.TXT to 8859-16.TXT>
*/
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [lookupFile, isoFolder] = process.argv.slice(2);

if (!lookupFile || !isoFolder)
{
    console.error("Usage: node tools/MakeEncodingTables.mjs <MorphText's Lookup.hpp> <folder with Unicode's 8859-<part>.TXT>");
    process.exit(1);
}

const hex = value => "0x" + value.toString(16).toUpperCase().padStart(4, "0");
const isPrivate = codePoint => 0xE000 <= codePoint && 0xF8FF >= codePoint;
const lookup = readFileSync(lookupFile, "utf8");

function morphText(name)
{
    const start = lookup.indexOf(name + "[] = {");

    if (-1 === start)
        throw new Error(lookupFile + " has no " + name + ".");

    const body = lookup.slice(lookup.indexOf("{", start) + 1, lookup.indexOf("};", start)).replace(/\/\/[^\n]*/g, "");
    return [...body.matchAll(/0x([0-9A-Fa-f]+)/g)].map(match => parseInt(match[1], 16));
}

//The character Node reads from a code. undefined for none, and for the private ones a decoder gives to codes without a character
function decode(decoder, code)
{
    try
    {
        const characters = [...decoder.decode(0xFF < code ? Uint8Array.of(code >> 8, code & 0xFF) : Uint8Array.of(code))];
        const codePoint = 1 === characters.length ? characters[0].codePointAt(0) : undefined;
        return undefined === codePoint || isPrivate(codePoint) ? undefined : codePoint;
    }
    catch
    {
        return undefined;
    }
}

const differences = [];

function compare(name, code, first, second)
{
    if (first !== second)
        differences.push(name + " " + hex(code) + ": " + (undefined === first ? "none" : hex(first)) + " and " + (undefined === second ? "none" : hex(second)));
}

//The upper 96 codes of each part, 0 for one without a character. The codes below 0xA0 are their own code points
const isoParts = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15, 16];
const isoTables = new Map();

for (const part of isoParts)
{
    const file = path.join(isoFolder, "8859-" + part + ".TXT");
    const table = new Map([...readFileSync(file, "utf8").matchAll(/^0x([0-9A-F]{2})\s+0x([0-9A-F]{4})/gm)].map(match => [parseInt(match[1], 16), parseInt(match[2], 16)]));
    const decoder = 16 === part ? undefined : new TextDecoder("iso-8859-" + part, { fatal: true });
    const morph = 16 === part ? morphText("_iso8859_16_map") : [];

    for (let code = 0; 0x100 > code; ++code)
    {
        if (0xA0 > code)
            compare(file, code, table.get(code), code);
        else
            compare("ISO 8859-" + part, code, table.get(code), decoder ? decode(decoder, code) : morph[code - 0xA0]);
    }

    isoTables.set(part, Array.from({ length: 96 }, (_, index) => table.get(0xA0 + index) ?? 0));
}

//Two-byte codes, each pair of first and last code within one lead byte
function rows(firstLead, lastLead, firstTrail, lastTrail)
{
    return Array.from({ length: lastLead - firstLead + 1 }, (_, index) => [(firstLead + index) << 8 | firstTrail, (firstLead + index) << 8 | lastTrail]);
}

function decodeRows(decoder, ranges)
{
    const codes = new Map(); //code -> code point

    for (const [first, last] of ranges)
    {
        for (let code = first; last >= code; ++code)
        {
            const codePoint = decode(decoder, code);

            if (undefined !== codePoint)
                codes.set(code, codePoint);
        }
    }

    return codes;
}

const ksX1001 = new Map();
const ksDecoder = new TextDecoder("euc-kr", { fatal: true });
const ksTable = morphText("_ks_x_1001_map"); //dense from 0xA1A0

for (const [first, last] of rows(0xA1, 0xFE, 0xA1, 0xFE))
{
    for (let code = first; last >= code; ++code)
    {
        const codePoint = ksTable[code - 0xA1A0] || undefined;
        compare("KS X 1001", code, codePoint, decode(ksDecoder, code));

        if (undefined !== codePoint)
            ksX1001.set(code, codePoint);
    }
}

//GBK put more characters into the gaps of GB2312's symbol rows, so those are named one by one
const gb2312 = decodeRows(new TextDecoder("gbk", { fatal: true }),
[
    [0xA1A1, 0xA1FE], [0xA2B1, 0xA2E2], [0xA2E5, 0xA2EE], [0xA2F1, 0xA2FC], [0xA3A1, 0xA3FE], [0xA4A1, 0xA4F3], [0xA5A1, 0xA5F6],
    [0xA6A1, 0xA6B8], [0xA6C1, 0xA6D8], [0xA7A1, 0xA7C1], [0xA7D1, 0xA7F1], [0xA8A1, 0xA8BA], [0xA8C5, 0xA8E9], [0xA9A4, 0xA9EF],
    ...rows(0xB0, 0xD6, 0xA1, 0xFE), [0xD7A1, 0xD7F9], ...rows(0xD8, 0xF7, 0xA1, 0xFE)
]);

const isBig5 = code => (0xA140 <= code && 0xA3BF >= code) || (0xA440 <= code && 0xC67E >= code) || (0xC940 <= code && 0xF9D5 >= code);
const big5 = new Map([...decodeRows(new TextDecoder("big5", { fatal: true }), [...rows(0xA1, 0xF9, 0x40, 0x7E), ...rows(0xA1, 0xF9, 0xA1, 0xFE)])].filter(([code]) => isBig5(code)));

for (const [name, codes, count] of [["KS X 1001", ksX1001, 8224], ["GB2312", gb2312, 7445], ["Big5", big5, 13461]])
{
    if (count !== codes.size)
        differences.push(name + " has " + codes.size + " characters instead of " + count + ".");
}

if (0 < differences.length)
{
    console.error("The sources differ at " + differences.length + " places:\n" + differences.slice(0, 40).join("\n"));
    process.exit(1);
}

//Two of Big5's ideographs are among its symbols too. Windows encodes to the ideograph, the higher code
function byCodePoint(codes)
{
    const pairs = new Map([...codes].sort((left, right) => left[0] - right[0]).map(([code, codePoint]) => [codePoint, code]));
    return [...pairs].sort((left, right) => left[0] - right[0]);
}

const twoByteTables = new Map([["KS-X-1001", byCodePoint(ksX1001)], ["GB2312", byCodePoint(gb2312)], ["Big5", byCodePoint(big5)]]);

function numberLines(values, indent)
{
    const lines = [];

    for (let index = 0; index < values.length; index += 16)
        lines.push(indent + values.slice(index, index + 16).map(hex).join(", ") + ",");

    lines[lines.length - 1] = lines[lines.length - 1].slice(0, -1);
    return lines;
}

const arrays = (name, encoding) =>
[
    "FONTCARTOGRAPHER_INLINE const char16_t FontCartographer::EncodingTables::_" + name + "CodePoints[EncodingTables::" + name[0].toUpperCase() + name.slice(1) + "Count] =",
    "{",
    ...numberLines(twoByteTables.get(encoding).map(([codePoint]) => codePoint), "    "),
    "};",
    "",
    "FONTCARTOGRAPHER_INLINE const uint16_t FontCartographer::EncodingTables::_" + name + "Codes[EncodingTables::" + name[0].toUpperCase() + name.slice(1) + "Count] =",
    "{",
    ...numberLines(twoByteTables.get(encoding).map(([, code]) => code), "    "),
    "};"
];

const source =
[
    "#include \"EncodingTables.hpp\"",
    "",
    "//Made by Roux's tools/MakeEncodingTables.mjs: run it again rather than editing this by hand. EncodingTables.hpp's counts must",
    "//match the arrays' sizes.",
    "",
    "//ISO 8859's parts, the code points of 0xA0 to 0xFF, 0 where a part has no character. From Unicode's 8859-<part>.TXT",
    "//(https://www.unicode.org/Public/MAPPINGS/ISO8859/), Copyright 2015 Unicode, Inc., used under the terms at",
    "//https://www.unicode.org/terms_of_use.html.",
    "FONTCARTOGRAPHER_INLINE const char16_t FontCartographer::EncodingTables::_iso8859[EncodingTables::Iso8859PartCount][EncodingTables::Iso8859CodeCount] =",
    "{",
    ...isoParts.flatMap((part, index) => ["    { //ISO 8859-" + part, ...numberLines(isoTables.get(part), "        "), "    }" + (isoParts.length - 1 > index ? "," : "")]),
    "};",
    "",
    "//Each pair of arrays below is sorted by code point and holds only two-byte codes.",
    "",
    "//KS X 1001, from MorphText's table (https://github.com/CosmoCortney/MorphText), checked against Node's EUC-KR decoder.",
    ...arrays("ksX1001", "KS-X-1001"),
    "",
    "//GB2312, from the standard's own rows of Node's GBK decoder.",
    ...arrays("gb2312", "GB2312"),
    "",
    "//Big5 as of 1984, from the same rows of Node's Big5 decoder. Of a character with two codes, the one Windows encodes to.",
    ...arrays("big5", "Big5"),
    ""
];

const root = fileURLToPath(new URL("..", import.meta.url));
writeFileSync(root + "FontCartographer/Source/EncodingTablesData.cpp", source.join("\r\n"), "ascii"); //FontCartographer's files are CRLF

function ranges(codePoints)
{
    const result = [];

    for (const codePoint of [...codePoints].sort((left, right) => left - right))
    {
        const last = result[result.length - 1];

        if (last && last[1] + 1 === codePoint)
            last[1] = codePoint;
        else
            result.push([codePoint, codePoint]);
    }

    return result;
}

const sequence = count => Array.from({ length: count }, (_, index) => index);
const stored =
[
    ...isoParts.map(part => ["ISO8859-" + part, [...sequence(0xA0), ...isoTables.get(part).filter(codePoint => 0 !== codePoint)]]),
    ...[...twoByteTables].map(([name, pairs]) => [name, [...sequence(0x80), ...pairs.map(([codePoint]) => codePoint)]])
];

const characters =
[
    "//Made by tools/MakeEncodingTables.mjs, with FontCartographer's EncodingTablesData.cpp. Run it again rather than editing",
    "//this by hand. The code points each encoding stores (as first-last pairs, both included) sorted. The names are App",
    "//Settings' <Encoding> values",
    "",
    "export const encodingTableRanges: Readonly<Record<string, readonly number[]>> =",
    "{",
    ...stored.flatMap(([name, codePoints], index) => ["    \"" + name + "\":", "    [", ...numberLines(ranges(codePoints).flat(), "        "), "    ]" + (stored.length - 1 > index ? "," : "")]),
    "};",
    ""
];

writeFileSync(root + "packages/core/src/fonts/EncodingCharacters.ts", characters.join("\n"), "ascii");
console.log("ISO 8859: " + isoParts.map(part => part + " (" + isoTables.get(part).filter(codePoint => 0 !== codePoint).length + ")").join(", ") + " upper characters.");
console.log([...twoByteTables].map(([name, pairs]) => name + ": " + pairs.length + " characters").join(", ") + ".");
