//The "Find…" panel under a font row. The Assets tab's family search and its Covers search, to pick a bitmap font's block
//or fallback font (a face, Extras tab) or a character set's font (a family, App tab). One panel is open at a time,
//showing the rows again shows it again, with what was typed

const fontFinderShownCount = 60;

//The open panel or null. Key names its row, source is what it searches, coversText the blocks, onPick takes
//the picked font's option value (fontSourceValue) or, for a character set, the family
let fontFinder = null;

//"source|Thai,Lao" to a Map of family to what it covers, null while it's asked for, or why it can't be read
const fontFinderMatches = new Map();

const fontFinderSourceLabels = { installed: "Installed", project: "In the project" };

//kind: "faces" lists faces (family and style). "families" lists families, for a character set
function openFontFinder(key, kind, covers, onPick)
{
    fontFinder = { key: key, kind: kind, source: "installed", search: "", coversText: covers.join(", "), onPick: onPick, list: null };
}

function closeFontFinder()
{
    fontFinder = null;
}

function isFontFinderOpen(key)
{
    return null != fontFinder && key == fontFinder.key;
}

//The "Find…" button of a row. clicking it opens or closes the row's panel
function fontFinderButton(key, kind, covers, onPick, refresh)
{
    const element = button(isFontFinderOpen(key) ? "Close" : "Find…", {});
    element.title = "Search the fonts by name and by the Unicode blocks they cover";
    element.addEventListener("click", () =>
    {
        if (isFontFinderOpen(key))
            closeFontFinder();
        else
            openFontFinder(key, kind, covers, onPick);

        refresh();
    });

    return element;
}

//The open panel's content, for the row named key; null when it's closed there
function fontFinderPanel(key)
{
    if (!isFontFinderOpen(key))
        return null;

    const panel = document.createElement("div");
    panel.className = "font-finder";

    const sources = document.createElement("div");
    sources.className = "font-finder-sources";

    for (const source of Object.keys(fontFinderSourceLabels))
    {
        const choice = button(fontFinderSourceLabels[source], {});
        choice.classList.toggle("active", source == fontFinder.source);
        choice.addEventListener("click", () =>
        {
            fontFinder.source = source;

            for (const other of sources.querySelectorAll("button"))
                other.classList.toggle("active", other == choice);

            showFontFinderList();
        });

        sources.append(choice);
    }

    const search = Object.assign(document.createElement("input"), { type: "search", placeholder: "Search families", value: fontFinder.search });
    search.setAttribute("aria-label", "Search families");
    search.addEventListener("input", () =>
    {
        fontFinder.search = search.value;
        showFontFinderList();
    });

    const covers = Object.assign(document.createElement("input"), { type: "search", placeholder: "Covers: Thai, Lao", value: fontFinder.coversText });
    covers.setAttribute("aria-label", "Unicode blocks the fonts cover");
    covers.title = "Unicode blocks, separated by commas: only the fonts drawing at least half of each stay";
    covers.setAttribute("list", "font-finder-blocks");

    let readingCovers = 0;
    covers.addEventListener("input", () =>
    {
        clearTimeout(readingCovers);
        readingCovers = setTimeout(() =>
        {
            fontFinder.coversText = covers.value;
            showFontFinderList();
        }, 400);
    });

    const blockNames = document.createElement("datalist");
    blockNames.id = "font-finder-blocks";
    blockNames.append(...fontBlockNames.map(name => new Option(name)));

    const fields = document.createElement("div");
    fields.className = "font-finder-fields";
    fields.append(search, covers, blockNames);

    const note = document.createElement("span");
    note.className = "hint";

    const list = document.createElement("ul");
    list.className = "font-finder-list";

    panel.append(sources, fields, note, list);
    fontFinder.list = list;
    fontFinder.note = note;
    showFontFinderList();
    return panel;
}

//"thai, lao" names Thai and Lao. a name that's no block is said, and nothing is searched until it's corrected
function fontFinderCovers()
{
    const names = fontFinder.coversText.split(",").map(name => name.trim()).filter(Boolean);
    const blocks = names.map(name => fontBlockNames.find(block => block.toLowerCase() == name.toLowerCase()));
    const unknown = names.filter((name, index) => !blocks[index]);
    return { blocks: 0 < unknown.length ? [] : blocks, problem: 0 < unknown.length ? "No Unicode block is named " + unknown.join(", ") + "." : "" };
}

function showFontFinderList()
{
    if (!fontFinder?.list)
        return;

    const { blocks, problem } = fontFinderCovers();
    const search = fontFinder.search.trim().toLowerCase();
    let wait = "";
    const matches = 0 < blocks.length ? fontFinderCoverMatches(fontFinder.source, blocks) : undefined;

    if (null === matches)
        wait = "Searching the fonts covering " + blocks.join(" and ") + "… The first search of a source reads every font, which takes a moment.";
    else if ("string" == typeof matches)
        wait = matches;

    const faces = fontFaces[fontFinder.source].filter(face => !search || face.family.toLowerCase().includes(search));
    const covered = matches instanceof Map ? faces.filter(face => matches.has(face.family)) : wait ? [] : faces;
    const shown = "families" == fontFinder.kind ? covered.filter((face, index) => covered.findIndex(other => other.family == face.family) == index) : covered;
    const entries = shown.map(face => fontFinderFaceEntry(face, matches instanceof Map ? matches.get(face.family) : undefined));

    const what = "families" == fontFinder.kind ? (1 == entries.length ? "family" : "families") : 1 == entries.length ? "font" : "fonts";
    const covering = 0 < blocks.length ? " drawing at least half of " + blocks.join(" and ") : "";
    fontFinder.note.textContent = problem || wait || fontFacesNotes[fontFinder.source] || (entries.length + " " + what + covering + (fontFinderShownCount < entries.length ? "; the first " + fontFinderShownCount + " are shown, so narrow the search." : "."));
    fontFinder.list.replaceChildren(...entries.slice(0, fontFinderShownCount));
}

//The core's families covering the blocks, asked once per source and blocks
function fontFinderCoverMatches(source, blocks)
{
    const key = source + "|" + blocks.join(",");

    if (!fontFinderMatches.has(key) && HostBridge.isAvailable)
    {
        fontFinderMatches.set(key, null);

        HostBridge.request("fonts.covering", { source: source, blocks: blocks })
            .then(answer => fontFinderMatches.set(key, new Map(answer.matches.map(match => [match.family, match]))))
            .catch(error => fontFinderMatches.set(key, "Can't search: " + error.message))
            .finally(showFontFinderList);
    }

    //Opened as a file, every font covers every block
    return HostBridge.isAvailable ? fontFinderMatches.get(key) : undefined;
}

function fontFinderFaceEntry(face, match)
{
    const isFamilies = "families" == fontFinder.kind;
    const name = isFamilies ? face.family : face.family + " " + face.style;
    const detail = isFamilies ? "" : face.file ?? "";
    const badges = match ? match.blocks.map(block => fontBadge(block.block + " " + (block.covered == block.drawable ? "all " + block.drawable : block.covered + " / " + block.drawable), "covers")) : [];
    return fontFinderEntry(name, detail, badges, isFamilies ? face.family : fontSourceValue(face));
}

//value: what picking it passes on.
function fontFinderEntry(name, detail, badges, value)
{
    const item = document.createElement("li");

    const text = document.createElement("div");
    text.className = "font-name";
    text.textContent = name;

    if (detail)
        text.append(Object.assign(document.createElement("span"), { className: "font-detail", textContent: detail }));

    text.append(...badges);

    const pick = button("Pick", {});
    pick.addEventListener("click", () =>
    {
        const onPick = fontFinder.onPick;
        closeFontFinder();
        onPick(value);
    });

    item.append(text, pick);
    return item;
}