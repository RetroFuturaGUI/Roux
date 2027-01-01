//<DolphinDepot> in a platform's block of Project.bechaml (.bechaml/Plan.md 3.5)
import type { DepotSettings } from "@retrofuturagui/roux-protocol";
import { formatList, formatString } from "../bechaml/Edit.js";
import { findChild, type BechamlEditor, type ElementPath } from "../bechaml/Editor.js";
import type { Document, Element } from "../bechaml/Syntax.js";
import { discFieldOffset } from "./DiscFile.js";
import type { ValueReader } from "./Values.js";

type TextKey = "slug" | "category" | "summary" | "description" | "permission" | "hero" | "host" | "repository";
type ListKey = "consoles" | "peripherals" | "screenshots";

const attributes = { slug: { name: "Slug", example: "\"my-app\"" }, category: { name: "Category", example: "\"demos\"" }, summary: { name: "Summary", example: "\"One line about the app\"" } } as const;
const releaseAttributes = { host: { name: "Host", example: "\"GitHub\"" }, repository: { name: "Repository", example: "\"owner/my-app\"" } } as const;

//The elements in the order they're written
const texts = { description: { name: "Description", example: "\"What the app does\"" }, permission: { name: "Permission", example: "\"Redistribution of the unmodified program is permitted.\"" }, hero: { name: "Hero", example: "\"Store/Hero.png\"" } } as const;
const lists = { consoles: { name: "Consoles", example: "{ \"gamecube\" }" }, peripherals: { name: "Peripherals", example: "{ \"controller\" }" }, screenshots: { name: "Screenshots", example: "{ \"Store/Menu.png\" }" } } as const;
const elementOrder = ["Description", "Release", "Permission", "Consoles", "Peripherals", "Screenshots", "Hero"];

const attributeKeys = Object.keys(attributes) as (keyof typeof attributes)[];
const releaseKeys = Object.keys(releaseAttributes) as (keyof typeof releaseAttributes)[];
const textKeys = Object.keys(texts) as (keyof typeof texts)[];
const listKeys = Object.keys(lists) as ListKey[];

export function readDepot(element: Element, reader: ValueReader): DepotSettings
{
    reader.knownParts(element, attributeKeys.map(key => attributes[key].name), elementOrder);
    const release = findChild(element, { name: "Release" });

    if (release)
        reader.knownParts(release, releaseKeys.map(key => releaseAttributes[key].name), []);

    const child = (name: string) => findChild(element, { name: name });
    const attribute = (key: keyof typeof attributes) => reader.stringAttribute(element, attributes[key].name, attributes[key].example);
    const ofRelease = (key: keyof typeof releaseAttributes) => release ? reader.stringAttribute(release, releaseAttributes[key].name, releaseAttributes[key].example) : "";
    const text = (key: keyof typeof texts) => reader.string(child(texts[key].name), texts[key].example);
    const list = (key: ListKey) => reader.strings(child(lists[key].name), lists[key].example);

    return {
        slug: attribute("slug"),
        category: attribute("category"),
        summary: attribute("summary"),
        description: text("description"),
        host: ofRelease("host"),
        repository: ofRelease("repository"),
        permission: text("permission"),
        consoles: list("consoles"),
        peripherals: list("peripherals"),
        screenshots: list("screenshots"),
        hero: text("hero")
    };
}

//Checks an edit's shape, as it may come from outside the core
export function isDepotSettings(value: unknown): value is DepotSettings
{
    if ("object" !== typeof value || null === value)
        return false;

    const depot = value as Record<string, unknown>;
    const isText = (key: TextKey) => "string" === typeof depot[key];
    const isList = (key: ListKey) => Array.isArray(depot[key]) && depot[key].every(item => "string" === typeof item);
    return [...attributeKeys, ...releaseKeys, ...textKeys].every(isText) && listKeys.every(isList);
}

//Writes what differs from the file and takes out what's empty, so the rest keeps its layout and comments
export function writeDepot(editor: BechamlEditor, block: ElementPath, depot: DepotSettings): void
{
    const path: ElementPath = [...block, { name: "DolphinDepot", after: ["Language", "Compiler", "CompilerFlags", "Output", "AssetPlace", "ExtraAssets", "Banner", "Disc"] }];
    const child = (name: string): ElementPath => [...path, { name: name, after: elementOrder.slice(0, elementOrder.indexOf(name) + 1), isElseFirst: true }];
    editor.ensure(path);

    for (const key of attributeKeys)
        writeAttribute(editor, path, attributes[key].name, depot[key]);

    if (depot.host || depot.repository)
    {
        for (const key of releaseKeys)
            writeAttribute(editor, child("Release"), releaseAttributes[key].name, depot[key]);
    }
    else
    {
        editor.remove(child("Release"));
    }

    for (const key of textKeys)
    {
        const element = editor.find(child(texts[key].name));

        if (!depot[key])
            editor.remove(child(texts[key].name));
        else if ("String" !== element?.value?.kind || depot[key] !== element.value.value)
            editor.setValue(child(texts[key].name), formatString(depot[key]));
    }

    for (const key of listKeys)
    {
        const value = editor.find(child(lists[key].name))?.value;
        const written = "List" === value?.kind ? value.items.map(item => "String" === item.kind ? item.value : undefined) : undefined;

        if (0 === depot[key].length)
            editor.remove(child(lists[key].name));
        else if (written?.length !== depot[key].length || depot[key].some((item, index) => item !== written[index]))
            editor.setValue(child(lists[key].name), formatList(depot[key].map(formatString)));
    }
}

function writeAttribute(editor: BechamlEditor, path: ElementPath, name: string, text: string): void
{
    if (text)
        editor.setAttribute(path, name, formatString(text));
    else
        editor.removeAttribute(path, name);
}

//Where an OutputNote's field is written: its attribute or element, else the nearest one around it
export function depotFieldOffset(document: Document, platform: string, field: string): number
{
    const root = document.root;

    if (["Banner", "Image", "Text"].includes(field.split("/")[0] ?? ""))
        return discFieldOffset(document, platform, field);

    if ("Authors" === field || "License" === field)
        return ((root && findChild(root, { name: field })) ?? root)?.start ?? 0;

    const block = root && findChild(root, { name: platform });
    const depot = block && findChild(block, { name: "DolphinDepot" });
    const release = depot && findChild(depot, { name: "Release" });
    const owner = "Host" === field || "Repository" === field ? release ?? depot : depot;
    const part = owner && (owner.attributes.find(attribute => field === attribute.name) ?? findChild(owner, { name: field }));
    return (part ?? owner ?? (block && findChild(block, { name: "Output" })) ?? block ?? root)?.start ?? 0;
}
