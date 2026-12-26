//<Output>, <Banner> and <Disc> in a platform's block of Project.bechaml (.bechaml/Plan.md 3.4)
import type { BannerSettings, BannerText, DiscOutput, DiscSettings } from "@retrofuturagui/roux-protocol";
import { formatInteger, formatString } from "../bechaml/Edit.js";
import { findChild, stringAttribute, type BechamlEditor, type ElementPath } from "../bechaml/Editor.js";
import type { Document, Element } from "../bechaml/Syntax.js";
import { bannerFields } from "../disc/BannerChecks.js";
import { discPlatforms, outputNames } from "./Catalog.js";
import type { ValueReader } from "./Values.js";

type IdKey = "system" | "game" | "region" | "publisher" | "consoleRegion";
type NumberKey = "number" | "version";

const idAttributes: Record<IdKey, { readonly name: string; readonly example: string }> =
{
    system: { name: "System", example: "\"G\"" },
    game: { name: "Game", example: "\"Ma\"" },
    region: { name: "Region", example: "\"p\"" },
    publisher: { name: "Publisher", example: "\"my\"" },
    consoleRegion: { name: "ConsoleRegion", example: "\"Europe\"" }
};

const numberAttributes: Record<NumberKey, string> = { number: "Number", version: "Version" };
const idKeys = Object.keys(idAttributes) as IdKey[];
const numberKeys = Object.keys(numberAttributes) as NumberKey[];
const nameFields = bannerFields.filter(field => "description" !== field.key);

//The elements' values, each left out where the block doesn't have it
export function readOutput(block: Element, reader: ValueReader): { output?: DiscOutput; banner?: BannerSettings; disc?: DiscSettings }
{
    const outputElement = findChild(block, { name: "Output" });
    const bannerElement = findChild(block, { name: "Banner" });
    const discElement = findChild(block, { name: "Disc" });

    if (!discPlatforms.includes(block.name))
    {
        for (const element of [outputElement, bannerElement, discElement])
        {
            if (element)
                reader.problem(element.nameToken ?? element, "<" + element.name + "> is for " + discPlatforms.join(", ") + " only, not for " + block.name + ".");
        }

        return {};
    }

    const outputText = reader.string(outputElement, "\"DiscImage\"");
    const output = outputNames.find(name => name === outputText);

    if (outputElement && outputText && !output)
        reader.problem(outputElement.value ?? outputElement, "There's no output " + outputText + ". It's " + outputNames.join(" or ") + ".");

    return {
        ...(output ? { output: output } : {}),
        ...(bannerElement ? { banner: readBanner(bannerElement, reader) } : {}),
        ...(discElement ? { disc: readDisc(discElement, reader) } : {})
    };
}

function readBanner(element: Element, reader: ValueReader): BannerSettings
{
    reader.knownParts(element, ["Image"], ["Text"]);

    return {
        image: reader.stringAttribute(element, "Image", "\"Disc/Banner.png\""),
        texts: element.elements.filter(child => "Text" === child.name).map(child => readText(child, reader))
    };
}

function readDisc(element: Element, reader: ValueReader): DiscSettings
{
    //Where it was at first, until packages came to need one without a disc
    const misplaced = findChild(element, { name: "Banner" });

    if (misplaced)
        reader.problem(misplaced.nameToken ?? misplaced, "<Banner> belongs beside <Disc>, not inside it. Move it out, into the platform's block.");

    reader.knownParts({ ...element, elements: element.elements.filter(child => "Banner" !== child.name) }, [...Object.values(idAttributes).map(attribute => attribute.name), ...Object.values(numberAttributes)], []);
    const text = (key: IdKey) => reader.stringAttribute(element, idAttributes[key].name, idAttributes[key].example);

    return {
        system: text("system"),
        game: text("game"),
        region: text("region"),
        publisher: text("publisher"),
        consoleRegion: text("consoleRegion"),
        number: reader.integerAttribute(element, numberAttributes.number),
        version: reader.integerAttribute(element, numberAttributes.version)
    };
}

function readText(element: Element, reader: ValueReader): BannerText
{
    reader.knownParts(element, ["Language", ...nameFields.map(field => field.name)], []);
    const names = Object.fromEntries(nameFields.map(field => [field.key, reader.stringAttribute(element, field.name, "\"MyApp\"")]));
    return { ...names, language: reader.stringAttribute(element, "Language", "\"English\""), description: reader.string(element, "\"First line\\nSecond line\"") } as BannerText;
}

//Both check an edit's shape, as it may come from outside the core
export function isBannerSettings(value: unknown): value is BannerSettings
{
    if ("object" !== typeof value || null === value)
        return false;

    const banner = value as Record<string, unknown>;

    return "string" === typeof banner.image && Array.isArray(banner.texts) && banner.texts.every((text: unknown) => "object" === typeof text && null !== text
        && ["language", ...bannerFields.map(field => field.key)].every(key => "string" === typeof (text as Record<string, unknown>)[key]));
}

export function isDiscSettings(value: unknown): value is DiscSettings
{
    if ("object" !== typeof value || null === value)
        return false;

    const disc = value as Record<string, unknown>;
    return idKeys.every(key => "string" === typeof disc[key]) && numberKeys.every(key => "number" === typeof disc[key]);
}

//"Homebrew" is what a block without an <Output> means, so it's only written over another one
export function writeOutput(editor: BechamlEditor, block: ElementPath, output: DiscOutput): void
{
    const path = [...block, { name: "Output", after: ["Language", "Compiler", "CompilerFlags"] }];

    if ("Homebrew" !== output || editor.find(path))
        editor.setValue(path, formatString(output));
}

//Both write what differs from the file and take out what's empty, so the rest keeps its layout and comments
export function writeBanner(editor: BechamlEditor, block: ElementPath, banner: BannerSettings): void
{
    const path: ElementPath = [...block, { name: "Banner", after: ["Language", "Compiler", "CompilerFlags", "Output"] }];
    const written = banner.texts.filter(text => bannerFields.some(field => text[field.key]));

    if (!editor.find(path) && !banner.image && 0 === written.length)
        return;

    editor.ensure(path);
    writeText(editor, path, "Image", banner.image);

    for (const element of editor.find(path)?.elements ?? [])
    {
        const language = stringAttribute(element, "Language");

        if ("Text" === element.name && undefined !== language && !written.some(text => language === text.language))
            editor.remove([...path, textStep(language)]);
    }

    for (const text of written)
    {
        const textPath = [...path, textStep(text.language)];
        editor.ensure(textPath);

        for (const field of nameFields)
            writeText(editor, textPath, field.name, text[field.key]);

        if (text.description !== (stringValue(editor.find(textPath)) ?? ""))
            editor.setValue(textPath, formatString(text.description));
    }
}

export function writeDisc(editor: BechamlEditor, block: ElementPath, disc: DiscSettings): void
{
    const path: ElementPath = [...block, { name: "Disc", after: ["Language", "Compiler", "CompilerFlags", "Output", "Banner"] }];
    editor.ensure(path);

    for (const key of idKeys)
        writeText(editor, path, idAttributes[key].name, disc[key]);

    for (const key of numberKeys)
    {
        if (0 !== disc[key] || editor.find(path)?.attributes.some(attribute => numberAttributes[key] === attribute.name))
            editor.setAttribute(path, numberAttributes[key], formatInteger(disc[key]));
    }
}

function textStep(language: string)
{
    return { name: "Text", key: { attribute: "Language", value: language } };
}

function stringValue(element: Element | undefined): string | undefined
{
    return "String" === element?.value?.kind ? element.value.value : undefined;
}

function writeText(editor: BechamlEditor, path: ElementPath, name: string, text: string): void
{
    if (text)
        editor.setAttribute(path, name, formatString(text));
    else
        editor.removeAttribute(path, name);
}

//Where a DiscNote's field is written: its attribute, else the nearest element around it. An element that isn't there leaves <Output>, which asks for it
export function discFieldOffset(document: Document, platform: string, field: string): number
{
    const root = document.root;
    const block = root && findChild(root, { name: platform });
    const [part = "", language, name] = field.split("/");
    const element = block && findChild(block, { name: ["Banner", "Image", "Text"].includes(part) ? "Banner" : "Disc" });
    const text = element && undefined !== language ? element.elements.find(child => "Text" === child.name && language === (stringAttribute(child, "Language") ?? "")) : undefined;
    const owner = text ?? element ?? (block && findChild(block, { name: "Output" })) ?? block ?? root;
    const attribute = owner?.attributes.find(candidate => (name ?? part) === candidate.name);
    return attribute?.start ?? ("Description" === name ? text?.value?.start : undefined) ?? owner?.start ?? 0;
}
