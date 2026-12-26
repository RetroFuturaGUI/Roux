//What a project says about its disc, checked (.bechaml/Plan.md 3.4). Whatever can't be right is refused by the Project
//tab as an edit. What is still missing, or doesn't fit the disc, becomes a note, so the tab can show it and be used to fix it
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { BannerText, DiscNote, DiscSettings } from "@retrofuturagui/roux-protocol";
import { duplicate, relativePathMistake } from "../project/Values.js";
import { discEncodingName, encodeDiscText } from "./DiscText.js";
import { consoleRegions, consolesOf, customRegions, discSystems, officialRegions, useOfGameCode, type ConsoleRegion } from "./GameIds.js";
import { pngSize } from "./PngImage.js";

export const bannerWidth = 96;
export const bannerHeight = 32;

//The languages a console's menu can choose from, in the order the banner holds them
export const bannerLanguages: Readonly<Record<ConsoleRegion, readonly string[]>> =
{
    Japan: ["Japanese"],
    America: ["English"],
    Europe: ["English", "German", "French", "Spanish", "Italian", "Dutch"]
};

export type BannerField = Exclude<keyof BannerText, "language">;

//Each text's name in Project.bechaml, and how many bytes the banner has for it. The last one stays zero, so a console finds the text's end
export const bannerFields: readonly { readonly key: BannerField; readonly name: string; readonly size: number }[] =
[
    { key: "shortName", name: "ShortName", size: 32 },
    { key: "shortMaker", name: "ShortMaker", size: 32 },
    { key: "longName", name: "LongName", size: 64 },
    { key: "longMaker", name: "LongMaker", size: 64 },
    { key: "description", name: "Description", size: 128 }
];

const allBannerLanguages = [...new Set([...bannerLanguages.Europe, ...bannerLanguages.Japan])];

interface Mistake
{
    readonly field: string;
    readonly text: string;
}

//The console the disc is made for: the one the project names, else its region letter's
export function consoleOf(disc: DiscSettings): ConsoleRegion
{
    return consoleRegions.find(name => name === disc.consoleRegion) ?? consolesOf(disc.region)[0] ?? "America";
}

//What can't be right, whatever else is still to be filled in. An empty text isn't set yet
function mistakesOf(disc: DiscSettings): Mistake[]
{
    const mistakes: Mistake[] = [];
    const wrong = (field: string, text: string) => mistakes.push({ field: field, text: text });

    if (disc.system && !discSystems.some(system => disc.system === system.letter))
        wrong("System", "There's no system " + disc.system + ". They are " + discSystems.map(system => system.letter + " (" + system.name + ")").join(", ") + ".");

    if (disc.game && !/^[A-Za-z0-9]{2}$/.test(disc.game))
        wrong("Game", "A game code is two letters or digits, such as Ma.");

    if (disc.region && !/^[A-Za-z0-9]$/.test(disc.region))
        wrong("Region", "A region is one letter or digit, such as P for Europe or p for Poland.");

    if (disc.publisher && !/^[A-Za-z0-9]{2}$/.test(disc.publisher))
        wrong("Publisher", "A publisher code is two letters or digits, such as my.");

    const region = [...officialRegions, ...customRegions].find(candidate => disc.region === candidate.letter);

    if (disc.consoleRegion && !consoleRegions.some(name => name === disc.consoleRegion))
        wrong("ConsoleRegion", "There's no console region " + disc.consoleRegion + ". They are " + consoleRegions.join(", ") + ".");
    else if (disc.consoleRegion && region && !region.consoles.some(name => name === disc.consoleRegion))
        wrong("ConsoleRegion", "E" === region.letter && "Japan" === disc.consoleRegion
            ? "E is for American consoles. A disc for Korea, whose consoles are Japanese, uses K, whatever language it's in."
            : "The region " + region.letter + " (" + region.name + ") goes with the console of " + region.consoles.join(" or ") + ", so a disc for " + disc.consoleRegion + "'s wouldn't start there.");

    for (const [field, value] of [["Number", disc.number], ["Version", disc.version]] as const)
    {
        if (!Number.isInteger(value) || 0 > value || 255 < value)
            wrong(field, field + " is a whole number from 0 to 255.");
    }

    const pathMistake = disc.bannerImage ? relativePathMistake(disc.bannerImage) || (disc.bannerImage.split("/").includes("..") ? "The picture lies inside the project folder." : "") : "";

    if (pathMistake)
        wrong("Image", pathMistake);

    const twice = duplicate(disc.texts.map(text => text.language));

    if (undefined !== twice)
        wrong("Text/" + twice, "The banner has two texts in " + twice + ".");

    for (const text of disc.texts.filter(candidate => !allBannerLanguages.includes(candidate.language)))
        wrong("Text/" + text.language, (text.language ? "The banner has no " + text.language : "A banner text names its Language") + ". The languages are " + allBannerLanguages.join(", ") + ".");

    return mistakes;
}

//Empty when the Project tab may write the settings, else why it can't
export function discMistake(disc: DiscSettings): string
{
    return mistakesOf(disc)[0]?.text ?? "";
}

export interface BannerSource
{
    readonly text: string;
    readonly field: string; //where it's written. "Banner" for one taken from the project's name or authors
}

//Every text of the banner in one language. One left out is taken from the English texts, then from the project
export function bannerTexts(disc: DiscSettings, language: string, projectName: string, authors: readonly string[]): Record<BannerField, BannerSource>
{
    const find = (key: BannerField, name: string): BannerSource =>
    {
        for (const candidate of [language, "English"])
        {
            const text = disc.texts.find(entry => candidate === entry.language)?.[key];

            if (text)
                return { text: text, field: "Text/" + candidate + "/" + name };
        }

        return { text: "description" === key ? "" : key.endsWith("Name") ? projectName : authors[0] ?? "", field: "Banner" };
    };

    return Object.fromEntries(bannerFields.map(field => [field.key, find(field.key, field.name)])) as Record<BannerField, BannerSource>;
}

function textMistake(name: string, size: number, source: BannerSource, consoleRegion: ConsoleRegion): string
{
    const what = "Banner" === source.field ? "The banner's " + name + ", left out and so taken from the project's " + (name.endsWith("Name") ? "name" : "first author") + "," : name;
    const lineBreaks = source.text.split("\n").length - 1;

    if ("Description" === name && 1 < lineBreaks)
        return "The banner's description has two lines at most, not " + (lineBreaks + 1) + ".";

    if ("Description" !== name && 0 < lineBreaks)
        return what + " is one line.";

    if (/[^\P{Cc}\n]/u.test(source.text))
        return what + " holds a control character, such as a tab.";

    const encoded = encodeDiscText(source.text, consoleRegion);

    if ("missing" in encoded)
        return what + " can't hold " + encoded.missing + ": a disc for " + consoleRegion + "'s consoles stores its texts as " + discEncodingName(consoleRegion) + ".";

    return size <= encoded.bytes.length ? what + " takes " + encoded.bytes.length + " bytes, but only " + (size - 1) + " fit." : "";
}

//Everything to say about a disc image's settings. undefined when the project has no <Disc> yet
export async function discNotes(disc: DiscSettings | undefined, projectFolder: string, projectName: string, authors: readonly string[]): Promise<DiscNote[]>
{
    if (!disc)
        return [{ severity: "error", field: "Disc", text: "A disc image needs a <Disc> with its Game, Region and Publisher." }];

    const notes: DiscNote[] = mistakesOf(disc).map(mistake => ({ severity: "error", ...mistake }));
    const add = (severity: DiscNote["severity"], field: string, text: string) => notes.push({ severity: severity, field: field, text: text });

    for (const [field, value, what] of [["Game", disc.game, "game code, two letters or digits"], ["Region", disc.region, "region, one letter or digit"], ["Publisher", disc.publisher, "publisher code, two letters or digits"]] as const)
    {
        if (!value)
            add("error", field, "The disc needs a " + what + ".");
    }

    if (/^[A-Za-z0-9]{2}$/.test(disc.game))
    {
        const system = disc.system || "G";
        const use = useOfGameCode(system, disc.game);

        if (use.isTaken)
            add("warning", "Game", "The game code " + system + disc.game + " is already in use. You can keep it, but a loader or an emulator may take your disc for the other one.");
        else if (0 < use.differentCase.length)
            add("warning", "Game", "The game code " + system + disc.game + " is free, but " + use.differentCase.join(" and ") + " differs by case alone. Dolphin on Windows gives both the same game settings; a console tells them apart.");
        else if (0 < use.otherSystems.length)
            add("note", "Game", "The game code " + system + disc.game + " is free. " + disc.game + " is in use on discs of the system " + use.otherSystems.join(" and ") + ".");
    }

    const consoleRegion = consoleOf(disc);
    const reported = new Set<string>();

    for (const language of bannerLanguages[consoleRegion])
    {
        const texts = bannerTexts(disc, language, projectName, authors);

        for (const field of bannerFields)
        {
            const mistake = textMistake(field.name, field.size, texts[field.key], consoleRegion);

            //A text several languages share is reported once
            if (mistake && !reported.has(texts[field.key].field + mistake))
                add("error", texts[field.key].field, mistake);

            reported.add(texts[field.key].field + mistake);
        }
    }

    if (!disc.bannerImage)
        add("warning", "Image", "The disc has no banner picture, so the console's menu shows a black one.");
    else if (!notes.some(note => "Image" === note.field))
        await checkPicture(path.join(projectFolder, disc.bannerImage), disc.bannerImage, text => add("error", "Image", text));

    return notes;
}

async function checkPicture(file: string, name: string, wrong: (text: string) => void): Promise<void>
{
    const bytes = await readFile(file).catch(() => undefined);
    const size = bytes && pngSize(bytes);

    if (!bytes)
        wrong("The banner picture " + name + " can't be read. Its path starts at the project folder.");
    else if (!size)
        wrong("The banner picture " + name + " isn't a PNG.");
    else if (bannerWidth !== size.width || bannerHeight !== size.height)
        wrong("The banner picture " + name + " is " + size.width + " x " + size.height + " pixels. It has to be " + bannerWidth + " x " + bannerHeight + ".");
}
