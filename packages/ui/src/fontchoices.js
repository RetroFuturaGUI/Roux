//The fonts and Unicode blocks the App tab's character sets and the Extras tab's bitmap fonts pick from: their drop-downs,
//and how much of a block a font draws and an encoding stores

//The platforms whose fonts are bitmaps. The core's Catalog.ts has the same list
const bitmapFontPlatforms = ["GameCube", "Wii", "Dreamcast"];

//The encodings' names in drop-downs and messages, by their App Settings value. The core's Catalog.ts has the same list
const encodingLabels =
{
    "ASCII": "ASCII",
    "Latin1": "Western European (Latin-1, ISO 8859-1)",
    "ISO8859-2": "Central European (ISO 8859-2)",
    "ISO8859-3": "South European (ISO 8859-3)",
    "ISO8859-4": "North European (ISO 8859-4)",
    "ISO8859-5": "Cyrillic (ISO 8859-5)",
    "ISO8859-6": "Arabic (ISO 8859-6)",
    "ISO8859-7": "Greek (ISO 8859-7)",
    "ISO8859-8": "Hebrew (ISO 8859-8)",
    "ISO8859-9": "Turkish (ISO 8859-9)",
    "ISO8859-10": "Nordic (ISO 8859-10)",
    "ISO8859-11": "Thai (ISO 8859-11)",
    "ISO8859-13": "Baltic (ISO 8859-13)",
    "ISO8859-14": "Celtic (ISO 8859-14)",
    "ISO8859-15": "Western European with € (ISO 8859-15)",
    "ISO8859-16": "Southeast European (ISO 8859-16)",
    "ShiftJIS-CP932": "Japanese (Shift-JIS, CP932)",
    "ShiftJIS-X0208": "Japanese (Shift-JIS, JIS X 0208)",
    "KS-X-1001": "Korean (KS X 1001)",
    "GB2312": "Simplified Chinese (GB2312)",
    "Big5": "Traditional Chinese (Big5)"
};

//What to know before choosing one
const encodingNotes =
{
    "ISO8859-2": "For Polish, Czech, Slovak, Hungarian, Croatian and Slovenian.",
    "ISO8859-3": "For Maltese and Esperanto.",
    "ISO8859-4": "For Estonian, Latvian and Lithuanian. ISO 8859-13 is the newer one for them.",
    "ISO8859-5": "For Russian, Bulgarian, Serbian and Macedonian. The Ukrainian Ґ isn't in it.",
    "ISO8859-6": "The letters don't join yet, and the text runs from left to right.",
    "ISO8859-8": "The text runs from left to right for now.",
    "ISO8859-10": "For Icelandic, Greenlandic and Sámi, besides the other Nordic languages.",
    "ISO8859-11": "A tone mark above a vowel may overlap it for now.",
    "ISO8859-14": "For Irish, Welsh, Gaelic and Breton.",
    "ISO8859-16": "For Romanian, and also Polish, Hungarian, Croatian and Slovenian.",
    "ShiftJIS-CP932": "Windows' Shift-JIS. It keeps \\ and ~ at 0x5C and 0x7E and adds NEC's and IBM's characters.",
    "ShiftJIS-X0208": "Has ¥ and ‾ at 0x5C and 0x7E, where ASCII has \\ and ~.",
    "KS-X-1001": "Stored as EUC-KR. It has the 2,350 most used syllables, and no €.",
    "GB2312": "Stored as EUC-CN. Its comma and other wide signs are in the block Halfwidth and Fullwidth Forms.",
    "Big5": "Without Hong Kong's additions. Its comma and other wide signs are in the block Halfwidth and Fullwidth Forms."
};

document.getElementById("app-encoding").append(...Object.entries(encodingLabels).map(([value, label]) => new Option(label, value)));

//Fake data from here to the function. the core replaces it when Roux serves the page
//The Unicode blocks a block can name.
let fontBlockNames = ["Basic Latin", "Latin-1 Supplement", "Latin Extended-A", "Greek and Coptic", "Cyrillic", "Hiragana", "Katakana", "CJK Symbols and Punctuation", "CJK Unified Ideographs", "Halfwidth and Fullwidth Forms"];

//The fonts a block can pick, and what's said instead while they load or when they can't be listed
const fontFaces =
{
    project: [{ family: "Arial", style: "Regular", file: "Fonts/Arial/arial.ttf", face: 0 }, { family: "Arial", style: "Bold", file: "Fonts/Arial/arialbd.ttf", face: 0 }],
    installed: [{ family: "Yu Gothic", style: "Regular", face: 0 }, { family: "Yu Gothic", style: "Bold", face: 0 }]
};

const fontFacesNotes = { project: "", installed: "" };

//How much of its block a block's font draws, by fontSourceKey: { covered, drawable }, null while it's asked for, or why it can't be read.
const fontCoverage = new Map();

//How much of each block an encoding stores, by encoding: a Map of block name -> { covered, drawable }, null while it's asked for, or why it can't be read
const encodingCoverage = new Map();

let areFontChoicesAsked = false;

function isBitmapScope(scope)
{
    return bitmapFontPlatforms.includes(scope);
}

//The Unicode blocks and the fonts, from the core, the first time the App or Extras tab opens. Installed fonts can take a
//while. The first list of them builds PlatformBridge
function loadFontChoices()
{
    if (!HostBridge.isAvailable || areFontChoicesAsked)
        return;

    areFontChoicesAsked = true;
    fontBlockNames = [];
    fontFaces.project = [];
    fontFaces.installed = [];
    fontFacesNotes.project = "Loading the project's fonts…";
    fontFacesNotes.installed = "Loading the installed fonts…";

    HostBridge.request("fonts.blocks")
        .then(answer => fontBlockNames = answer.blocks)
        .catch(() => areFontChoicesAsked = false) //opening the scope again asks anew
        .finally(refreshFontChoices);

    for (const source of ["project", "installed"])
    {
        HostBridge.request("fonts.faces", { source: source })
            .then(answer =>
            {
                fontFaces[source] = answer.faces;
                fontFacesNotes[source] = answer.problem;
            })
            .catch(error => fontFacesNotes[source] = "Can't list them: " + error.message)
            .finally(refreshFontChoices);
    }
}

//Both tabs use the same choices
function refreshFontChoices()
{
    showFontManagement();
    showBitmapFonts();
}

//The open "Find…" panel under a row, as a row across the table's columns; none when it's closed there
function fontFinderRow(key, columnCount)
{
    const panel = fontFinderPanel(key);

    if (!panel)
        return [];

    const row = document.createElement("tr");
    row.className = "font-finder-row";
    const cell = document.createElement("td");
    cell.colSpan = columnCount;
    cell.append(panel);
    row.append(cell);
    return [row];
}

//Grouped by where the fonts are: the project's files first, then RetroFuturaGUI's (it ships none yet), then the
//installed ones. A font the lists don't hold (removed, or on another computer) stays shown, so it isn't lost by looking
function fillFontOptions(select, block)
{
    select.append(new Option("Pick a font", ""));

    const groups =
    [
        { label: "In the project", faces: fontFaces.project, note: fontFacesNotes.project },
        { label: "RetroFuturaGUI", faces: [], note: "None yet: RetroFuturaGUI ships no fonts." },
        { label: "Installed on this computer", faces: fontFaces.installed, note: fontFacesNotes.installed }
    ];

    for (const group of groups)
    {
        const element = document.createElement("optgroup");
        element.label = group.label;

        for (const face of group.faces)
        {
            const text = face.family + " " + face.style + (face.file ? " · " + face.file : "");
            element.append(new Option(text, fontSourceValue(face)));
        }

        if (0 == group.faces.length)
            element.append(Object.assign(new Option(group.note || "None found", ""), { disabled: true }));

        select.append(element);
    }

    const current = fontSourceValue(block);

    if (current && ![...select.options].some(option => option.value == current))
        select.options[0].after(new Option((block.file ?? block.family + " " + (block.style ?? "")) + " (not found here)", current)); //before the groups.

    select.value = current;
}

//A character set's font is a family, which the library looks up by its name at run time. The project's families first,
//then the installed ones. A family the lists don't hold stays shown, like a bitmap font's
function fillFamilyOptions(select, family)
{
    select.append(Object.assign(new Option("Pick a font", ""), { disabled: true }));

    const groups =
    [
        { label: "In the project", faces: fontFaces.project, note: fontFacesNotes.project },
        { label: "Installed on this computer", faces: fontFaces.installed, note: fontFacesNotes.installed }
    ];

    for (const group of groups)
    {
        const element = document.createElement("optgroup");
        element.label = group.label;

        const families = [...new Set(group.faces.map(face => face.family))];
        element.append(...families.map(name => new Option(name, name)));

        if (0 == families.length)
            element.append(Object.assign(new Option(group.note || "None found", ""), { disabled: true }));

        select.append(element);
    }

    if (family && ![...select.options].some(option => option.value == family))
        select.options[0].after(new Option(family + " (not found here)", family)); //before the groups

    select.value = family;
}

//What a font option stands for. "file:<path>#<face>" or "installed:<family>\n<style>". "" for no font yet
function fontSourceValue(font)
{
    if (font.file)
        return "file:" + font.file + "#" + (font.face ?? 0);

    if (font.family)
        return "installed:" + font.family + "\n" + (font.style ?? "");

    return "";
}

//The block with the font the option names, its own block name kept
function blockWithFont(block, value)
{
    return { block: block.block, ...fontOfValue(value) };
}

//The font an option names: { file, face } or { family, style, face }. {} for no font yet
function fontOfValue(value)
{
    const result = {};

    if (value.startsWith("file:"))
    {
        const hash = value.lastIndexOf("#");
        result.file = value.slice("file:".length, hash);
        const face = Number(value.slice(hash + 1));

        if (0 < face)
            result.face = face;
    }
    else if (value.startsWith("installed:"))
    {
        const [family, style] = value.slice("installed:".length).split("\n");
        result.family = family;

        if (style)
            result.style = style;

        const face = fontFaces.installed.find(entry => entry.family == family && entry.style == style)?.face ?? 0;

        if (0 < face)
            result.face = face;
    }

    return result;
}

//A block's coverage depends on its font and on the bitmap font's fallbacks
function fontSourceKey(block, fallbacks)
{
    return JSON.stringify([block.block, fontSourceValue(block), ...fallbacks.map(fontSourceValue).filter(Boolean)]);
}

function showCoverageState(span, state)
{
    if (!span)
        return;

    span.textContent = state.text;
    span.className = "coverage " + state.kind;
    span.title = state.title ?? "";
}

//How much of the block the encoding stores. What it doesn't is left out of the bitmap
function encodedState(encoding, block)
{
    if (!HostBridge.isAvailable)
        return { kind: "ok", text: "All of the block" };

    const label = encodingLabels[encoding] ?? encoding;

    if (!encodingCoverage.has(encoding))
        askEncodingCoverage(encoding);

    const blocks = encodingCoverage.get(encoding);

    if (null == blocks)
        return { kind: "checking", text: "Checking…" };

    if ("string" == typeof blocks)
        return { kind: "warning", text: "Can't check", title: blocks };

    const coverage = blocks.get(block.block);

    if (!coverage || 0 == coverage.covered)
        return { kind: "warning", text: "None", title: label + " stores none of " + block.block + "; the block would stay empty." };

    if (coverage.covered < coverage.drawable)
        return { kind: "warning", text: coverage.covered + " of " + coverage.drawable, title: label + " stores " + coverage.covered + " of the " + coverage.drawable + " characters of " + block.block + "; the others are left out of the bitmap." };

    return { kind: "ok", text: "All " + coverage.drawable };
}

function askEncodingCoverage(encoding)
{
    encodingCoverage.set(encoding, null);

    HostBridge.request("fonts.encodingCoverage", { encoding: encoding })
        .then(answer => encodingCoverage.set(encoding, new Map(answer.blocks.map(entry => [entry.block, { covered: entry.covered, drawable: entry.drawable }]))))
        .catch(error => encodingCoverage.set(encoding, error.message))
        .finally(() =>
        {
            showBitmapFontCoverage();
            showWarnings();
        });
}

//How much of the block its font draws, together with the bitmap font's fallbacks (none for a character set)
function coverageState(block, fallbacks = [])
{
    if (!fontSourceValue(block))
        return { kind: "warning", text: "No font yet" };

    if (!HostBridge.isAvailable)
        return { kind: "ok", text: "All of the block" };

    const chosen = fallbacks.filter(fallback => fontSourceValue(fallback));
    const fonts = 0 < chosen.length ? "The font and the fallbacks draw " : "The font draws ";
    const key = fontSourceKey(block, chosen);

    if (!fontCoverage.has(key))
        askCoverage(block, chosen, key);

    const coverage = fontCoverage.get(key);

    if (null == coverage)
        return { kind: "checking", text: "Checking…" };

    if ("string" == typeof coverage)
        return { kind: "warning", text: "Can't check", title: coverage };

    if (0 == coverage.covered)
        return { kind: "warning", text: "None of " + coverage.drawable, title: fonts + "none of " + block.block + "; the block would stay empty." };

    if (coverage.covered < coverage.drawable)
        return { kind: "warning", text: coverage.covered + " of " + coverage.drawable, title: fonts + coverage.covered + " of " + coverage.drawable + " characters of " + block.block + "; the others would be missing." };

    return { kind: "ok", text: "All " + coverage.drawable };
}

function askCoverage(block, fallbacks, key)
{
    fontCoverage.set(key, null);

    HostBridge.request("fonts.blockCoverage", { font: block, fallbacks: fallbacks })
        .then(answer => fontCoverage.set(key, { covered: answer.covered, drawable: answer.drawable }))
        .catch(error => fontCoverage.set(key, error.message))
        .finally(() =>
        {
            showBitmapFontCoverage();
            showCharsetCoverage();
            showWarnings();
        });
}

function labeledInput(text, part, value, attributes)
{
    const field = document.createElement("div");
    field.className = "field";

    const label = document.createElement("label");
    label.textContent = text;

    const input = document.createElement("input");
    input.dataset.part = part;
    input.value = value;

    for (const [name, attribute] of Object.entries(attributes))
        input.setAttribute(name, attribute);

    field.append(label, input);
    return field;
}

function button(text, data)
{
    const element = document.createElement("button");
    element.type = "button";
    element.className = "add";
    element.textContent = text;
    Object.assign(element.dataset, data);
    return element;
}