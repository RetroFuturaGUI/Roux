//The Extras tab: the project's bitmap fonts (.bechaml plan 4.1), which GameCube, Wii and Dreamcast draw text with. A
//font's recipe (Text.bechaml: a size, an encoding, and a font per Unicode block) lies in Resources/Fonts/Bitmap/Text/
//beside what Generate bakes from it (Text.txt and its pages). Text on any bitmap platform names a font by its name

const largestBitmapFontSize = 512;

//What a font's pages can be, with the bits per pixel each can have. The core's Catalog.ts has the same (bitmapFormats).
const bitmapFormatLabels = { "I4": "I4 (recommended for GameCube and Wii)", "PNG": "PNG" };
const pngBitDepthLabels = { 8: "8 bit, 256 grays", 4: "4 bit, 16 grays", 2: "2 bit, 4 grays", 1: "1 bit, black and white" };

//Fake data from here to the functions; the core replaces it when Roux serves the page (BitmapFontInfo).
let bitmapFonts =
[
    {
        name: "Text",
        folder: "Resources/Fonts/Bitmap/Text",
        recipe:
        {
            size: 16,
            encoding: "ShiftJIS-CP932",
            format: "I4",
            bitDepth: 4,
            blocks:
            [
                { block: "Basic Latin", file: "Fonts/Arial/arial.ttf" },
                { block: "Latin-1 Supplement", file: "Fonts/Arial/arial.ttf" },
                { block: "Hiragana", family: "Yu Gothic", style: "Regular" }
            ],
            fallbacks: [{ family: "Yu Gothic", style: "Bold" }]
        },
        table: { size: 16, encoding: "ShiftJIS-CP932", format: "I4", bitDepth: 4, glyphCount: 190, pageCount: 1, blocks: [{ block: "Basic Latin", covered: 95, drawable: 95 }, { block: "Hiragana", covered: 87, drawable: 93 }] },
        problems: []
    },
    { name: "Title", folder: "Resources/Fonts/Bitmap/Title", recipe: { size: 48, encoding: "ShiftJIS-CP932", format: "PNG", bitDepth: 8, blocks: [{ block: "Basic Latin", file: "Fonts/Arial/arialbd.ttf" }], fallbacks: [] }, problems: [{ severity: "warning", text: "It isn't generated yet." }] },
    { name: "Symbols", folder: "Resources/Fonts/Bitmap/Symbols", table: { size: 16, encoding: "ASCII", format: "PNG", bitDepth: 8, glyphCount: 95, pageCount: 1, blocks: [{ block: "Basic Latin", covered: 95, drawable: 95 }] }, problems: [] }
];

//Why there's no list: it loads, or can't be read. "" once it's there
let bitmapFontsNote = "";
let areBitmapFontsAsked = false;

//The edits go out one after another, and Generate after them, so it bakes what the tab shows. While some are on their
//way, an answer's recipes are older than the tab's and aren't taken
let bitmapFontChain = Promise.resolve();
let bitmapFontsUnderway = 0;
const bitmapFontTimers = new Map(); //by name: a typed size, sent once typing pauses

let isGeneratingBitmapFonts = false;
const bitmapFontMessages = new Map(); //by name: why its last edit wasn't written
const bitmapFontResults = new Map(); //by name: what generating it did last (BitmapFontResult)
const sourceLicenses = new Map(); //by fontSourceValue: the font's FontLicense, null while it's asked for or can't be read

//Called when the App tab, whose Checks speak of the fonts, the Extras tab or the Assets tab's project fonts open
function loadBitmapFonts()
{
    if (!HostBridge.isAvailable)
        return;

    if (!areBitmapFontsAsked)
    {
        bitmapFonts = [];
        bitmapFontsNote = "Loading the project's bitmap fonts…";
        showBitmapFonts();
    }

    areBitmapFontsAsked = true;
    queueBitmapFonts(async () =>
    {
        const answer = await HostBridge.request("bitmapFonts.list");
        bitmapFontsNote = answer.problem;
        return answer.fonts;
    }).then(showBitmapFonts);
}

//Runs a request after those before it and takes the fonts it answers with
function queueBitmapFonts(task)
{
    ++bitmapFontsUnderway;

    const result = bitmapFontChain.then(async () =>
    {
        let fonts;

        try
        {
            fonts = await task();
        }
        catch (error)
        {
            setBitmapFontsStatus(error.message);
        }

        --bitmapFontsUnderway;

        if (fonts)
            takeBitmapFonts(fonts);
    });

    bitmapFontChain = result;
    return result;
}

function takeBitmapFonts(fonts)
{
    //What was typed since or couldn't be written, stays in its card
    const isOwn = name => 0 < bitmapFontsUnderway || bitmapFontTimers.has(name) || bitmapFontMessages.has(name);

    bitmapFonts = fonts.map(font =>
    {
        const shown = bitmapFonts.find(entry => entry.name == font.name);
        return shown?.recipe && isOwn(font.name) ? { ...font, recipe: shown.recipe } : font;
    });
}

function findBitmapFont(name)
{
    return bitmapFonts.find(font => font.name == name);
}

function sendBitmapFontEdit(edit)
{
    if (!HostBridge.isAvailable)
        return Promise.resolve();

    return queueBitmapFonts(async () =>
    {
        const answer = await HostBridge.request("bitmapFonts.edit", { edit: edit });

        if (answer.message)
            bitmapFontMessages.set(edit.name, answer.message);
        else
            bitmapFontMessages.delete(edit.name);

        return answer.fonts;
    });
}

//Writes a font's recipe as its card shows it
function saveBitmapFont(name)
{
    clearTimeout(bitmapFontTimers.get(name));
    bitmapFontTimers.delete(name);
    const recipe = findBitmapFont(name)?.recipe;

    if (recipe)
        sendBitmapFontEdit({ kind: "save", name: name, recipe: structuredClone(recipe) }).then(showBitmapFontStates);
}

function showBitmapFonts()
{
    const container = document.getElementById("extras-fonts");
    container.replaceChildren(...bitmapFonts.map(bitmapFontCard));

    if (0 == bitmapFonts.length)
        container.append(Object.assign(document.createElement("p"), { className: "hint", textContent: bitmapFontsNote || "No bitmap fonts yet: a bitmap platform shows no text until there's one." }));

    showBitmapFontStates();
    showProjectFonts();
}

//Called by the Assets tab's Fonts view.
function openBitmapFont(name)
{
    document.querySelector(".tablinks[data-tab='Extras']").click();
    [...document.querySelectorAll("#extras-fonts .bitmap-font")].find(card => card.dataset.name == name)?.scrollIntoView();
}

//What can change without the cards being built again, so a box being typed in keeps its focus
function showBitmapFontStates()
{
    const canGenerate = HostBridge.isAvailable && !isGeneratingBitmapFonts;
    document.getElementById("extras-generate").disabled = !canGenerate || !bitmapFonts.some(font => font.recipe);
    document.getElementById("extras-font-new").disabled = isGeneratingBitmapFonts || "" != bitmapFontsNote;
    document.getElementById("extras-font-add").disabled = !canGenerate || "" != bitmapFontsNote;

    for (const card of document.querySelectorAll("#extras-fonts .bitmap-font"))
    {
        const font = findBitmapFont(card.dataset.name);

        if (!font)
            continue;

        const state = card.querySelector(".bitmap-font-state");
        const problems = [...bitmapFontProblems(font), ...(bitmapFontResults.get(font.name)?.warnings ?? []).map(text => ({ severity: "warning", text: text }))];
        const failure = bitmapFontResults.get(font.name)?.problem;

        if (failure)
            problems.unshift({ severity: "error", text: "Generating it failed. " + failure });

        state.replaceChildren();

        if (font.table)
            state.append(Object.assign(document.createElement("li"), { className: "ok", textContent: bitmapFontTableText(font.table) }));

        state.append(...problems.map(problem => Object.assign(document.createElement("li"), { className: problem.severity, textContent: problem.text })));
        setFieldMessage(card.querySelector(".field"), bitmapFontMessages.get(font.name) ?? "");

        for (const control of card.querySelectorAll("button, input, select"))
            control.disabled = isGeneratingBitmapFonts || "true" == control.dataset.disabled;

        const generate = card.querySelector("[data-font-generate]");

        if (generate)
            generate.disabled = !canGenerate;
    }

    showBitmapFontCoverage();
    showWarnings();
}

function bitmapFontTableText(table)
{
    return "Baked: " + table.glyphCount + (1 == table.glyphCount ? " glyph, " : " glyphs, ") + table.size + " px, " + encodingName(table.encoding) + ", " + bitmapFormatName(table) + ", " + table.pageCount + (1 == table.pageCount ? " page." : " pages.");
}

//"I4", "4 bit PNG"
function bitmapFormatName(font)
{
    return "PNG" == font.format ? font.bitDepth + " bit PNG" : font.format;
}

//The core's findings, fonts it may not be shipped with, and an encoding none of the project's bitmap platforms stores its
//text in: the font's codes would show other characters there
function bitmapFontProblems(font)
{
    return [...font.problems, ...encodingProblems(font), ...licenseProblems(font)];
}

function encodingProblems(font)
{
    const encoding = font.recipe?.encoding ?? font.table?.encoding;
    const platforms = tickedPlatforms().filter(isBitmapScope);

    if (!encoding || 0 == platforms.length || platforms.some(platform => encoding == resolveSetting(platform, "encoding").value))
        return [];

    const stored = platforms.map(platform => platform + " stores its text in " + encodingName(resolveSetting(platform, "encoding").value)).join(", ");
    return [{ severity: "error", text: "Its encoding is " + encodingName(encoding) + ", but " + stored + "." }];
}

//A baked font holds the letters of the fonts it's made from, so shipping it is shipping them
function licenseProblems(font)
{
    if (!HostBridge.isAvailable || !font.recipe)
        return [];

    const sources = new Map([...font.recipe.blocks, ...font.recipe.fallbacks].filter(fontSourceValue).map(source => [fontSourceValue(source), source]));
    const unclear = [];

    for (const [value, source] of sources)
    {
        if (!sourceLicenses.has(value))
            askSourceLicense(value, source);

        const license = sourceLicenses.get(value);

        if (license && !license.isBundlable)
            unclear.push((source.file ?? source.family + (source.style ? " " + source.style : "")) + " (" + licenseVerdict(license).text.toLowerCase() + ")");
    }

    if (0 == unclear.length)
        return [];

    return [{ severity: "warning", text: "Not clearly allowed to ship with an app: " + unclear.join(", ") + ". A baked font holds these fonts' letters. That's fine for testing; for a release, use fonts with an open license, such as the SIL Open Font License." }];
}

function askSourceLicense(value, source)
{
    sourceLicenses.set(value, null);

    //One that can't be read says nothing here. Its block's coverage says why
    HostBridge.request("fonts.sourceLicense", { font: { file: source.file, family: source.family, style: source.style, face: source.face } })
        .then(license => sourceLicenses.set(value, license))
        .catch(() => undefined)
        .finally(() =>
        {
            showBitmapFontStates();
            showProjectFonts();
        });
}

function encodingName(encoding)
{
    return encodingLabels[encoding] ?? encoding;
}

//Called by app.js's showWarnings for each bitmap platform the scope speaks for
function bitmapFontWarnings(platform)
{
    if (HostBridge.isAvailable && (!areBitmapFontsAsked || bitmapFontsNote))
        return [];

    const encoding = resolveSetting(platform, "encoding").value;
    const isIn = font => encoding == (font.table ?? font.recipe)?.encoding;

    if (0 == bitmapFonts.length)
        return [{ kind: "warning", text: platform + ": the project has no bitmap font, so it shows no text. The Extras tab creates them." }];

    if (!bitmapFonts.some(isIn))
        return [{ kind: "error", text: platform + ": its text is stored in " + encodingName(encoding) + ", but no bitmap font is. Give one of them this encoding in the Extras tab, and generate it." }];

    const broken = bitmapFonts.filter(font => isIn(font) && font.problems.length);
    return broken.flatMap(font => font.problems.map(problem => ({ kind: problem.severity, text: platform + ", bitmap font " + font.name + ": " + problem.text })));
}

function bitmapFontCard(font)
{
    const card = document.createElement("div");
    card.className = "bitmap-font";
    card.dataset.name = font.name;

    const head = document.createElement("div");
    head.className = "bitmap-font-head";
    head.append(labeledInput("Name", "name", font.name, { "aria-label": "Bitmap font name" }));

    const state = document.createElement("ul");
    state.className = "warnings bitmap-font-state";

    const buttons = document.createElement("div");
    buttons.className = "font-buttons";
    card.append(head);

    if (font.recipe)
    {
        head.append(labeledInput("Size (pixels)", "size", String(font.recipe.size || ""), { type: "number", min: "1", max: String(largestBitmapFontSize), step: "1" }), encodingField(font.recipe.encoding),
            selectField("File format", "format", bitmapFormatLabels, font.recipe.format));

        if ("PNG" == font.recipe.format)
            head.append(selectField("Bit depth", "bitDepth", pngBitDepthLabels, String(font.recipe.bitDepth)));

        card.append(bitmapBlockTable(font));

        if (0 < font.recipe.fallbacks.length)
            card.append(fallbackTable(font));

        const generate = button("Generate", { fontGenerate: "" });
        generate.classList.add("primary");
        buttons.append(button("+ Block", { fontBlockAdd: "" }), button("+ Fallback", { fontFallbackAdd: "" }), generate);
    }
    else
    {
        card.append(Object.assign(document.createElement("p"), { className: "hint", textContent: "Baked elsewhere: there's no " + font.name + ".bechaml beside it to generate it from, or to tell which fonts it holds. Make sure you may ship them." }), coveredBlocks(font));
    }

    buttons.append(button("Remove…", { fontRemove: "" }));
    card.append(buttons, state);
    return card;
}

function encodingField(encoding)
{
    return selectField("Encoding", "encoding", encodingLabels, encoding);
}

//labels: the options' texts by their values
function selectField(text, part, labels, value)
{
    const field = document.createElement("div");
    field.className = "field";
    const select = document.createElement("select");
    select.dataset.part = part;
    select.setAttribute("aria-label", text);
    const values = Object.hasOwn(labels, value) ? Object.keys(labels) : [value, ...Object.keys(labels)];
    select.append(...values.map(entry => new Option(labels[entry] ?? entry, entry)));
    select.value = value;
    field.append(Object.assign(document.createElement("label"), { textContent: text }), select);
    return field;
}

//The blocks a font without a recipe draws, as its table lists them
function coveredBlocks(font)
{
    const list = document.createElement("div");
    list.append(...(font.table?.blocks ?? []).map(block => fontBadge(block.block + " " + (block.covered == block.drawable ? "all " + block.drawable : block.covered + " / " + block.drawable), "covers")));
    return list;
}

function bitmapBlockTable(font)
{
    const table = document.createElement("table");
    table.className = "font-table bitmap-blocks";
    table.innerHTML = "<thead><tr><th>Unicode block</th><th>Font</th><th class=\"status\">Coverage</th><th class=\"status\">In the encoding</th><th class=\"action\"></th></tr></thead>";

    const body = document.createElement("tbody");

    font.recipe.blocks.forEach((block, index) =>
    {
        const blockSelect = document.createElement("select");
        blockSelect.dataset.part = "block";
        blockSelect.setAttribute("aria-label", "Unicode block");
        const names = fontBlockNames.includes(block.block) ? fontBlockNames : [block.block, ...fontBlockNames];
        blockSelect.append(...names.map(name => new Option(name, name)));
        blockSelect.value = block.block;

        const key = "block:" + font.name + ":" + index;
        const source = fontSourceCell(key, block, "Font for " + block.block, [block.block], value => changeRecipe(font.name, recipe => recipe.blocks[index] = blockWithFont(recipe.blocks[index], value)));

        const coverage = document.createElement("span");
        coverage.className = "coverage";
        coverage.dataset.part = "font";

        const encoded = document.createElement("span");
        encoded.className = "coverage";
        encoded.dataset.part = "encoding";

        const row = tableRow([blockSelect, source, coverage, encoded, button("Remove", { fontBlockRemove: "" })]);
        row.dataset.block = String(index);
        body.append(row, ...fontFinderRow(key, 5));
    });

    table.append(body);
    return table;
}

//The fallbacks tried in this order for the characters a block's font lacks
function fallbackTable(font)
{
    const table = document.createElement("table");
    table.className = "font-table";
    table.innerHTML = "<thead><tr><th>Fallback fonts, tried in order for what a block's font lacks</th><th class=\"order\"></th></tr></thead>";

    const body = document.createElement("tbody");
    const { blocks, fallbacks } = font.recipe;

    fallbacks.forEach((fallback, index) =>
    {
        //The search starts with every block. A fallback stands in for any of them
        const key = "fallback:" + font.name + ":" + index;
        const source = fontSourceCell(key, fallback, "Fallback font " + (index + 1), blocks.map(block => block.block), value => changeRecipe(font.name, recipe => recipe.fallbacks[index] = fontOfValue(value)));

        const order = document.createElement("span");
        order.className = "order-buttons";

        for (const [text, label, action, isDisabled] of [["▲", "Earlier", "up", 0 == index], ["▼", "Later", "down", fallbacks.length - 1 == index], ["✕", "Remove", "remove", false]])
        {
            const element = button(text, { fontFallbackAction: action, disabled: String(isDisabled) });
            element.setAttribute("aria-label", label + ": fallback " + (index + 1));
            order.append(element);
        }

        const row = tableRow([source, order]);
        row.dataset.fallback = String(index);
        body.append(row, ...fontFinderRow(key, 2));
    });

    table.append(body);
    return table;
}

//A font drop-down with its "Find…" button
function fontSourceCell(key, font, label, covers, onPick)
{
    const select = document.createElement("select");
    select.dataset.part = "font";
    select.setAttribute("aria-label", label);
    fillFontOptions(select, font);
    select.addEventListener("change", () => onPick(select.value));

    const cell = document.createElement("div");
    cell.className = "font-cell";
    cell.append(select, fontFinderButton(key, "faces", covers, onPick, showBitmapFonts));
    return cell;
}

function tableRow(contents)
{
    const row = document.createElement("tr");

    for (const content of contents)
    {
        const cell = document.createElement("td");
        cell.append(content);
        row.append(cell);
    }

    return row;
}

//Changes a recipe shows it and writes it
function changeRecipe(name, change)
{
    const recipe = findBitmapFont(name)?.recipe;

    if (!recipe)
        return;

    change(recipe);
    saveBitmapFont(name);
    showBitmapFonts();
}

//Each block row's coverage by its font and by the encoding, asking the core for what it doesn't know yet. Nothing is
//checked before the font lists are asked for. checking lists the installed fonts, which can take a while
function showBitmapFontCoverage()
{
    if (HostBridge.isAvailable && !areFontChoicesAsked)
        return;

    for (const card of document.querySelectorAll("#extras-fonts .bitmap-font"))
    {
        const recipe = findBitmapFont(card.dataset.name)?.recipe;

        for (const row of recipe ? card.querySelectorAll("tr[data-block]") : [])
        {
            const block = recipe.blocks[Number(row.dataset.block)];

            if (!block)
                continue;

            showCoverageState(row.querySelector(".coverage[data-part='font']"), coverageState(block, recipe.fallbacks));
            showCoverageState(row.querySelector(".coverage[data-part='encoding']"), encodedState(recipe.encoding, block));
        }
    }
}

//names: the fonts to generate, [] for every one with a recipe
function generateBitmapFonts(names)
{
    for (const name of [...bitmapFontTimers.keys()])
        saveBitmapFont(name);

    isGeneratingBitmapFonts = true;
    setBitmapFontsStatus("Generating…", true);
    showBitmapFontStates();

    queueBitmapFonts(async () =>
    {
        const answer = await HostBridge.request("bitmapFonts.generate", { names: names });

        for (const result of answer.results)
            bitmapFontResults.set(result.name, result);

        const failed = answer.results.filter(result => result.problem).map(result => result.name);
        const written = answer.results.length - failed.length;
        setBitmapFontsStatus("Generated " + written + (1 == written ? " font" : " fonts") + " into Resources/Fonts/Bitmap." + (0 < failed.length ? " Failed: " + failed.join(", ") + "." : ""));
        return answer.fonts;
    }).then(() =>
    {
        isGeneratingBitmapFonts = false;
        document.getElementById("extras-status").classList.remove("busy");
        showBitmapFonts();
    });
}

function setBitmapFontsStatus(text, isBusy = false)
{
    const status = document.getElementById("extras-status");
    status.hidden = "" == text;
    status.classList.toggle("busy", isBusy);
    document.getElementById("extras-status-text").textContent = text;
}

//Asks in a dialog, as the page has no confirm() inside VS Code. choices: its buttons' values and texts, before Cancel.
//Resolves with the value clicked, "" for Cancel
function askExtras(text, choices)
{
    const dialog = document.getElementById("extras-dialog");
    document.getElementById("extras-dialog-text").textContent = text;
    const buttons = Object.entries({ ...choices, "": "Cancel" }).map(([value, label]) => Object.assign(document.createElement("button"), { type: "button", value: value, textContent: label }));
    buttons.at(-1).className = "primary";
    dialog.querySelector(".build-actions").replaceChildren(...buttons);

    return new Promise(resolve =>
    {
        const listening = new AbortController();
        const choose = value =>
        {
            listening.abort();
            dialog.close();
            resolve(value);
        };

        for (const choice of buttons)
            choice.addEventListener("click", () => choose(choice.value), { signal: listening.signal });

        dialog.addEventListener("cancel", event =>
        {
            event.preventDefault();
            choose("");
        }, { signal: listening.signal });

        dialog.showModal();
    });
}

//Copies bitmap fonts baked elsewhere into Resources/Fonts/Bitmap/, each into its own folder. Its glyph table with its
//pages, and its recipe
async function addBitmapFonts(files)
{
    const names = [...new Set(files.filter(file => /\.(txt|bechaml)$/i.test(file.name)).map(file => file.name.slice(0, file.name.lastIndexOf("."))))];
    const fontOf = file => names.find(name => file.name.startsWith(name) && /^(\.txt|\.bechaml|_\d+\.(png|i4))$/i.test(file.name.slice(name.length)));
    const fitting = files.filter(fontOf);
    const lines = files.filter(file => !fitting.includes(file)).map(file => "Left out " + file.name + ": it's no glyph table (.txt), recipe (.bechaml) or page (<Name>_0.png or .i4) of a bitmap font picked.");

    if (0 == names.length)
    {
        setBitmapFontsStatus(lines.concat("Pick the font's glyph table (.txt) along with its pages (.png or .i4).").join(" "));
        return;
    }

    try
    {
        //Never under another name. the table names its pages
        const taken = names.filter(findBitmapFont);

        if (0 < taken.length && !await askExtras("The project has " + taken.join(", ") + " already.", { replace: "Replace" }))
            return;

        for (const file of fitting)
        {
            setBitmapFontsStatus(lines.concat("Adding " + file.name + "…").join(" "), true);
            lines.push("Added " + await uploadAsset(file, "replace", "bitmapFonts", fontOf(file)) + ".");
        }
    }
    catch (error)
    {
        lines.push(error.message);
    }

    setBitmapFontsStatus(lines.join(" "));
    loadBitmapFonts();
}

function newBitmapFont()
{
    let number = bitmapFonts.length + 1;

    while (findBitmapFont("Font " + number))
        ++number;

    //In the encoding of the project's first bitmap platform, and in I4 where its graphics chip reads that
    const platform = tickedPlatforms().find(isBitmapScope);
    const name = "Font " + number;
    bitmapFonts.push({ name: name, folder: "", recipe: { size: 16, encoding: platform ? resolveSetting(platform, "encoding").value : "ASCII", ...("Dreamcast" == platform ? { format: "PNG", bitDepth: 8 } : { format: "I4", bitDepth: 4 }), blocks: [{ block: "Basic Latin" }], fallbacks: [] }, problems: [] });
    saveBitmapFont(name);
    showBitmapFonts();
}

async function removeBitmapFont(font)
{
    if (!await askExtras("Remove " + font.name + "? This deletes " + [font.recipe ? font.name + ".bechaml" : "", font.table ? font.name + ".txt and its pages" : ""].filter(Boolean).join(", ") + " from " + (font.folder || "the project") + ".", { remove: "Remove" }))
        return;

    clearTimeout(bitmapFontTimers.get(font.name));
    bitmapFontTimers.delete(font.name);
    bitmapFontMessages.delete(font.name);
    bitmapFontResults.delete(font.name);
    bitmapFonts = bitmapFonts.filter(entry => entry.name != font.name);
    showBitmapFonts();
    sendBitmapFontEdit({ kind: "remove", name: font.name }).then(showBitmapFonts);
}

//A name typed over a font's own, once it's typed out. For a font that's generated it may as well be meant for another one
//from the same recipe, and renaming would take the files with it, so that's asked
async function renameBitmapFont(font, newName)
{
    if (newName == font.name)
        return;

    let kind = "rename";

    if (font.table && !findBitmapFont(newName))
    {
        const choices = font.recipe ? { copy: "New font", rename: "Rename" } : { rename: "Rename" };
        const text = font.recipe ? "Save this recipe as a new font, " + newName + ", and keep " + font.name + "? Or rename " + font.name + " with its files?" : "Rename " + font.name + " to " + newName + ", with its files?";
        kind = await askExtras(text, choices);

        if (!kind)
        {
            showBitmapFonts();
            return;
        }
    }

    if (bitmapFontTimers.has(font.name))
        saveBitmapFont(font.name);

    if (!HostBridge.isAvailable)
    {
        if ("copy" == kind)
            bitmapFonts.push({ name: newName, folder: "", recipe: structuredClone(font.recipe), problems: [] });
        else
            font.name = newName;

        showBitmapFonts();
        return;
    }

    await sendBitmapFontEdit({ kind: kind, name: font.name, newName: newName });

    if (bitmapFontMessages.has(font.name))
    {
        showBitmapFontStates(); //refused: the typed name stays with why
        return;
    }

    if ("rename" == kind)
        bitmapFontResults.delete(font.name);

    showBitmapFonts();
}

const bitmapFontContainer = document.getElementById("extras-fonts");

//A typed size is the recipe's at once. it's written once typing pauses
bitmapFontContainer.addEventListener("input", event =>
{
    const name = event.target.closest(".bitmap-font")?.dataset.name;

    if (!name || "size" != event.target.dataset.part)
        return;

    findBitmapFont(name).recipe.size = Number(event.target.value) || 0; //an emptied box. The core then says what a size is
    clearTimeout(bitmapFontTimers.get(name));
    bitmapFontTimers.set(name, setTimeout(() => saveBitmapFont(name), typingDelay));
});

bitmapFontContainer.addEventListener("change", event =>
{
    const card = event.target.closest(".bitmap-font");
    const font = card && findBitmapFont(card.dataset.name);

    if (!font)
        return;

    switch (event.target.dataset.part)
    {
        case "name":
            renameBitmapFont(font, event.target.value.trim());
            break;
        case "encoding":
            changeRecipe(font.name, recipe => recipe.encoding = event.target.value);
            break;
        case "format":
            changeRecipe(font.name, recipe => Object.assign(recipe, { format: event.target.value, bitDepth: "PNG" == event.target.value ? 8 : 4 }));
            break;
        case "bitDepth":
            changeRecipe(font.name, recipe => recipe.bitDepth = Number(event.target.value));
            break;
        case "block":
            changeRecipe(font.name, recipe => recipe.blocks[Number(event.target.closest("tr").dataset.block)].block = event.target.value);
            break;
    }
});

bitmapFontContainer.addEventListener("click", event =>
{
    const clicked = event.target.closest("button")?.dataset;
    const card = event.target.closest(".bitmap-font");
    const font = card && findBitmapFont(card.dataset.name);

    if (!font || !clicked)
        return;

    const row = event.target.closest("tr")?.dataset;

    if (undefined !== clicked.fontGenerate)
        generateBitmapFonts([font.name]);
    else if (undefined !== clicked.fontRemove)
        removeBitmapFont(font);
    else if (undefined !== clicked.fontBlockAdd)
        changeRecipe(font.name, recipe => recipe.blocks.push({ block: fontBlockNames.find(name => !recipe.blocks.some(block => block.block == name)) ?? "Basic Latin" }));
    else if (undefined !== clicked.fontBlockRemove)
        changeRecipe(font.name, recipe => recipe.blocks.splice(Number(row.block), 1));
    else if (undefined !== clicked.fontFallbackAdd)
        changeRecipe(font.name, recipe => recipe.fallbacks.push({})); //its font is picked next.
    else if (clicked.fontFallbackAction)
        changeRecipe(font.name, recipe =>
        {
            const [fallback] = recipe.fallbacks.splice(Number(row.fallback), 1);

            if ("remove" != clicked.fontFallbackAction)
                recipe.fallbacks.splice(Number(row.fallback) + ("up" == clicked.fontFallbackAction ? -1 : 1), 0, fallback);
        });
});

document.getElementById("extras-generate").addEventListener("click", () => generateBitmapFonts([]));
document.getElementById("extras-font-new").addEventListener("click", newBitmapFont);

const bitmapFontPicker = document.getElementById("extras-font-picker");
document.getElementById("extras-font-add").addEventListener("click", () => bitmapFontPicker.click());

bitmapFontPicker.addEventListener("change", () =>
{
    const files = [...bitmapFontPicker.files];
    bitmapFontPicker.value = ""; //so picking the same files again still reports a change

    if (0 < files.length)
        addBitmapFonts(files);
});

for (const tab of ["App", "Extras"])
{
    document.querySelector(".tablinks[data-tab='" + tab + "']").addEventListener("click", () =>
    {
        loadFontChoices();
        loadBitmapFonts();
    });
}

document.getElementById("app-open-extras").addEventListener("click", () => document.querySelector(".tablinks[data-tab='Extras']").click());

if (HostBridge.isAvailable)
{
    HostBridge.onEvent("bitmapFonts.progress", ({ text }) =>
    {
        if (isGeneratingBitmapFonts && text)
            setBitmapFontsStatus(text, true);
    });

    //The asset folders may be others now
    HostBridge.onEvent("project.changed", () =>
    {
        if (areBitmapFontsAsked)
            loadBitmapFonts();
    });
}
else
{
    showBitmapFonts();
}