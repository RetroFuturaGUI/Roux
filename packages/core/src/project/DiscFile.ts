//<Output> and <Disc> in a platform's block of Project.bechaml (.bechaml/Plan.md 3.4)
import type { BannerText, DiscOutput, DiscSettings } from "@retrofuturagui/roux-protocol";
import { formatInteger, formatString } from "../bechaml/Edit.js";
import { findChild, stringAttribute, type BechamlEditor, type ElementPath } from "../bechaml/Editor.js";
import type { Document, Element } from "../bechaml/Syntax.js";
import { bannerFields } from "../disc/DiscChecks.js";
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

//The two elements' values, each left out where the block doesn't have it
export function readDisc(block: Element, reader: ValueReader): { output?: DiscOutput; disc?: DiscSettings }
{
    const outputElement = findChild(block, { name: "Output" });
    const discElement = findChild(block, { name: "Disc" });

    if (!discPlatforms.includes(block.name))
    {
        for (const element of [outputElement, discElement])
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

    return { ...(output ? { output: output } : {}), ...(discElement ? { disc: readDiscElement(discElement, reader) } : {}) };
}

function readDiscElement(element: Element, reader: ValueReader): DiscSettings
{
    reader.knownParts(element, [...Object.values(idAttributes).map(attribute => attribute.name), ...Object.values(numberAttributes)], ["Banner"]);
    const text = (key: IdKey) => reader.stringAttribute(element, idAttributes[key].name, idAttributes[key].example);
    const banner = findChild(element, { name: "Banner" });

    if (banner)
        reader.knownParts(banner, ["Image"], ["Text"]);

    return {
        system: text("system"),
        game: text("game"),
        region: text("region"),
        publisher: text("publisher"),
        consoleRegion: text("consoleRegion"),
        number: reader.integerAttribute(element, numberAttributes.number),
        version: reader.integerAttribute(element, numberAttributes.version),
        bannerImage: banner ? reader.stringAttribute(banner, "Image", "\"Disc/Banner.png\"") : "",
        texts: (banner?.elements ?? []).filter(child => "Text" === child.name).map(child => readText(child, reader))
    };
}

function readText(element: Element, reader: ValueReader): BannerText
{
    reader.knownParts(element, ["Language", ...nameFields.map(field => field.name)], []);
    const names = Object.fromEntries(nameFields.map(field => [field.key, reader.stringAttribute(element, field.name, "\"MyApp\"")]));
    return { ...names, language: reader.stringAttribute(element, "Language", "\"English\""), description: reader.string(element, "\"First line\\nSecond line\"") } as BannerText;
}

//Checks an edit's shape, as it may come from outside the core
export function isDiscSettings(value: unknown): value is DiscSettings
{
    if ("object" !== typeof value || null === value)
        return false;

    const disc = value as Record<string, unknown>;

    return [...idKeys, "bannerImage"].every(key => "string" === typeof disc[key]) && numberKeys.every(key => "number" === typeof disc[key])
        && Array.isArray(disc.texts) && disc.texts.every((text: unknown) => "object" === typeof text && null !== text
            && ["language", ...bannerFields.map(field => field.key)].every(key => "string" === typeof (text as Record<string, unknown>)[key]));
}

//"Homebrew" is what a block without an <Output> means, so it's only written over another one
export function writeOutput(editor: BechamlEditor, block: ElementPath, output: DiscOutput): void
{
    const path = [...block, { name: "Output", after: ["Language", "Compiler", "CompilerFlags"] }];

    if ("Homebrew" !== output || editor.find(path))
        editor.setValue(path, formatString(output));
}

//Writes what differs from the file and takes out what's empty, so the rest keeps its layout and comments
export function writeDisc(editor: BechamlEditor, block: ElementPath, disc: DiscSettings): void
{
    const path: ElementPath = [...block, { name: "Disc", after: ["Language", "Compiler", "CompilerFlags", "Output"] }];
    editor.ensure(path);

    for (const key of idKeys)
        writeText(editor, path, idAttributes[key].name, disc[key]);

    for (const key of numberKeys)
    {
        if (0 !== disc[key] || editor.find(path)?.attributes.some(attribute => numberAttributes[key] === attribute.name))
            editor.setAttribute(path, numberAttributes[key], formatInteger(disc[key]));
    }

    const banner: ElementPath = [...path, { name: "Banner" }];

    if (disc.bannerImage || editor.find(banner))
        writeText(editor, banner, "Image", disc.bannerImage);

    const written = disc.texts.filter(text => bannerFields.some(field => text[field.key]));

    for (const element of editor.find(banner)?.elements ?? [])
    {
        const language = stringAttribute(element, "Language");

        if ("Text" === element.name && undefined !== language && !written.some(text => language === text.language))
            editor.remove([...banner, textStep(language)]);
    }

    for (const text of written)
    {
        const textPath = [...banner, textStep(text.language)];
        editor.ensure(textPath);

        for (const field of nameFields)
            writeText(editor, textPath, field.name, text[field.key]);

        if (text.description !== (stringValue(editor.find(textPath)) ?? ""))
            editor.setValue(textPath, formatString(text.description));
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

//Where a DiscNote's field is written: its attribute, else the nearest element around it
export function discFieldOffset(document: Document, platform: string, field: string): number
{
    const root = document.root;
    const block = root && findChild(root, { name: platform });
    const disc = block && findChild(block, { name: "Disc" });
    const banner = disc && findChild(disc, { name: "Banner" });
    const [part = "", language, name] = field.split("/");
    const isInBanner = ["Banner", "Image", "Text"].includes(part);
    const text = banner && undefined !== language ? banner.elements.find(child => "Text" === child.name && language === (stringAttribute(child, "Language") ?? "")) : undefined;
    const owner = text ?? (isInBanner ? banner : undefined) ?? disc ?? (block && findChild(block, { name: "Output" })) ?? block ?? root;
    const attribute = owner?.attributes.find(candidate => (name ?? part) === candidate.name);
    return attribute?.start ?? ("Description" === name ? text?.value?.start : undefined) ?? owner?.start ?? 0;
}
