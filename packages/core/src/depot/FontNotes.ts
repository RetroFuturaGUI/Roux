//Whether the fonts in a package may be given away (.bechaml/Plan.md 3.5). A bitmap font holds its source font's letters as
//pictures, and the store hands them to everyone
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { BitmapFontSource, FontLicense, OutputNote, ProjectValues } from "@retrofuturagui/roux-protocol";
import { parseBechaml } from "../bechaml/Parser.js";
import { platformBitmapFonts } from "../fonts/PlatformFonts.js";
import { readBitmapFont } from "../project/BitmapFontFile.js";

//What a font says about its license. Throws when the font isn't on this computer
export type FindLicense = (font: BitmapFontSource) => Promise<FontLicense>;

//A warning for each bitmap font in the platform's app whose fonts aren't known to allow it
export async function fontNotes(projectFolder: string, values: ProjectValues, platform: string, findLicense: FindLicense): Promise<OutputNote[]>
{
    const notes: OutputNote[] = [];
    const warn = (text: string) => notes.push({ severity: "warning", field: "Fonts", text: text });
    const verdicts = new Map<string, Promise<"free" | "unknown" | "missing">>();

    const verdict = (font: BitmapFontSource) =>
    {
        const key = JSON.stringify([font.file, font.family, font.style, font.face]);
        const known = verdicts.get(key) ?? findLicense(font).then(license => license.isBundlable ? "free" as const : "unknown" as const, () => "missing" as const);
        verdicts.set(key, known);
        return known;
    };

    for (const font of (await platformBitmapFonts(projectFolder, values)).get(platform) ?? [])
    {
        const text = await readFile(path.join(projectFolder, ...font.folder.split("/"), font.name + ".bechaml"), "utf8").catch(() => undefined);

        if (undefined === text)
        {
            warn("The bitmap font " + font.name + " was baked elsewhere, so Roux can't tell which fonts it holds. Make sure their licenses allow giving them away inside an app.");
            continue;
        }

        const { recipe } = readBitmapFont(parseBechaml(text), font.name + ".bechaml");
        const names = { free: new Set<string>(), unknown: new Set<string>(), missing: new Set<string>() };

        for (const source of [...recipe.blocks, ...recipe.fallbacks])
            names[await verdict(source)].add(source.family ?? path.posix.basename(source.file ?? "a font that isn't chosen yet"));

        if (0 < names.unknown.size)
            warn("The bitmap font " + font.name + " is baked from " + [...names.unknown].join(" and ") + ". Roux doesn't know a license there that allows giving the letters away inside an app. The SIL Open Font License does.");

        if (0 < names.missing.size)
            warn("The bitmap font " + font.name + " is baked from " + [...names.missing].join(" and ") + ", not found on this computer, so Roux can't look at the license.");
    }

    return notes;
}
