/*
   Writes FontCartographer/Source/ShiftJisTable.cpp and packages/core/src/fonts/ShiftJisCharacters.ts from two tables
   - CP932: MorphText's _shift_jis_CP932_map (MorphText/Lookup.hpp in https://github.com/CosmoCortney/MorphText),
     checked against Node's Shift_JIS decoder before anything is written;
   - JIS X 0208: Unicode's SHIFTJIS.TXT (https://www.unicode.org/Public/MAPPINGS/OBSOLETE/EASTASIA/JIS/SHIFTJIS.TXT).
   node tools/MakeShiftJisTables.mjs <Lookup.hpp> <SHIFTJIS.TXT>
*/
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const [lookupFile, jisFile] = process.argv.slice(2);

if (!lookupFile || !jisFile)
{
    console.error("Usage: node tools/MakeShiftJisTables.mjs <MorphText's Lookup.hpp> <Unicode's SHIFTJIS.TXT>");
    process.exit(1);
}

//Trail bytes run from 0x40 to 0xFC without 0x7F
const isTrail = code => 0x40 <= (code & 0xFF) && 0x7F !== (code & 0xFF) && 0xFC >= (code & 0xFF);
const isUserDefined = code => 0xF040 <= code && 0xF9FC >= code;
const hex = value => "0x" + value.toString(16).toUpperCase().padStart(4, "0");

//MorphText's table is dense from 0x8140. 0xFF1F (fullwidth ?) marks an unassigned code, except at 0x8148 its own
const lookup = readFileSync(lookupFile, "utf8");
const start = lookup.indexOf("_shift_jis_CP932_map[] = {");

if (-1 === start)
    throw new Error(lookupFile + " has no _shift_jis_CP932_map.");

const body = lookup.slice(lookup.indexOf("{", start) + 1, lookup.indexOf("};", start)).replace(/\/\/[^\n]*/g, "");
const dense = [...body.matchAll(/0x([0-9A-Fa-f]+)/g)].map(match => parseInt(match[1], 16));
const cp932Codes = new Map(); //code -> code point.

dense.forEach((codePoint, index) =>
{
    const code = 0x8140 + index;

    if (isTrail(code) && (0xFF1F !== codePoint || 0x8148 === code))
        cp932Codes.set(code, codePoint);
});

//Node decodes WHATWG's Shift_JIS, which is CP932. MorphText's table lacks only the user-defined area, which the encoder computes
const decoder = new TextDecoder("shift_jis", { fatal: true });
const differences = [];

for (let code = 0x8140; 0xFCFC >= code; ++code)
{
    if (!isTrail(code) || isUserDefined(code) || (0xA0 <= code >> 8 && 0xDF >= code >> 8))
        continue;

    let decoded;

    try
    {
        const text = decoder.decode(Uint8Array.of(code >> 8, code & 0xFF));
        decoded = 1 === [...text].length ? text.codePointAt(0) : undefined;
    }
    catch
    {
        decoded = undefined;
    }

    if (cp932Codes.get(code) !== decoded)
        differences.push(hex(code) + ": MorphText " + (cp932Codes.has(code) ? hex(cp932Codes.get(code)) : "none") + ", Node " + (undefined === decoded ? "none" : hex(decoded)));
}

if (0 < differences.length)
{
    console.error("MorphText's table and Node's decoder differ at " + differences.length + " codes:\n" + differences.slice(0, 40).join("\n"));
    process.exit(1);
}

//A code point with several codes keeps the lowest, except that the NEC-selected IBM extensions (0xED40-0xEEFC) repeat
//the IBM extensions (0xFA40-0xFC4B) and Windows encodes to the latter
const cp932 = new Map(); //code point -> code

for (const [code, codePoint] of cp932Codes)
{
    if (!cp932.has(codePoint) && (0xED40 > code || 0xEEFC < code))
        cp932.set(codePoint, code);
}

for (const [code, codePoint] of cp932Codes)
{
    if (!cp932.has(codePoint))
        throw new Error(hex(codePoint) + " is only at " + hex(code) + ", in the NEC-selected IBM extensions.");
}

const x0208 = new Map(); //code point -> code, two-byte codes only

for (const line of readFileSync(jisFile, "utf8").split(/\r?\n/))
{
    const match = /^0x([0-9A-Fa-f]+)\s+0x([0-9A-Fa-f]+)/.exec(line);

    if (!match || 0xFF >= parseInt(match[1], 16))
        continue;

    const codePoint = parseInt(match[2], 16);

    if (x0208.has(codePoint))
        throw new Error(hex(codePoint) + " has several codes in " + jisFile + ".");

    x0208.set(codePoint, parseInt(match[1], 16));
}

if (6879 !== x0208.size)
    throw new Error(jisFile + " has " + x0208.size + " two-byte codes; JIS X 0208 has 6879.");

const sorted = pairs => [...pairs].sort((left, right) => left[0] - right[0]);
const rows = (values, format) =>
{
    const lines = [];

    for (let index = 0; index < values.length; index += 16)
        lines.push("    " + values.slice(index, index + 16).map(format).join(", ") + ",");

    lines[lines.length - 1] = lines[lines.length - 1].slice(0, -1);
    return lines;
};

const arrays = (name, countName, pairs) =>
[
    "FONTCARTOGRAPHER_INLINE const char16_t FontCartographer::ShiftJis::_" + name + "CodePoints[ShiftJis::" + countName + "] =",
    "{",
    ...rows(sorted(pairs).map(([codePoint]) => codePoint), hex),
    "};",
    "",
    "FONTCARTOGRAPHER_INLINE const uint16_t FontCartographer::ShiftJis::_" + name + "Codes[ShiftJis::" + countName + "] =",
    "{",
    ...rows(sorted(pairs).map(([, code]) => code), hex),
    "};"
];

const table =
[
    "#include \"ShiftJis.hpp\"",
    "",
    "//Made by Roux's tools/MakeShiftJisTables.mjs: run it again rather than editing this by hand. Each pair of arrays is",
    "//sorted by code point and holds only two-byte codes; ShiftJis.hpp's TableCounts must match their sizes.",
    "",
    "//CP932, from MorphText's table (https://github.com/CosmoCortney/MorphText), checked against Node's Shift_JIS decoder.",
    "//A code point with several codes keeps the one Windows encodes to.",
    ...arrays("cp932", "CP932TableCount", cp932),
    "",
    "//JIS X 0208, from Unicode's SHIFTJIS.TXT (https://www.unicode.org/Public/MAPPINGS/OBSOLETE/EASTASIA/JIS/SHIFTJIS.TXT).",
    "//Copyright 2015 Unicode, Inc., used under the terms at https://www.unicode.org/terms_of_use.html.",
    ...arrays("x0208", "X0208TableCount", x0208),
    ""
];

const root = fileURLToPath(new URL("..", import.meta.url));
writeFileSync(root + "FontCartographer/Source/ShiftJisTable.cpp", table.join("\r\n"), "ascii"); //FontCartographer's files are CRLF

//Every code point a variant stores, as the encoder (ShiftJis.cpp) decides it. Single bytes, half-width katakana, CP932's
//user-defined area (U+E000-U+E757) and the two-byte table
const halfWidthKatakana = Array.from({ length: 0xFF9F - 0xFF61 + 1 }, (_, index) => 0xFF61 + index);
const ascii = Array.from({ length: 0x80 }, (_, index) => index);
const cp932Stored = [...ascii, ...halfWidthKatakana, ...Array.from({ length: 0xE757 - 0xE000 + 1 }, (_, index) => 0xE000 + index), ...cp932.keys()];
const x0208Stored = [...ascii.filter(codePoint => 0x5C !== codePoint && 0x7E !== codePoint), 0xA5, 0x203E, ...halfWidthKatakana, ...x0208.keys()];

const ranges = codePoints =>
{
    const result = [];

    for (const codePoint of [...new Set(codePoints)].sort((left, right) => left - right))
    {
        const last = result[result.length - 1];

        if (last && last[1] + 1 === codePoint)
            last[1] = codePoint;
        else
            result.push([codePoint, codePoint]);
    }

    return result;
};

const rangeRows = codePoints => rows(ranges(codePoints).flat(), hex);

const characters =
[
    "//Made by tools/MakeShiftJisTables.mjs, with FontCartographer's ShiftJisTable.cpp. Run it again rather than editing",
    "//this by hand. The code points each Shift-JIS variant (stores as first-last pairs, both included) sorted. The names",
    "//are App Settings' <Encoding> values.",
    "",
    "export const shiftJisRanges: Readonly<Record<string, readonly number[]>> =",
    "{",
    "    \"ShiftJIS-CP932\":",
    "    [",
    ...rangeRows(cp932Stored).map(line => "    " + line),
    "    ],",
    "    \"ShiftJIS-X0208\":",
    "    [",
    ...rangeRows(x0208Stored).map(line => "    " + line),
    "    ]",
    "};",
    ""
];

writeFileSync(root + "packages/core/src/fonts/ShiftJisCharacters.ts", characters.join("\n"), "ascii");
console.log("CP932: " + cp932.size + " two-byte codes, " + ranges(cp932Stored).length + " ranges. JIS X 0208: " + x0208.size + " two-byte codes, " + ranges(x0208Stored).length + " ranges.");
