//What a project says about its Dolphin Depot package, checked (.bechaml/Plan.md 3.5) against what the store's registry takes.
//As with a disc (DiscChecks.ts), the Project tab refuses an edit that can't be right, and the rest becomes a note
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { BannerSettings, DepotSettings, OutputNote, ProjectValues } from "@retrofuturagui/roux-protocol";
import { bannerNotes, bannerTexts, type Mistake } from "../disc/BannerChecks.js";
import { pngSize } from "../disc/PngImage.js";
import { duplicate, relativePathMistake } from "../project/Values.js";

//The registry's own words, in its order
export const depotCategories: readonly string[] = ["games", "emulators", "utilities", "demos", "media"];
export const depotConsoles: readonly string[] = ["gamecube", "panasonic_q", "triforce", "tdev", "gdev", "npdp_reader", "nr_reader", "wii_nintendont", "wii_swiss", "dolphin"];
export const depotPeripherals: readonly string[] =
[
    "controller", "keyboard", "gb_player", "gba_link_cable", "microphone", "memory_card", "disc", "action_pad", "dk_bongos", "steering_wheel", "sd_gecko",
    "sd2sp2", "m2loader", "mmce", "bba", "modem", "eth2gc", "gcloader", "cubeode", "flippydrive", "picoboot", "usb_gecko"
];

//Where the .dol can be published
export const depotHosts: readonly string[] = ["GitHub", "GitLab", "Codeberg"];

//How many characters fit, by the text's name in Project.bechaml
export const depotTextLengths = { Summary: 160, Description: 500, Permission: 500 } as const;

export const screenshotCount = 3;
export const screenshotSize = { width: 640, height: 480 } as const;
export const heroSize = { width: 640, height: 160 } as const;

//What the package says about the app, with everything filled in that the project leaves out. "" for what's still missing
export interface DepotEntry
{
    readonly name: string; //the banner's full name and full developer name, else the project's name and first author
    readonly author: string;
    readonly license: string; //by its SPDX name, "NONE" for a proprietary app
    readonly slug: string;
    readonly summary: string;
    readonly description: string;
    readonly permission: string;
    readonly consoles: readonly string[];
    readonly peripherals: readonly string[];
}

export function depotEntry(depot: DepotSettings | undefined, banner: BannerSettings | undefined, project: Pick<ProjectValues, "name" | "authors" | "license">): DepotEntry
{
    const listed = (words: readonly string[] | undefined, usual: string) => words && 0 < words.length ? words : [usual];

    const texts = bannerTexts(banner, "English", "", []);

    return {
        name: texts.longName.text.trim() || project.name,
        author: texts.longMaker.text.trim() || (project.authors[0] ?? "").trim(),
        license: isOpen(project.license) ? project.license.trim() : "NONE",
        slug: depot?.slug || project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
        summary: (depot?.summary || texts.description.text.replace(/\s*\n\s*/g, " ")).trim(),
        description: (depot?.description ?? "").trim(),
        permission: (depot?.permission ?? "").trim(),
        consoles: listed(depot?.consoles, "gamecube"),
        peripherals: listed(depot?.peripherals, "controller")
    };
}

function isOpen(license: string): boolean
{
    return !["", "proprietary", "none"].includes(license.trim().toLowerCase());
}

//What can't be right, whatever else is still to be filled in
function mistakesOf(depot: DepotSettings): Mistake[]
{
    const mistakes: Mistake[] = [];
    const wrong = (field: string, text: string) => mistakes.push({ field: field, text: text });

    if (depot.slug && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(depot.slug))
        wrong("Slug", "The slug is made of lowercase letters and digits, with single hyphens between them, such as my-app.");

    if (depot.category && !depotCategories.includes(depot.category))
        wrong("Category", "There's no category " + depot.category + ". They are " + depotCategories.join(", ") + ".");

    if (depot.host && !depotHosts.includes(depot.host))
        wrong("Host", "Roux doesn't know releases on " + depot.host + ", only on " + depotHosts.join(", ") + ".");

    if (depot.repository && !/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(depot.repository))
        wrong("Repository", "The repository is its owner and its name, such as owner/my-app, without the site's address.");

    for (const [field, what, words, known] of [["Consoles", "console", depot.consoles, depotConsoles], ["Peripherals", "peripheral", depot.peripherals, depotPeripherals]] as const)
    {
        const unknown = words.find(word => !known.includes(word));
        const twice = duplicate(words);

        if (undefined !== unknown)
            wrong(field, "The store has no " + what + " " + unknown + ". It knows " + known.join(", ") + ".");
        else if (undefined !== twice)
            wrong(field, twice + " is listed twice.");
    }

    if (screenshotCount < depot.screenshots.length)
        wrong("Screenshots", "The store shows " + screenshotCount + " screenshots at most, not " + depot.screenshots.length + ".");

    for (const [field, name] of [...depot.screenshots.map(name => ["Screenshots", name] as const), ...(depot.hero ? [["Hero", depot.hero] as const] : [])])
    {
        const mistake = depotPathMistake(name);

        if (mistake)
            wrong(field, (name ? name + ": " : "") + mistake);
    }

    const twice = duplicate(depot.screenshots);

    if (undefined !== twice)
        wrong("Screenshots", twice + " is listed twice.");

    return mistakes;
}

//Why a picture's path can't be one, whether or not there's a file
export function depotPathMistake(name: string): string
{
    return relativePathMistake(name) || (name.split("/").includes("..") ? "The picture lies inside the project folder." : "");
}

//Empty when the Project tab may write the settings, else why it can't
export function depotMistake(depot: DepotSettings): string
{
    return mistakesOf(depot)[0]?.text ?? "";
}

//The registry takes ASCII only. "" when the text is. what begins the sentence, here and in textMistake
function foreignMistake(what: string, text: string): string
{
    const foreign = /[^\x00-\x7F]/u.exec(text)?.[0];
    return undefined === foreign ? "" : what + " can't hold " + foreign + ": the store takes ASCII characters only.";
}

//Why the registry wouldn't take a text, "" when it would
function textMistake(what: string, text: string, length: number | undefined, isOneLine: boolean): string
{
    const foreign = foreignMistake(what, text);

    if (foreign)
        return foreign;

    if (isOneLine && text.includes("\n"))
        return what + " is one line.";

    if (/[^\P{Cc}\n]/u.test(text))
        return what + " holds a control character, such as a tab.";

    return undefined !== length && length < text.length ? what + " has " + text.length + " characters, but only " + length + " fit." : "";
}

//Everything to say about a package's settings, its banner's last. Each is undefined when the project doesn't have it yet
export async function depotNotes(depot: DepotSettings | undefined, banner: BannerSettings | undefined, project: Pick<ProjectValues, "name" | "authors" | "license">, projectFolder: string): Promise<OutputNote[]>
{
    //A package's banner has one language and Western European letters, as an American disc's
    const ofBanner = () => bannerNotes(banner, "America", projectFolder, project.name, project.authors);

    if (!depot)
        return [{ severity: "error", field: "DolphinDepot", text: "A Dolphin Depot package needs a category and a release in <DolphinDepot>." }, ...(banner ? await ofBanner() : [])];

    const notes: OutputNote[] = mistakesOf(depot).map(mistake => ({ severity: "error", ...mistake }));
    const wrong = (field: string, text: string) => { if (text) notes.push({ severity: "error", field: field, text: text }); };
    const entry = depotEntry(depot, banner, project);

    if (!entry.slug)
        wrong("Slug", "The package needs a slug, its folder's name in the store: the project's name has no letters or digits to make one of.");

    if (!depot.category)
        wrong("Category", "The package needs a category: " + depotCategories.join(", ") + ".");

    if (!depot.host && !depot.repository)
        wrong("Release", "The package needs a <Release>, where the store finds the .dol: a Host and a Repository.");
    else if (!depot.host)
        wrong("Host", "The release needs a Host: " + depotHosts.join(", ") + ".");
    else if (!depot.repository)
        wrong("Repository", "The release needs a Repository, such as owner/my-app.");

    if (!entry.summary)
        wrong("Summary", "The package needs a Summary, or a banner with an English description to take it from.");
    else
        wrong("Summary", textMistake(depot.summary ? "Summary" : "Summary, left out and so taken from the banner's English description,", entry.summary, depotTextLengths.Summary, true));

    wrong("Description", textMistake("Description", entry.description, depotTextLengths.Description, false));

    if (!entry.permission && "NONE" === entry.license)
        wrong("Permission", "The store keeps a copy of the app, which a proprietary license doesn't allow by itself. Say in <Permission> that it may be given away, such as: Redistribution of the unmodified program is permitted.");
    else
        wrong("Permission", textMistake("Permission", entry.permission, depotTextLengths.Permission, false));

    //The banner's own checks say the rest about its texts
    const texts = bannerTexts(banner, "English", "", []);
    const isAuthorOfBanner = "" !== texts.longMaker.text.trim();
    wrong(texts.longName.field, foreignMistake("LongName, the app's name in the store,", texts.longName.text));
    wrong(texts.longMaker.field, foreignMistake("LongMaker, the author in the store,", texts.longMaker.text));

    if (!entry.author)
        wrong("Authors", "The package needs an author: the first of the project's <Authors>, or the banner's LongMaker.");
    else if (!isAuthorOfBanner)
        wrong("Authors", textMistake("The author's name", entry.author, undefined, true));

    if (!/^[A-Za-z0-9.+\-()\s]+$/.test(entry.license))
        wrong("License", "The store doesn't take the license " + entry.license + ". It wants an SPDX name, such as MIT.");

    for (const [field, what, names, size] of [["Screenshots", "The screenshot ", depot.screenshots, screenshotSize], ["Hero", "The hero picture ", depot.hero ? [depot.hero] : [], heroSize]] as const)
    {
        for (const name of names.filter(candidate => !depotPathMistake(candidate)))
            wrong(field, await pictureMistake(projectFolder, name, what + name, size));
    }

    return [...notes, ...await ofBanner()];
}

async function pictureMistake(projectFolder: string, name: string, what: string, wanted: { readonly width: number; readonly height: number }): Promise<string>
{
    const bytes = await readFile(path.join(projectFolder, name)).catch(() => undefined);

    if (!bytes)
        return what + " can't be read. Its path starts at the project folder.";

    const size = pngSize(bytes);

    if (!size)
        return what + " isn't a PNG.";

    return wanted.width !== size.width || wanted.height !== size.height ? what + " is " + size.width + " x " + size.height + " pixels. It has to be " + wanted.width + " x " + wanted.height + "." : "";
}
