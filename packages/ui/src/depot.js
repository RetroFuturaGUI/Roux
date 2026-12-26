//A Dolphin Depot package in the Project tab (.bechaml/Plan.md 3.5). disc.js shows and edits the fields, and the banner it shares
//with a disc. The words to choose from are the registry's own

//Opened as a file, the page has a few words to try the fields with
let depotCatalog =
{
    categories: ["games", "emulators", "utilities", "demos", "media"],
    hosts: ["GitHub", "GitLab", "Codeberg"],
    consoles: ["gamecube", "panasonic_q", "wii_nintendont", "dolphin"],
    peripherals: ["controller", "keyboard", "memory_card", "sd2sp2"],
    textLengths: { Summary: 160, Description: 500, Permission: 500 },
    screenshotCount: 3
};

const emptyDepot = { slug: "", category: "", summary: "", description: "", host: "", repository: "", permission: "", consoles: [], peripherals: [], screenshots: [], hero: "" };
mockBlocks.depot = { ...emptyDepot, category: "demos", host: "GitHub", repository: "owner/my-app" };

//The typed fields, the choices and the tick boxes, by their OutputNote field
const depotInputs =
{
    Slug: { id: "depot-slug", key: "slug" },
    Summary: { id: "depot-summary", key: "summary" },
    Description: { id: "depot-description", key: "description" },
    Repository: { id: "depot-repository", key: "repository" },
    Permission: { id: "depot-permission", key: "permission" },
    Hero: { id: "depot-hero", key: "hero" }
};

const depotSelects =
{
    Category: { id: "depot-category", key: "category", words: "categories", empty: "Choose a category" },
    Host: { id: "depot-host", key: "host", words: "hosts", empty: "Choose a site" }
};

const depotTicks = { Consoles: { id: "depot-consoles", key: "consoles" }, Peripherals: { id: "depot-peripherals", key: "peripherals" } };

//What the core says about the app's fonts, and what it was asked about. Not in the snapshot, as looking the fonts up takes a while
let depotFontNotes = [];
let fontNotesKey = "";
let fontNotesRequest = 0;

function currentDepot()
{
    return currentBlock("depot", emptyDepot);
}

//The package with everything filled in that the project leaves out
function currentDepotEntry()
{
    if (HostBridge.isAvailable)
        return projectSnapshot?.outputs[currentPlatform()]?.entry;

    const depot = mockBlocks.depot;
    return { name: "MyApp", author: "Your Name", license: "MIT", slug: "my-app", summary: "", consoles: 0 < depot.consoles.length ? depot.consoles : ["gamecube"], peripherals: 0 < depot.peripherals.length ? depot.peripherals : ["controller"] };
}

//Called by showDisc, which shows the notes afterwards
function showDepot(isShown)
{
    document.getElementById("project-depot").hidden = !isShown;
    const entry = currentDepotEntry();

    if (!isShown || !entry)
    {
        fontNotesKey = "";
        depotFontNotes = [];
        return;
    }

    const depot = currentDepot();
    document.getElementById("depot-entry").textContent = entry.name + (entry.author ? " by " + entry.author : "") + ", " + ("NONE" == entry.license ? "no open license" : entry.license);
    document.getElementById("depot-slug").placeholder = entry.slug;
    document.getElementById("depot-summary").placeholder = entry.summary;

    for (const [name, field] of Object.entries(depotInputs))
        showDiscInput(document.getElementById(field.id), depot[field.key], name);

    for (const { id, key, words, empty } of Object.values(depotSelects))
    {
        const entries = depotCatalog[words].map(word => ({ label: word, value: word }));
        fillSelect(document.getElementById(id), withFileValue([{ label: empty, value: "" }, ...entries], depot[key]), depot[key]);
    }

    for (const { id, key } of Object.values(depotTicks))
        showDepotTicks(document.getElementById(id), depotCatalog[key], entry[key]);

    showScreenshots(depot.screenshots);

    for (const field of document.querySelectorAll("[data-depot-text]"))
        showCharactersLeft(field);

    if (fontNotesKey != currentFontNotesKey())
        loadFontNotes();
}

//A word written into the file by hand has its box too, so it can be taken out
function showDepotTicks(list, known, ticked)
{
    const words = [...known, ...ticked.filter(word => !known.includes(word))];

    //The boxes are kept while they're the right ones, so the clicked one keeps the focus
    if ([...list.querySelectorAll("input")].map(box => box.value).join() != words.join())
    {
        list.replaceChildren(...words.map(word =>
        {
            const label = document.createElement("label");
            const box = document.createElement("input");
            box.type = "checkbox";
            box.value = word;
            label.append(box, " " + word);
            return label;
        }));
    }

    for (const box of list.querySelectorAll("input"))
        box.checked = ticked.includes(box.value);
}

//All of them wait while one is typed in: an emptied one would let the others move up under the cursor
function showScreenshots(names)
{
    const list = document.getElementById("depot-screenshots");
    const count = Math.max(depotCatalog.screenshotCount, names.length);

    if (list.contains(document.activeElement) || discRefusals.has("Screenshots") || pendingEdits.has(discEditId("Screenshots")))
        return;

    while (count < list.children.length)
        list.lastElementChild.remove();

    while (count > list.children.length)
    {
        const input = document.createElement("input");
        input.spellcheck = false;
        input.autocomplete = "off";
        input.setAttribute("aria-label", "Screenshot " + (list.children.length + 1));
        list.append(input);
    }

    [...list.children].forEach((input, index) => { input.value = names[index] ?? ""; });
}

function showCharactersLeft(field)
{
    showSpaceLeft(field, depotCatalog.textLengths[field.dataset.depotText] - discTextInput(field).value.trim().length, "character");
}

function editDepot(name, change, isTyped)
{
    editOutputBlock("depot", emptyDepot, name, change, isTyped);
}

//Which fonts the app has depends on the platform, the asset folders and the App Settings
function currentFontNotesKey()
{
    const values = projectSnapshot?.project.values;
    return JSON.stringify([currentPlatform(), values?.assets, values?.appSettings]);
}

function loadFontNotes()
{
    fontNotesKey = currentFontNotesKey();
    const request = ++fontNotesRequest;

    if (!HostBridge.isAvailable)
        return;

    HostBridge.request("depot.fontNotes", { platform: currentPlatform() }).then(answer =>
    {
        //Another platform or output may be shown by now
        if (request != fontNotesRequest || !fontNotesKey)
            return;

        depotFontNotes = answer.notes;
        showDiscNotes();
    }).catch(showUnreachableCore);
}

function wireDepotFields()
{
    for (const [name, { id, key }] of Object.entries(depotInputs))
    {
        const input = document.getElementById(id);

        input.addEventListener("input", () =>
        {
            const field = input.closest("[data-depot-text]");

            if (field)
                showCharactersLeft(field);

            const value = input.value.trim();
            editDepot(name, depot => ({ ...depot, [key]: value }), true);
        });
    }

    for (const [name, { id, key }] of Object.entries(depotSelects))
    {
        const select = document.getElementById(id);

        select.addEventListener("change", () =>
        {
            const value = select.value;
            editDepot(name, depot => ({ ...depot, [key]: value }), false);
        });
    }

    //Adds or takes out the one word, in the registry's order. Without any, the usual one counts again
    for (const [name, { id, key }] of Object.entries(depotTicks))
    {
        document.getElementById(id).addEventListener("change", event =>
        {
            const word = event.target.value;
            const isTicked = event.target.checked;

            editDepot(name, depot =>
            {
                const ticked = [...currentDepotEntry()?.[key] ?? depot[key], ...(isTicked ? [word] : [])].filter(entry => isTicked || word != entry);
                const known = depotCatalog[key];
                return { ...depot, [key]: [...known.filter(entry => ticked.includes(entry)), ...ticked.filter(entry => !known.includes(entry))] };
            }, false);
        });
    }

    const screenshots = document.getElementById("depot-screenshots");
    screenshots.addEventListener("input", () =>
    {
        const names = [...screenshots.children].map(input => input.value.trim()).filter(Boolean);
        editDepot("Screenshots", depot => ({ ...depot, screenshots: names }), true);
    });
    screenshots.addEventListener("focusout", showDisc);

    //The fonts and their encoding are chosen in other tabs
    document.querySelector(".tablinks[data-tab='Project']").addEventListener("click", () =>
    {
        if (fontNotesKey)
            loadFontNotes();
    });
}

//Called by project.js once Roux serves the page
function wireDepot()
{
    HostBridge.ready.then(async () =>
    {
        depotCatalog = await HostBridge.request("depot.catalog");
        showDisc();
    }).catch(showUnreachableCore);
}

wireDepotFields();
