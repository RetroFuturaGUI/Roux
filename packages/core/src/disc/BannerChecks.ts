//What a project says about its banner, checked (.bechaml/Plan.md 3.4): the picture and the texts a console's menu shows.
//Whatever can't be right is refused by the Project tab as an edit, the rest becomes a note, as with a disc (DiscChecks.ts)
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { BannerSettings, BannerText, OutputNote } from "@retrofuturagui/roux-protocol";
import { duplicate, relativePathMistake } from "../project/Values.js";
import { discEncodingName, encodeDiscText } from "./DiscText.js";
import type { ConsoleRegion } from "./GameIds.js";
import { pngSize, readPng, type Picture } from "./PngImage.js";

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

export interface Mistake
{
    readonly field: string;
    readonly text: string;
}

//Why the picture's path can't be one, whether or not there's a file
export function bannerPathMistake(name: string): string
{
    return relativePathMistake(name) || (name.split("/").includes("..") ? "The picture lies inside the project folder." : "");
}

//What can't be right, whatever else is still to be filled in. An empty text isn't set yet
function mistakesOf(banner: BannerSettings): Mistake[]
{
    const mistakes: Mistake[] = [];
    const wrong = (field: string, text: string) => mistakes.push({ field: field, text: text });

    if (banner.image && bannerPathMistake(banner.image))
        wrong("Image", bannerPathMistake(banner.image));

    const twice = duplicate(banner.texts.map(text => text.language));

    if (undefined !== twice)
        wrong("Text/" + twice, "The banner has two texts in " + twice + ".");

    for (const text of banner.texts.filter(candidate => !allBannerLanguages.includes(candidate.language)))
        wrong("Text/" + text.language, (text.language ? "The banner has no " + text.language : "A banner text names its Language") + ". The languages are " + allBannerLanguages.join(", ") + ".");

    return mistakes;
}

//Empty when the Project tab may write the settings, else why it can't
export function bannerMistake(banner: BannerSettings): string
{
    return mistakesOf(banner)[0]?.text ?? "";
}

export interface BannerSource
{
    readonly text: string;
    readonly field: string; //where it's written. "Banner" for one taken from the project's name or authors
}

//Every text of the banner in one language. One left out is taken from the English texts, then from the project
export function bannerTexts(banner: BannerSettings | undefined, language: string, projectName: string, authors: readonly string[]): Record<BannerField, BannerSource>
{
    const find = (key: BannerField, name: string): BannerSource =>
    {
        for (const candidate of [language, "English"])
        {
            const text = banner?.texts.find(entry => candidate === entry.language)?.[key];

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
        return what + " can't hold " + encoded.missing + ": a banner for " + consoleRegion + "'s consoles stores its texts as " + discEncodingName(consoleRegion) + ".";

    return size <= encoded.bytes.length ? what + " takes " + encoded.bytes.length + " bytes, but only " + (size - 1) + " fit." : "";
}

//Everything to say about a banner for one region's consoles. undefined when the project has no <Banner>, whose texts then all come from the project
export async function bannerNotes(banner: BannerSettings | undefined, consoleRegion: ConsoleRegion, projectFolder: string, projectName: string, authors: readonly string[]): Promise<OutputNote[]>
{
    const notes: OutputNote[] = (banner ? mistakesOf(banner) : []).map(mistake => ({ severity: "error", ...mistake }));
    const add = (severity: OutputNote["severity"], field: string, text: string) => notes.push({ severity: severity, field: field, text: text });
    const reported = new Set<string>();

    for (const language of bannerLanguages[consoleRegion])
    {
        const texts = bannerTexts(banner, language, projectName, authors);

        for (const field of bannerFields)
        {
            const mistake = textMistake(field.name, field.size, texts[field.key], consoleRegion);

            //A text several languages share is reported once
            if (mistake && !reported.has(texts[field.key].field + mistake))
                add("error", texts[field.key].field, mistake);

            reported.add(texts[field.key].field + mistake);
        }
    }

    if (!banner?.image)
        add("warning", "Image", "There's no banner picture, so a black one is shown.");
    else if (!notes.some(note => "Image" === note.field))
    {
        const mistake = (await readBannerPicture(projectFolder, banner.image)).mistake;

        if (mistake)
            add("error", "Image", mistake);
    }

    return notes;
}

//The picture's file and its pixels when the banner can take it, else why it can't
export async function readBannerPicture(projectFolder: string, name: string): Promise<{ bytes?: Buffer; picture?: Picture; mistake: string }>
{
    const bytes = await readFile(path.join(projectFolder, name)).catch(() => undefined);

    if (!bytes)
        return { mistake: "The banner picture " + name + " can't be read. Its path starts at the project folder." };

    const size = pngSize(bytes);

    if (!size)
        return { mistake: "The banner picture " + name + " isn't a PNG." };

    if (bannerWidth !== size.width || bannerHeight !== size.height)
        return { mistake: "The banner picture " + name + " is " + size.width + " x " + size.height + " pixels. It has to be " + bannerWidth + " x " + bannerHeight + "." };

    const picture = readPng(bytes);
    return picture ? { bytes: bytes, picture: picture, mistake: "" } : { mistake: "The banner picture " + name + " is damaged. Save it again." };
}
