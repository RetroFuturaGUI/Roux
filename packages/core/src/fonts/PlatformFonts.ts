//Which of the project's bitmap fonts go into a platform's app (.bechaml plan 4.1)
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ProjectValues } from "@retrofuturagui/roux-protocol";
import { parseBechaml } from "../bechaml/Parser.js";
import { readAppSettings } from "../project/AppSettingsFile.js";
import { bitmapEncodings, bitmapFontPlatforms } from "../project/Catalog.js";
import { bitmapFontPlaces, runtimeGlyphTable } from "./BitmapFonts.js";
import { readGlyphTable } from "./BitmapFontTable.js";

export interface BakedFont
{
    readonly name: string;
    readonly folder: string; //in the project
    readonly table: string; //its glyph table's path at run time
}

//Per bitmap platform of the project, the baked fonts its text can name. Those in the encoding App Settings give it. One
//in another encoding would show wrong characters there
export async function platformBitmapFonts(folder: string, values: ProjectValues): Promise<Map<string, readonly BakedFont[]>>
{
    const platforms = values.platforms.filter(platform => bitmapFontPlatforms.includes(platform));

    if (0 === platforms.length)
        return new Map();

    const read = (file: string) => readFile(path.join(folder, ...file.split("/")), "utf8").catch(() => "");
    const settingsText = values.appSettings ? await read(values.appSettings) : "";
    const scopes = settingsText ? readAppSettings(parseBechaml(settingsText), values.appSettings).values.scopes : {};
    const fonts: (BakedFont & { encoding: string })[] = [];

    for (const place of await bitmapFontPlaces(folder, values.assets))
    {
        const text = await read(place.folder + "/" + place.name + ".txt");
        const table = text ? readGlyphTable(text) : undefined;

        //A font not baked yet, or damaged: the Extras tab says so
        if (table && !("problem" in table))
            fonts.push({ name: place.name, folder: place.folder, table: runtimeGlyphTable(place), encoding: table.encoding });
    }

    return new Map(platforms.map(platform =>
    {
        const encoding = scopes[platform]?.["encoding"] ?? bitmapEncodings[0];
        return [platform, fonts.filter(font => encoding === font.encoding)] as const;
    }));
}
