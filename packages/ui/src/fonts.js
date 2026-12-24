/*
  The Assets' fonts tab. The installed fonts, Google Fonts and the project's own font files. Each family shows "Sample"
  drawn in it, its styles by CSS weight and slant, and the Unicode blocks it draws. Installed fonts are exported into the
  project's Resources. Google Fonts can be downloaded to the project's resources folder as well or be installed to the system
*/

const fontsPageSize = 100; //Google Fonts lists over 2000 files
let fontsSource = "installed";
const fontsLists = new Map(); //the core's last list per source
const fontsLoading = new Map(); //the list requests still running per source
const fontsSamples = new Map(); //"source/family" to the FontFace's name, or "" for a family drawn by its name
let fontsShown = fontsPageSize;
let fontsRows = null; //loads a row's sample and a local font's blocks once it scrolls into view
let isFontsBusy = false;
let fontFaceNumber = 0;
let fontsBlockNames = null; //every Unicode block's name for the Covers box
let fontsCovers = []; //the blocks the Covers box names. [] while it searches none
let fontsCoversProblem = ""; //why the Covers box's text searches nothing. a name that isn't a block
const fontsCoverMatches = new Map(); //"source|Thai,Lao" to a Map of family to what it covers, null while being read
const fontsProgress = new Map(); //the core's latest word on what a source's list waits for

const fontsWaitHints =
{
    installed: "Listing the installed fonts… The first time, Roux builds PlatformBridge to list them, which takes a minute.",
    google: "Loading Google Fonts' families…",
    project: "Reading the project's font files…"
};

function showAssetsView(view)
{
    for (const button of document.querySelectorAll(".assets-view"))
    {
        button.classList.toggle("active", button.dataset.view === view);
        document.getElementById(button.dataset.view).hidden = button.dataset.view !== view;
    }

    if ("assets-audio" === view && HostBridge.isAvailable && !audioList)
        loadAudio();

    if ("assets-models" === view && HostBridge.isAvailable && !modelsList)
        loadModels();

    if ("assets-fonts" === view && HostBridge.isAvailable && !fontsLists.has(fontsSource))
        loadFonts(fontsSource, false);

    if ("assets-fonts" === view && HostBridge.isAvailable && !fontsBlockNames)
        loadBlockNames();
}

async function loadBlockNames()
{
    try
    {
        fontsBlockNames = (await HostBridge.request("fonts.blocks")).blocks;
        const options = document.getElementById("fonts-block-names");
        options.replaceChildren(...fontsBlockNames.map(name => Object.assign(document.createElement("option"), { value: name })));
    }
    catch
    {
        fontsBlockNames = null; //the Covers box then searches nothing. Opening the view again tries anew
    }
}

//"thai, lao" names Thai and Lao. A name that's no block is said and nothing is searched until it's corrected
function readCovers()
{
    const names = document.getElementById("fonts-covers").value.split(",").map(name => name.trim()).filter(Boolean);
    const blocks = names.map(name => fontsBlockNames?.find(block => block.toLowerCase() === name.toLowerCase()));
    const unknown = names.filter((name, index) => !blocks[index]);
    fontsCoversProblem = 0 < unknown.length ? "No Unicode block is named " + unknown.join(", ") + "." : "";
    fontsCovers = 0 < unknown.length ? [] : blocks;
    fontsShown = fontsPageSize;
    showFonts();
}

//After the source's list changed. Its searches are read again when next shown
function forgetCoverMatches(source)
{
    for (const key of [...fontsCoverMatches.keys()].filter(key => key.startsWith(source + "|")))
        fontsCoverMatches.delete(key);
}

function coversKey(source)
{
    return source + "|" + fontsCovers.join(",");
}

//The core reads every family of the source the first time, so that one takes a moment
async function loadCoverMatches(source)
{
    const key = coversKey(source);
    fontsCoverMatches.set(key, null);

    try
    {
        const { matches } = await HostBridge.request("fonts.covering", { source: source, blocks: fontsCovers });
        fontsCoverMatches.set(key, new Map(matches.map(match => [match.family, match])));
    }
    catch (error)
    {
        fontsCoverMatches.delete(key);
        fontsCoversProblem = error.message;
    }

    if (source === fontsSource)
        showFonts();
}

//The badges saying how much of each searched block the family draws, or by which of Google's subsets it was found
function coverBadges(match)
{
    if (match.subsets)
        return [fontBadge("Covers " + fontsCovers.join(", ") + " (Google's " + match.subsets.join(", ") + ")", "covers")];

    return match.blocks.map(block => fontBadge(block.block + " " + (block.covered === block.drawable ? "all " + block.drawable : block.covered + " / " + block.drawable), "covers"));
}

function chooseFontsSource(source)
{
    fontsSource = source;
    fontsShown = fontsPageSize;

    for (const button of document.querySelectorAll(".fonts-source"))
        button.classList.toggle("active", button.dataset.source === source);

    if (fontsLists.has(source))
        showFonts();
    else
        loadFonts(source, false);
}

//The project's list comes along with the others, so their rows can say which families the project has already
async function loadFonts(source, isRefresh)
{
    if (fontsLoading.has(source))
        return fontsLoading.get(source);

    if (isRefresh)
    {
        fontsLists.delete(source);
        forgetCoverMatches(source);
    }

    if (source === fontsSource)
        showFonts();

    //The project's bitmap fonts are listed among its fonts. extras.js keeps them and shows them here once they're read
    if ("project" === source)
        loadBitmapFonts();

    const loading = (async () =>
    {
        try
        {
            fontsLists.set(source, await HostBridge.request("fonts.list", { source: source }));
        }
        catch (error)
        {
            fontsLists.set(source, { source: source, families: [], problem: error.message });
        }
        finally
        {
            fontsLoading.delete(source);
            fontsProgress.delete(source);
        }

        if (source === fontsSource || "project" === source)
            showFonts();
    })();

    fontsLoading.set(source, loading);

    if ("project" !== source && !fontsLists.has("project"))
        loadFonts("project", false);

    return loading;
}

function showFonts()
{
    const list = fontsLists.get(fontsSource);
    const rows = document.getElementById("fonts-list");
    const hint = document.getElementById("fonts-hint");
    const more = document.getElementById("fonts-more");
    rows.replaceChildren();
    fontsRows?.disconnect();

    if (!list)
    {
        hint.textContent = "";
        showFontsLoading(fontsProgress.get(fontsSource) ?? fontsWaitHints[fontsSource]);
        more.hidden = true;
        return;
    }

    //A coverage search shows nothing until the core has read the source's families
    const covering = 0 < fontsCovers.length ? fontsCoverMatches.get(coversKey(fontsSource)) : undefined;

    if (null === covering || (0 < fontsCovers.length && undefined === covering))
    {
        if (undefined === covering)
            loadCoverMatches(fontsSource);

        hint.textContent = "";
        showFontsLoading("Reading which fonts cover " + fontsCovers.join(", ") + "…" + ("google" === fontsSource ? "" : " The first search reads every family's file."));
        more.hidden = true;
        return;
    }

    showFontsLoading("");

    const search = document.getElementById("fonts-search").value.trim().toLowerCase();
    const families = list.families.filter(family => (!search || family.family.toLowerCase().includes(search) || (family.category ?? "").toLowerCase().includes(search)) && (!covering || covering.has(family.family)));
    const bitmaps = "project" === fontsSource ? bitmapFonts.filter(font => (!search || font.name.toLowerCase().includes(search)) && fontsCovers.every(block => isHalfDrawn(font, block))) : [];
    const found = [...families.map(family => ({ name: family.family, family: family })), ...bitmaps.map(font => ({ name: font.name, bitmap: font }))];

    if (0 < bitmaps.length)
        found.sort((first, second) => first.name.localeCompare(second.name));

    const shown = found.slice(0, fontsShown);

    const counts = (families.length === list.families.length ? "" : families.length + " of ") + list.families.length + (1 === list.families.length ? " family" : " families")
        + ("project" === fontsSource ? " and " + (bitmaps.length === bitmapFonts.length ? "" : bitmaps.length + " of ") + bitmapFonts.length + (1 === bitmapFonts.length ? " bitmap font" : " bitmap fonts") : "")
        + (covering ? " drawing at least half of " + fontsCovers.join(" and ") + ("google" === fontsSource ? ", by Google's subsets" : "") : "");
    const notes =
    {
        installed: "Export copies a family's files into the project's Resources/Fonts. Copy name gives the FontFamily value.",
        google: "Download puts a family's fonts and license into the project's Resources/Fonts; Install installs it for you on this computer.",
        project: "The font files in the project's asset folders, and the bitmap fonts the Extras tab creates."
    };
    hint.textContent = [list.problem, fontsCoversProblem, counts + ". " + notes[fontsSource]].filter(Boolean).join(" ");

    fontsRows = new IntersectionObserver(entries =>
    {
        for (const entry of entries.filter(entry => entry.isIntersecting))
        {
            fontsRows.unobserve(entry.target);
            loadFontRow(entry.target);
        }
    }, { rootMargin: "200px" });

    for (const { family, bitmap } of shown)
    {
        const row = bitmap ? bitmapFontRow(bitmap) : fontRow(family, covering?.get(family.family));
        rows.append(row);
        fontsRows.observe(row);
    }

    more.hidden = shown.length >= found.length;
    more.textContent = "Show more (" + (found.length - shown.length) + " left)";
}

//Called by extras.js when the bitmap fonts changed
function showProjectFonts()
{
    if ("project" === fontsSource && fontsLists.has("project"))
        showFonts();
}

function isHalfDrawn(font, block)
{
    const coverage = font.table?.blocks.find(entry => entry.block === block);
    return undefined !== coverage && coverage.covered * 2 >= coverage.drawable;
}

//A bitmap font of the project (BitmapFontInfo), its sample drawn from its own pixels
function bitmapFontRow(font)
{
    const row = document.createElement("li");
    row.className = "font-row";
    row.dataset.bitmap = font.name;

    const sample = document.createElement("div");
    sample.className = "font-sample";

    const info = document.createElement("div");
    info.className = "font-info";

    const name = document.createElement("div");
    name.className = "font-name";
    name.textContent = font.name;
    const table = font.table;
    const details = [font.folder, table && table.glyphCount + (1 === table.glyphCount ? " glyph" : " glyphs"), table && table.pageCount + (1 === table.pageCount ? " page" : " pages")].filter(Boolean);
    name.append(Object.assign(document.createElement("span"), { className: "font-detail", textContent: details.join(" · ") }), fontBadge("Bitmap font"));

    if (0 < fontsCovers.length)
        name.append(...coverBadges({ blocks: fontsCovers.map(block => table.blocks.find(entry => entry.block === block)) }));

    const styles = document.createElement("ul");
    styles.className = "font-styles";
    const baked = table ?? font.recipe;

    if (baked)
        styles.append(...[baked.size + " px", encodingName(baked.encoding), bitmapFormatName(baked)].map(text => Object.assign(document.createElement("li"), { textContent: text })));

    const blocks = document.createElement("details");
    blocks.className = "font-blocks";
    blocks.append(document.createElement("summary"));
    blocks.hidden = !table;
    showBlockCoverage(blocks, table?.blocks ?? []);

    const problems = document.createElement("ul");
    problems.className = "warnings";
    problems.append(...bitmapFontProblems(font).map(problem => Object.assign(document.createElement("li"), { className: problem.severity, textContent: problem.text })));
    info.append(name, styles, blocks, problems);

    const actions = document.createElement("div");
    actions.className = "font-actions";
    actions.append(fontButton("Copy name", button => copyAssetReference(font.name, button, "Copy name")), fontButton("Open in Extras", () => openBitmapFont(font.name)));

    row.append(sample, info, actions);
    return row;
}

//The glyphs one after another on a canvas, in the page's text color, a pixel of theirs a pixel of the page
async function drawBitmapSample(sample, name)
{
    try
    {
        const { ascender, lineHeight, glyphs, pages } = await HostBridge.request("bitmapFonts.sample", { name: name });
        const images = {};

        for (const [page, url] of Object.entries(pages))
        {
            images[page] = Object.assign(new Image(), { src: url });
            await images[page].decode();
        }

        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, glyphs.reduce((width, glyph) => width + glyph.advance, 0));
        canvas.height = Math.max(1, lineHeight);
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", "Sample of " + name);
        const context = canvas.getContext("2d");
        let x = 0;

        for (const glyph of glyphs)
        {
            if (0 < glyph.width && 0 < glyph.height)
                context.drawImage(images[glyph.page], glyph.x, glyph.y, glyph.width, glyph.height, x + glyph.bearingX, ascender - glyph.bearingY, glyph.width, glyph.height);

            x += glyph.advance;
        }

        //The pages are white on black: how white a pixel is says how much of the text's color it gets.
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        const [red, green, blue] = getComputedStyle(sample).color.match(/\d+/g).map(Number);

        for (let at = 0; at < pixels.data.length; at += 4)
            pixels.data.set([red, green, blue, 0 < pixels.data[at + 3] ? pixels.data[at] : 0], at);

        context.putImageData(pixels, 0, 0);
        sample.replaceChildren(canvas);
    }
    catch (error)
    {
        sample.title = "No sample: " + error.message;
    }
}

//match! What the family covers of a coverage search's blocks. Undefined without one
function fontRow(family, match)
{
    const source = fontsSource;
    const row = document.createElement("li");
    row.className = "font-row";
    row.dataset.source = source;
    row.dataset.family = family.family;

    const sample = document.createElement("div");
    sample.className = "font-sample";
    sample.textContent = "Sample";
    sample.style.opacity = "0.3";

    const info = document.createElement("div");
    info.className = "font-info";

    const name = document.createElement("div");
    name.className = "font-name";
    name.textContent = family.family;
    const details = [family.category, family.folder, family.styles.length + (1 === family.styles.length ? " style" : " styles")].filter(Boolean);
    const detail = document.createElement("span");
    detail.className = "font-detail";
    detail.textContent = details.join(" · ");
    name.append(detail);

    if ("project" !== source && fontsLists.get("project")?.families.some(entry => entry.family === family.family))
        name.append(fontBadge("In project"));

    const isInstalled = "google" === source && fontsLists.get("installed")?.families.some(entry => entry.family === family.family);

    if (isInstalled)
        name.append(fontBadge("Installed"));

    if (match)
        name.append(...coverBadges(match));

    //A local font's license is read with its sample. Google's catalog says every family is under an open license
    const license = fontBadge("google" === source ? (family.isOpenLicense ? "Open license" : "License unknown") : "License…", "google" === source && family.isOpenLicense ? "license-free" : "");
    license.dataset.license = "";
    name.append(license);

    if (family.isBrandFont)
        name.append(Object.assign(fontBadge("Brand font"), { title: "A company's own typeface: the license covers the font, not the company's trademark in its name" }));

    const styles = document.createElement("ul");
    styles.className = "font-styles";

    for (const style of family.styles)
    {
        const chip = document.createElement("li");
        chip.textContent = style.name;
        const values = document.createElement("code");
        values.textContent = style.weight.replace(" ", "–") + " " + style.slant;
        values.title = "font-weight: " + style.weight + "; font-style: " + style.slant;
        chip.append(values);
        styles.append(chip);
    }

    info.append(name, styles, fontBlocks(source, family), fontLicense(source, family));

    const actions = document.createElement("div");
    actions.className = "font-actions";
    actions.append(fontButton("Copy name", button => copyAssetReference(family.family, button, "Copy name")));

    if ("installed" === source)
        actions.append(fontButton("Export to Resources", button => exportFont(source, family.family, button)));

    if ("google" === source)
    {
        actions.append(fontButton("Download to Resources", button => exportFont(source, family.family, button)));
        actions.append(fontButton(isInstalled ? "Install again" : "Install", button => installFont(family.family, button)));
    }

    row.append(sample, info, actions);
    return row;
}

function showFontsLoading(text)
{
    document.getElementById("fonts-loading").hidden = !text;
    document.getElementById("fonts-loading-text").textContent = text;
}

//The blocks the family draws. A local font reads them as its row comes into view. Google's needs its font file, so it
//loads them only when opened, and shows Google's subsets until then
function fontBlocks(source, family)
{
    const blocks = document.createElement("details");
    blocks.className = "font-blocks";
    const summary = document.createElement("summary");
    summary.textContent = "google" === source ? "Unicode blocks (served in " + (family.subsets ?? []).join(", ") + ")" : "Unicode blocks";
    blocks.append(summary);

    if ("google" === source)
    {
        blocks.addEventListener("toggle", () =>
        {
            if (blocks.open && !blocks.dataset.loaded)
                loadFontBlocks(blocks, source, family.family);
        });
    }

    return blocks;
}

//What the font's file says about its license. Google's loads the license file of its download when opened
function fontLicense(source, family)
{
    const details = document.createElement("details");
    details.className = "font-license-terms";
    const summary = document.createElement("summary");
    summary.textContent = "google" === source ? "License (Google Fonts' license file)" : "License";
    details.append(summary);

    if ("google" === source)
    {
        details.addEventListener("toggle", () =>
        {
            if (details.open && !details.dataset.loaded)
                loadFontLicense(details.closest(".font-row"), source, family.family);
        });
    }

    return details;
}

async function loadFontRow(row)
{
    if (row.dataset.bitmap)
    {
        drawBitmapSample(row.querySelector(".font-sample"), row.dataset.bitmap);
        return;
    }

    const { source, family } = row.dataset;
    loadFontSample(row.querySelector(".font-sample"), source, family);

    if ("google" !== source)
    {
        loadFontBlocks(row.querySelector(".font-blocks"), source, family);
        loadFontLicense(row, source, family);
    }
}

async function loadFontLicense(row, source, family)
{
    const details = row.querySelector(".font-license-terms");
    const summary = details.querySelector("summary");
    const badge = row.querySelector("[data-license]");
    details.dataset.loaded = "loading";

    try
    {
        const license = await HostBridge.request("fonts.license", { source: source, family: family });
        const verdict = licenseVerdict(license);
        summary.textContent = "License: " + verdict.text;
        badge.textContent = verdict.text;
        badge.title = verdict.title;
        badge.classList.add(license.isBundlable ? "license-free" : "license-unclear");
        details.append(licenseTerms(license));
        details.dataset.loaded = "yes";
    }
    catch (error)
    {
        summary.textContent = "License: " + error.message;
        badge.textContent = "License unknown";
        delete details.dataset.loaded;
    }
}

//The badge's word on a license. Its name when it allows shipping the font. Else why not
function licenseVerdict(license)
{
    if (license.isBundlable)
        return { text: license.name, title: "This license allows shipping the font with a program." };

    if ("restricted" === license.embedding)
        return { text: "Embedding restricted", title: "The vendor forbids even embedding it in documents; shipping it needs their permission." };

    if (!license.description && !license.url)
        return { text: "No license stated", title: "The font names no license; shipping it needs the vendor's permission." };

    return { text: "License unclear", title: "Its license doesn't say it may be shipped with a program; see its terms." };
}

const embeddingTerms =
{
    installable: "May be embedded in documents, and installed from them.",
    editable: "May be embedded in documents and edited there.",
    preview: "May be embedded in documents to view and print them only.",
    restricted: "May not be embedded in documents at all (Restricted License)."
};

//The terms a font gives as a list. The License section's and the Export question's
function licenseTerms(license)
{
    const terms = document.createElement("dl");
    terms.className = "font-license";
    const entries =
    [
        ["License", license.name ? license.name + (license.description ? "\n\n" + license.description : "") : license.description || "The font names none."],
        ["License address", license.url],
        ["Copyright", license.copyright],
        ["Trademark", license.trademark],
        ["Vendor", license.vendor],
        ["Designer", license.designer],
        ["Embedding in documents", embeddingTerms[license.embedding]]
    ];

    for (const [term, value] of entries)
    {
        if (!value)
            continue;

        const name = document.createElement("dt");
        name.textContent = term;
        const text = document.createElement("dd");
        text.textContent = value;
        terms.append(name, text);
    }

    return terms;
}

//A FontFace from the font's own bytes. A page's font-src never applies to them. A face Roux doesn't send (a large CJK
//font) is drawn by its family name instead, as the browser finds it installed
async function loadFontSample(sample, source, family)
{
    const key = source + "/" + family;

    try
    {
        if (!fontsSamples.has(key))
        {
            const { data, weight, slant } = await HostBridge.request("fonts.sample", { source: source, family: family });

            if (data)
            {
                const name = "RouxSample" + ++fontFaceNumber;
                const face = new FontFace(name, Uint8Array.from(atob(data), character => character.charCodeAt(0)), { weight: weight, style: slant });
                document.fonts.add(await face.load());
                fontsSamples.set(key, { family: "\"" + name + "\"", weight: weight, slant: slant });
            }
            else
            {
                fontsSamples.set(key, { family: JSON.stringify(family), weight: weight, slant: slant });
            }
        }

        const shown = fontsSamples.get(key);
        sample.style.fontFamily = shown.family;
        sample.style.fontWeight = shown.weight.includes(" ") ? "400" : shown.weight;
        sample.style.fontStyle = shown.slant;
        sample.style.opacity = "";
    }
    catch (error)
    {
        sample.title = "No sample: " + error.message;
    }
}

async function loadFontBlocks(blocks, source, family)
{
    const summary = blocks.querySelector("summary");
    blocks.dataset.loaded = "loading";

    if ("google" === source)
        summary.textContent = "Unicode blocks (downloading the font…)";

    try
    {
        const { blocks: coverage } = await HostBridge.request("fonts.coverage", { source: source, family: family });
        showBlockCoverage(blocks, coverage);
        blocks.dataset.loaded = "yes";
    }
    catch (error)
    {
        summary.textContent = "Unicode blocks: " + error.message;
        delete blocks.dataset.loaded;
    }
}

//Fills the unfolding list of blocks: each one's name and how much of it is drawn
function showBlockCoverage(blocks, coverage)
{
    const names = coverage.slice(0, 3).map(block => block.block);
    blocks.querySelector("summary").textContent = coverage.length + " Unicode " + (1 === coverage.length ? "block" : "blocks") + (names.length ? ": " + names.join(", ") + (3 < coverage.length ? ", …" : "") : "");
    const list = document.createElement("ul");
    list.className = "font-block-list";

    for (const block of coverage)
    {
        const item = document.createElement("li");
        const share = block.covered / block.drawable;
        item.classList.toggle("partial", 1 > share);
        item.style.setProperty("--coverage", (100 * share).toFixed(1) + "%");
        item.title = block.covered + " of " + block.drawable + " characters";
        const name = document.createElement("span");
        name.textContent = block.block;
        const amount = document.createElement("span");
        amount.className = "font-block-amount";
        amount.textContent = 1 <= share ? "all " + block.drawable : block.covered + " / " + block.drawable;
        item.append(name, amount);
        list.append(item);
    }

    blocks.append(list);
}

// Exports an installed family or downloads a Google Font into the project's Resources/Fonts/<Family>. A license that
// doesn't say the font may be shipped asks first. Tach taken file name asks Replace. Keep both or Skip
async function exportFont(source, family, button)
{
    if (isFontsBusy)
        return;

    isFontsBusy = true;
    button.disabled = true;
    const lines = [];
    let isOk = true;

    try
    {
        const plan = await HostBridge.request("fonts.prepareExport", { source: source, family: family });

        if (!plan.license.isBundlable && !(await confirmFontLicense(family, plan.license)))
        {
            lines.push("Left " + family + " out of the project.");
            return;
        }

        const clashes = {};

        for (const file of plan.files.filter(file => file.isTaken))
            clashes[file.name] = await askAssetClash(plan.destination + "/" + file.name);

        showAssetsStatus(["google" === source ? "Downloading " + family + "…" : "Exporting " + family + "…"], true, "fonts-status");
        const { saved } = await HostBridge.request("fonts.export", { source: source, family: family, clashes: clashes });
        lines.push(0 < saved.length ? "Saved " + saved.join(", ") + "." : "Nothing of " + family + " was saved.");

        if (0 < saved.length && plan.license.name)
            lines.push(family + " is under the " + plan.license.name + ", which allows shipping it with a program.");
    }
    catch (error)
    {
        lines.push(family + ": " + error.message);
        isOk = false;
    }
    finally
    {
        isFontsBusy = false;
        button.disabled = false;
        showAssetsStatus(lines, isOk, "fonts-status");
    }

    await loadFonts("project", true);
}

async function installFont(family, button)
{
    if (isFontsBusy)
        return;

    isFontsBusy = true;
    button.disabled = true;
    showAssetsStatus(["Installing " + family + "…"], true, "fonts-status");

    try
    {
        const { installed } = await HostBridge.request("fonts.install", { family: family });
        showAssetsStatus(["Installed " + family + " for you: " + installed.join(", ") + ". Programs started from now on find it."], true, "fonts-status");
        fontsLists.delete("installed");
        forgetCoverMatches("installed");
    }
    catch (error)
    {
        showAssetsStatus([family + ": " + error.message], false, "fonts-status");
    }
    finally
    {
        isFontsBusy = false;
        button.disabled = false;
    }
}

//Resolves with true for Export anyway. Escape cancels.
function confirmFontLicense(family, license)
{
    const dialog = document.getElementById("fonts-license");
    const restricted = "restricted" === license.embedding ? " Its vendor even forbids embedding it in documents." : "";
    document.getElementById("fonts-license-text").textContent = family + "'s license doesn't say it may be shipped with a program." + restricted +
        " Export it only if you hold a license that allows that, since the program ships commercially.";

    document.getElementById("fonts-license-details").replaceChildren(...licenseTerms(license).childNodes);

    return new Promise(resolve =>
    {
        const listening = new AbortController();
        const choose = isExport =>
        {
            listening.abort();
            dialog.close();
            resolve(isExport);
        };

        for (const button of dialog.querySelectorAll("button"))
            button.addEventListener("click", () => choose("export" === button.value), { signal: listening.signal });

        dialog.addEventListener("cancel", event =>
        {
            event.preventDefault();
            choose(false);
        }, { signal: listening.signal });

        dialog.showModal();
    });
}

function fontButton(text, onClick)
{
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.addEventListener("click", () => onClick(button));
    return button;
}

//kind: an extra class "covers" for a coverage search's badge
function fontBadge(text, kind = "")
{
    const badge = document.createElement("span");
    badge.className = ("font-badge " + kind).trim();
    badge.textContent = text;
    return badge;
}

for (const button of document.querySelectorAll(".assets-view"))
    button.addEventListener("click", () => showAssetsView(button.dataset.view));

for (const button of document.querySelectorAll(".fonts-source"))
{
    button.classList.toggle("active", button.dataset.source === fontsSource);
    button.addEventListener("click", () => chooseFontsSource(button.dataset.source));
}

if (HostBridge.isAvailable)
{
    document.getElementById("fonts-refresh").addEventListener("click", () => loadFonts(fontsSource, true));
    document.getElementById("fonts-more").addEventListener("click", () =>
    {
        fontsShown += fontsPageSize;
        showFonts();
    });

    let searching = 0;
    document.getElementById("fonts-search").addEventListener("input", () =>
    {
        clearTimeout(searching);
        searching = setTimeout(() =>
        {
            fontsShown = fontsPageSize;
            showFonts();
        }, 150);
    });

    let readingCovers = 0;
    document.getElementById("fonts-covers").addEventListener("input", () =>
    {
        clearTimeout(readingCovers);
        readingCovers = setTimeout(readCovers, 400);
    });

    //Building PlatformBridge takes a minute the first time so the note says how far it got
    HostBridge.onEvent("fonts.progress", ({ source, text }) =>
    {
        if (!fontsLoading.has(source))
            return;

        fontsProgress.set(source, text);

        if (source === fontsSource)
            showFontsLoading(text);
    });

    //The bitmap fonts may have been generated or edited since
    document.querySelector(".tablinks[data-tab='Assets']").addEventListener("click", () =>
    {
        if (!document.getElementById("assets-fonts").hidden && "project" === fontsSource)
            loadBitmapFonts();
    });

    //A change to Project.bechaml may name other asset folders
    HostBridge.onEvent("project.changed", () =>
    {
        fontsLists.delete("project");
        forgetCoverMatches("project");
    });
}
else
{
    document.getElementById("fonts-refresh").disabled = true;
}