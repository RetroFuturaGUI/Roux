//A platform's output, its disc and its banner in the Project tab (.bechaml/Plan.md 3.4), with depot.js for a store's package. The core sends the lists to choose
//from and checks everything. This shows them. An edit changes one value of what the file holds by then, so edits never undo each other

//Opened as a file, the page has a few codes to try the fields with
let discCatalog =
{
    platforms: ["GameCube"],
    systems: [{ letter: "G", name: "GameCube" }, { letter: "D", name: "Demo disc or rerelease" }],
    regions:
    [
        { letter: "E", name: "USA", consoles: ["America"], isOfficial: true },
        { letter: "P", name: "Europe", consoles: ["Europe"], isOfficial: true },
        { letter: "J", name: "Japan", consoles: ["Japan"], isOfficial: true },
        { letter: "p", name: "Poland", consoles: ["Europe"], isOfficial: false },
        { letter: "t", name: "Thailand", consoles: ["America", "Japan"], isOfficial: false }
    ],
    consoleRegions: ["Japan", "America", "Europe"],
    publishers: ["01", "5D", "5d"],
    takenGames: { G: ["FZ", "MA"], D: ["43"] },
    languages: { Japan: ["Japanese"], America: ["English"], Europe: ["English", "German", "French", "Spanish", "Italian", "Dutch"] },
    textBytes: { ShortName: 31, ShortMaker: 31, LongName: 63, LongMaker: 63, Description: 127 }
};

const emptyDisc = { system: "", game: "", region: "", publisher: "", consoleRegion: "", number: 0, version: 0, edge: "", layout: [] };
const emptyBanner = { image: "", texts: [] };
const emptyBannerText = { shortName: "", longName: "", shortMaker: "", longMaker: "", description: "" };
let mockOutput = "DiscImage";
const mockPlace = { assetPlace: "", extraAssets: [] };
const mockBlocks = { disc: { ...emptyDisc, game: "Ma", region: "p", publisher: "my" }, banner: emptyBanner };

//The typed fields of <Disc>, and the banner's picture: their value there, and what they take
const discInputs =
{
    Game: { id: "disc-game", key: "game", pattern: /^([A-Za-z0-9]{2})?$/, message: "Two letters or digits, such as Ma." },
    Publisher: { id: "disc-publisher", key: "publisher", pattern: /^([A-Za-z0-9]{2})?$/, message: "Two letters or digits, such as my." },
    Number: { id: "disc-number", key: "number", isNumber: true, pattern: /^(\d|[1-9]\d|1\d\d|2[0-4]\d|25[0-5])?$/, message: "A whole number from 0 to 255." },
    Version: { id: "disc-version", key: "version", isNumber: true, pattern: /^(\d|[1-9]\d|1\d\d|2[0-4]\d|25[0-5])?$/, message: "A whole number from 0 to 255." },
    Image: { id: "disc-image", key: "image", isBanner: true, pattern: /^/, message: "" }
};

const discTextKeys = { ShortName: "shortName", LongName: "longName", ShortMaker: "shortMaker", LongMaker: "longMaker", Description: "description" };

//Why a field's last input wasn't written, by its OutputNote field. Such an input keeps what was typed
const discRefusals = new Map();
let shownDiscPlatform = "";
let shownLanguage = "English";

function currentOutput()
{
    return HostBridge.isAvailable ? projectSnapshot?.project.values?.platformSettings[currentPlatform()]?.output ?? "Homebrew" : mockOutput;
}

function currentBlock(key, empty)
{
    return (HostBridge.isAvailable ? projectSnapshot?.project.values?.platformSettings[currentPlatform()]?.[key] : mockBlocks[key]) ?? empty;
}

function currentDisc()
{
    return currentBlock("disc", emptyDisc);
}

function currentBanner()
{
    return currentBlock("banner", emptyBanner);
}

function currentDiscNotes()
{
    return [...projectSnapshot?.outputs[currentPlatform()]?.notes ?? [], ...depotFontNotes];
}

function isPackage()
{
    return "DolphinDepot" == currentOutput();
}

//Whose menu shows the banner. A package's is an American disc's, in English
function consoleOfBanner()
{
    return isPackage() ? "America" : consoleOfDisc(currentDisc());
}

function consolesOfRegion(letter)
{
    return discCatalog.regions.find(region => region.letter == letter)?.consoles ?? [];
}

function consoleOfDisc(disc)
{
    return discCatalog.consoleRegions.includes(disc.consoleRegion) ? disc.consoleRegion : consolesOfRegion(disc.region)[0] ?? "America";
}

function discTextInput(field)
{
    return field.querySelector("input, textarea");
}

function showDisc()
{
    const platform = currentPlatform();
    const hasDiscs = discCatalog.platforms.includes(platform);
    const isShown = hasDiscs && "Homebrew" != currentOutput();

    if (shownDiscPlatform != platform)
        discRefusals.clear();

    shownDiscPlatform = platform;
    document.getElementById("project-output-field").hidden = !hasDiscs;
    document.getElementById("project-output").value = currentOutput();
    showAssetPlace(hasDiscs);
    document.getElementById("project-disc").hidden = !isShown || isPackage();
    document.getElementById("project-banner").hidden = !isShown;
    showDepot(isShown && isPackage());

    if (!isShown)
        return showDiscNotes();

    const disc = currentDisc();
    const settings = currentBanner();

    for (const [name, input] of Object.entries(discInputs))
        showDiscInput(document.getElementById(input.id), String((input.isBanner ? settings : disc)[input.key]), name);

    showDiscSelects(disc);
    showDiscInput(document.getElementById("disc-layout"), disc.layout.join("\n"), "Layout");

    const picture = projectSnapshot?.outputs[platform]?.bannerPicture ?? "";
    const banner = document.getElementById("disc-banner");
    banner.hidden = !picture;

    if (picture)
        banner.src = picture;
    else
        banner.removeAttribute("src");

    showDiscLanguages(settings);
    showDiscTexts(settings);
    showDiscNotes();
}

//Where the console's files lie, whatever its output
function showAssetPlace(isShown)
{
    for (const id of ["project-assetplace-field", "project-extraassets-field"])
        document.getElementById(id).hidden = !isShown;

    if (!isShown)
        return;

    const settings = HostBridge.isAvailable ? projectSnapshot?.project.values?.platformSettings[currentPlatform()] : mockPlace;
    const select = document.getElementById("project-assetplace");
    select.options[0].textContent = "From the output: " + ("Homebrew" == currentOutput() ? "inside the program" : "beside the app");
    select.value = settings?.assetPlace ?? "";
    showDiscInput(document.getElementById("project-extraassets"), (settings?.extraAssets ?? []).join("\n"), "ExtraAssets");
}

function editAssetPlace(name, key, value, isTyped)
{
    const platform = currentPlatform();
    discRefusals.delete(name);

    if (!HostBridge.isAvailable)
    {
        mockPlace[key] = value;
        return showDisc();
    }

    const send = () => sendEdit("project.edit", { key: key, platform: platform, value: value }, answer => showOutputAnswer(answer, platform, name));

    if (isTyped)
        delayedEdit(discEditId(name), send);
    else
        immediateEdit(send);
}

//name is the OutputNote field the edit belongs to
function showOutputAnswer(answer, platform, name)
{
    projectSnapshot = answer.snapshot;

    if (!answer.isWritten && currentPlatform() == platform)
        discRefusals.set(name, answer.message);

    //A file broken outside meanwhile takes the whole form with it
    if (projectSnapshot.project.values)
        showDisc();
    else
        showSnapshot(projectSnapshot);
}

function discEditId(name)
{
    return "disc:" + currentPlatform() + ":" + name;
}

//Leaves alone what's being typed or still waits to be sent, and what was typed but not taken
function showDiscInput(input, value, name)
{
    if (document.activeElement != input && !discRefusals.has(name) && !pendingEdits.has(discEditId(name)))
        input.value = value;
}

function showDiscSelects(disc)
{
    showDiscEdge(disc);
    const systems = discCatalog.systems.map(system => ({ label: system.letter + "  " + system.name, value: system.letter }));
    fillSelect(document.getElementById("disc-system"), withFileValue(systems, disc.system), disc.system || "G");

    const region = document.getElementById("disc-region");
    region.replaceChildren(new Option("Choose a region", ""));

    for (const [label, isOfficial] of [["Official letters", true], ["Other nations", false]])
    {
        const group = document.createElement("optgroup");
        group.label = label;
        group.append(...discCatalog.regions.filter(entry => isOfficial == entry.isOfficial).map(entry => new Option(entry.letter + "  " + entry.name, entry.letter)));
        region.append(group);
    }

    if (disc.region && ![...region.options].some(option => option.value == disc.region))
        region.add(new Option(disc.region, disc.region));

    region.value = disc.region;

    //Only the consoles the letter belongs to, so the two can't be mixed up
    const consoles = consolesOfRegion(disc.region);
    const offered = (0 < consoles.length ? consoles : discCatalog.consoleRegions).map(name => ({ label: name, value: name }));
    const automatic = { label: 0 < consoles.length ? "From the region: " + consoles[0] : "From the region", value: "" };
    fillSelect(document.getElementById("disc-console"), withFileValue([automatic, ...offered], disc.consoleRegion), disc.consoleRegion);

    const name = consoleOfDisc(disc);
    document.getElementById("disc-console-hint").textContent = disc.region || disc.consoleRegion
        ? "Starts on " + name + "'s consoles only, " + ("Europe" == name ? "which show 50 and 60 Hz" : "which show 60 Hz") + ". On the disc at 0x458 as " + discCatalog.consoleRegions.indexOf(name) + "."
        : "Follows from the region.";
}

//"" stands for the inner edge, as in the file
function showDiscEdge(disc)
{
    const edges = [{ label: "Inner edge, right behind the program", value: "" }, { label: "Outer edge, where the drive reads faster", value: "Outer" }];
    const edge = "Inner" == disc.edge ? "" : disc.edge;
    fillSelect(document.getElementById("disc-edge"), withFileValue(edges, edge), edge);
    document.getElementById("disc-edge-hint").textContent = "Outer" == edge
        ? "The image always takes 1.4 GB, and writing it takes longer. SD cards and devices that replace the drive gain nothing."
        : "The image is as small as the app. At the outer edge the drive reads about half as fast again, but the image always takes 1.4 GB.";
}

//A value written into the file by hand is shown too, even when it's wrong
function withFileValue(entries, value)
{
    return !value || entries.some(entry => entry.value == value) ? entries : [...entries, { label: value, value: value }];
}

//The console's languages, then the others that have texts
function discLanguages(settings)
{
    const ofConsole = discCatalog.languages[consoleOfBanner()];

    if (isPackage())
        return { ofConsole: ofConsole, all: ofConsole };

    return { ofConsole: ofConsole, all: [...new Set([...ofConsole, ...settings.texts.map(text => text.language).filter(Boolean)])] };
}

function showDiscLanguages(settings)
{
    const languages = discLanguages(settings);
    const list = document.getElementById("disc-languages");

    if (!languages.all.includes(shownLanguage))
        shownLanguage = languages.all[0];

    //The buttons are kept while they're the right ones, so the pressed one keeps the focus
    if ([...list.children].map(button => button.value).join() != languages.all.join())
    {
        list.replaceChildren(...languages.all.map(language =>
        {
            const button = document.createElement("button");
            button.type = "button";
            button.value = language;
            button.textContent = language;
            return button;
        }));
    }

    for (const button of list.children)
    {
        button.classList.toggle("active", button.value == shownLanguage);
        button.setAttribute("aria-pressed", String(button.value == shownLanguage));
    }

    const others = isPackage() ? "The store shows the full name and the full developer name. What's left out is the project's name and first author." : "English" == shownLanguage ? "What it leaves out is the project's name and first author. The other languages take what they leave out from here." : "What it leaves out is taken from the English texts, shown in gray.";
    document.getElementById("disc-language-hint").textContent = languages.ofConsole.includes(shownLanguage) ? others
        : "English" == shownLanguage ? "Not shown by " + consoleOfBanner() + "'s consoles, but fills in what " + languages.ofConsole[0] + " leaves out."
        : "Not shown by " + consoleOfBanner() + "'s consoles. It stays in the file.";
}

//What the banner holds for a text that's left out, as the core's bannerTexts finds it
function discTextFallback(settings, key)
{
    const english = "English" == shownLanguage ? "" : settings.texts.find(text => "English" == text.language)?.[key];
    const values = projectSnapshot?.project.values ?? { name: "MyApp", authors: ["Your Name"] };
    return english || ("description" == key ? "" : key.endsWith("Name") ? values.name : values.authors[0] ?? "");
}

function showDiscTexts(settings)
{
    const text = settings.texts.find(entry => shownLanguage == entry.language) ?? emptyBannerText;

    for (const field of document.querySelectorAll("[data-disc-text]"))
    {
        const name = field.dataset.discText;
        const input = discTextInput(field);
        showDiscInput(input, text[discTextKeys[name]], "Text/" + shownLanguage + "/" + name);
        input.placeholder = discTextFallback(settings, discTextKeys[name]);
        showBytesLeft(field);
    }
}

//Shift-JIS takes two bytes for all but ASCII and the half-width katakana. Windows-1252 takes one for each character
function discTextLength(text)
{
    if ("Japan" != consoleOfBanner())
        return [...text].length;

    return [...text].reduce((sum, character) => sum + (/[\0-\x7F\uFF61-\uFF9F]/.test(character) ? 1 : 2), 0);
}

function showBytesLeft(field)
{
    showSpaceLeft(field, discCatalog.textBytes[field.dataset.discText] - discTextLength(discTextInput(field).value), "byte");
}

function showSpaceLeft(field, left, unit)
{
    const count = field.querySelector(".disc-count");
    count.textContent = Math.abs(left) + " " + unit + (1 == Math.abs(left) ? "" : "s") + (0 > left ? " too long" : " left");
    count.classList.toggle("over", 0 > left);
}

//The ID as the fields show it, before it's written. A dot stands for what's missing
function showDiscId()
{
    const code = id => document.getElementById(id).value.padEnd(2, "·");
    document.getElementById("disc-id").textContent = (document.getElementById("disc-system").value || "G") + code("disc-game") + (document.getElementById("disc-region").value || "·") + code("disc-publisher");
}

//Every code in use under the system, a line for each first character, the typed one marked in either case
function showTakenCodes()
{
    const system = document.getElementById("disc-system").value || "G";
    const typed = document.getElementById("disc-game").value.toLowerCase();
    const codes = [...discCatalog.takenGames[system] ?? []].sort();
    const lines = new Map();

    for (const code of codes)
        lines.set(code[0], [...lines.get(code[0]) ?? [], code]);

    document.getElementById("disc-taken-summary").textContent = codes.length + " codes in use for " + system;
    document.getElementById("disc-taken-codes").replaceChildren(...[...lines.values()].map(line =>
    {
        const row = document.createElement("p");

        for (const code of line)
        {
            const isTyped = typed == code.toLowerCase();
            const mark = document.createElement(isTyped ? "mark" : "span");
            mark.textContent = code;
            row.append(mark, " ");
        }

        return row;
    }));
}

function noteField(note)
{
    return note.field.startsWith("Text/") ? document.querySelector("[data-disc-text=\"" + CSS.escape(note.field.split("/")[2] ?? "") + "\"]") : document.querySelector("[data-disc~=\"" + CSS.escape(note.field) + "\"]");
}

//Puts what the core and the page's own checks say under each field, and the rest above them
function showDiscNotes()
{
    const notes = currentDiscNotes();

    for (const field of document.querySelectorAll("#project-assetplace-field, #project-extraassets-field, #project-disc .field[data-disc], #project-depot .field[data-disc], #project-banner .field[data-disc], #project-banner .field[data-disc-text]"))
    {
        const names = field.dataset.disc?.split(" ") ?? ["Text/" + shownLanguage + "/" + field.dataset.discText];
        const own = names.flatMap(name => discRefusals.has(name) ? [{ severity: "error", text: discRefusals.get(name) }] : notes.filter(note => note.field == name));
        const has = severity => own.some(note => note.severity == severity);

        setFieldMessage(field, own.map(note => note.text).join(" "));
        field.classList.toggle("invalid", has("error"));
        field.classList.toggle("warned", !has("error") && has("warning"));
        field.classList.toggle("noted", !has("error") && !has("warning") && has("note"));
    }

    const others = notes.filter(note => !noteField(note));
    const list = document.getElementById(isPackage() ? "depot-notes" : "disc-notes");
    list.hidden = 0 == others.length;
    list.replaceChildren(...others.map(note =>
    {
        const item = document.createElement("li");
        item.className = note.severity;
        item.textContent = note.text;
        return item;
    }));

    for (const button of document.getElementById("disc-languages").children)
    {
        const own = notes.filter(note => note.field.startsWith("Text/" + button.value + "/"));
        button.classList.toggle("error", own.some(note => "error" == note.severity));
        button.classList.toggle("warning", own.some(note => "warning" == note.severity));
    }

    showDiscId();
    showTakenCodes();
}

//Writes one change to the disc or the banner. name is the OutputNote field it belongs to
function editDisc(name, change, isTyped)
{
    editOutputBlock("disc", emptyDisc, name, change, isTyped);
}

function editBanner(name, change, isTyped)
{
    editOutputBlock("banner", emptyBanner, name, change, isTyped);
}

function editOutputBlock(key, empty, name, change, isTyped)
{
    const platform = currentPlatform();
    discRefusals.delete(name);

    if (!HostBridge.isAvailable)
    {
        mockBlocks[key] = change(mockBlocks[key]);
        return showDisc();
    }

    const send = () => sendEdit("project.edit", () => ({ key: key, platform: platform, value: change(projectSnapshot.project.values?.platformSettings[platform]?.[key] ?? empty) }), answer => showOutputAnswer(answer, platform, name));

    if (isTyped)
        delayedEdit(discEditId(name), send);
    else
        immediateEdit(send);
}

function changedBannerText(settings, language, key, value)
{
    const isThere = settings.texts.some(text => language == text.language);
    const texts = isThere ? settings.texts : [...settings.texts, { ...emptyBannerText, language: language }];
    return { ...settings, texts: texts.map(text => language == text.language ? { ...text, [key]: value } : text) };
}

function wireDiscFields()
{
    for (const [name, field] of Object.entries(discInputs))
    {
        const input = document.getElementById(field.id);

        input.addEventListener("input", () =>
        {
            const value = input.value.trim();

            if (!field.pattern.test(value))
            {
                cancelEdit(discEditId(name));
                discRefusals.set(name, field.message);
                return showDiscNotes();
            }

            showDiscId();
            const edit = field.isBanner ? editBanner : editDisc;
            edit(name, settings => ({ ...settings, [field.key]: field.isNumber ? Number(value) : value }), true);
        });
    }

    const assetPlace = document.getElementById("project-assetplace");
    assetPlace.addEventListener("change", () => editAssetPlace("AssetPlace", "assetPlace", assetPlace.value, false));

    const extraAssets = document.getElementById("project-extraassets");
    extraAssets.addEventListener("input", () => editAssetPlace("ExtraAssets", "extraAssets", extraAssets.value.split("\n").map(line => line.trim()).filter(Boolean), true));

    const system = document.getElementById("disc-system");
    system.addEventListener("change", () =>
    {
        const letter = system.value;
        editDisc("System", disc => ({ ...disc, system: letter }), false);
    });

    //The console stays only when the new letter belongs to it too
    const region = document.getElementById("disc-region");
    region.addEventListener("change", () =>
    {
        const letter = region.value;
        editDisc("Region", disc => ({ ...disc, region: letter, consoleRegion: consolesOfRegion(letter).includes(disc.consoleRegion) ? disc.consoleRegion : "" }), false);
    });

    const consoleSelect = document.getElementById("disc-console");
    consoleSelect.addEventListener("change", () =>
    {
        const name = consoleSelect.value;
        editDisc("ConsoleRegion", disc => ({ ...disc, consoleRegion: name }), false);
    });

    const edge = document.getElementById("disc-edge");
    edge.addEventListener("change", () =>
    {
        const name = edge.value;
        editDisc("Edge", disc => ({ ...disc, edge: name }), false);
    });

    const layout = document.getElementById("disc-layout");
    layout.addEventListener("input", () =>
    {
        const names = layout.value.split("\n").map(line => line.trim()).filter(Boolean);
        editDisc("Layout", disc => ({ ...disc, layout: names }), true);
    });

    document.getElementById("disc-languages").addEventListener("click", event =>
    {
        const button = event.target.closest("button");

        if (!button)
            return;

        flushPendingEdits();
        shownLanguage = button.value;
        showDisc();
    });

    for (const field of document.querySelectorAll("[data-disc-text]"))
    {
        const input = discTextInput(field);

        input.addEventListener("input", () =>
        {
            const language = shownLanguage;
            const value = input.value;
            showBytesLeft(field);
            editBanner("Text/" + language + "/" + field.dataset.discText, settings => changedBannerText(settings, language, discTextKeys[field.dataset.discText], value), true);
        });
    }

    for (const id of ["project-platform", "project-platforms"])
        document.getElementById(id).addEventListener("change", showDisc);
}

function showDiscCatalog()
{
    document.getElementById("disc-publishers").replaceChildren(...discCatalog.publishers.map(code => new Option(code, code)));
}

//Called by project.js once Roux serves the page
function wireDisc()
{
    const output = document.getElementById("project-output");
    output.addEventListener("change", () => sendProjectEdit({ key: "output", platform: currentPlatform(), value: output.value }, output, true));

    HostBridge.ready.then(async () =>
    {
        discCatalog = await HostBridge.request("disc.catalog");
        showDiscCatalog();
        showDisc();
    }).catch(showUnreachableCore);
}

wireDiscFields();

if (!HostBridge.isAvailable)
{
    document.getElementById("project-output").addEventListener("change", event =>
    {
        mockOutput = event.target.value;
        showDisc();
    });

    showDiscCatalog();
}
