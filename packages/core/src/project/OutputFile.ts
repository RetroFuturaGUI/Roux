//<Output> in a platform's block of Project.bechaml, and what belongs to its choices (.bechaml/Plan.md 3.4 to 3.6)
import type { AssetPlace, BannerSettings, DepotSettings, DiscSettings, PlatformOutput } from "@retrofuturagui/roux-protocol";
import { formatList, formatString } from "../bechaml/Edit.js";
import { findChild, type BechamlEditor, type ElementPath } from "../bechaml/Editor.js";
import type { Element } from "../bechaml/Syntax.js";
import { assetPlaces, discPlatforms, outputNames } from "./Catalog.js";
import { readDepot } from "./DepotFile.js";
import { readBanner, readDisc } from "./DiscFile.js";
import type { ValueReader } from "./Values.js";

//The elements' values, each left out where the block doesn't have it
export function readOutput(block: Element, reader: ValueReader): { output?: PlatformOutput; assetPlace?: AssetPlace; extraAssets?: string[]; banner?: BannerSettings; disc?: DiscSettings; depot?: DepotSettings }
{
    const outputElement = findChild(block, { name: "Output" });
    const placeElement = findChild(block, { name: "AssetPlace" });
    const extraElement = findChild(block, { name: "ExtraAssets" });
    const bannerElement = findChild(block, { name: "Banner" });
    const discElement = findChild(block, { name: "Disc" });
    const depotElement = findChild(block, { name: "DolphinDepot" });

    if (!discPlatforms.includes(block.name))
    {
        for (const element of [outputElement, placeElement, extraElement, bannerElement, discElement, depotElement])
        {
            if (element)
                reader.problem(element.nameToken ?? element, "<" + element.name + "> is for " + discPlatforms.join(", ") + " only, not for " + block.name + ".");
        }

        return {};
    }

    const outputText = reader.string(outputElement, "\"DiscImage\"");
    const output = outputNames.find(name => name === outputText);

    if (outputElement && outputText && !output)
        reader.problem(outputElement.value ?? outputElement, "There's no output " + outputText + ". They are " + outputNames.join(", ") + ".");

    const placeText = reader.string(placeElement, "\"BesideApp\"");
    const assetPlace = assetPlaces.find(name => name === placeText);

    if (placeElement && placeText && !assetPlace)
        reader.problem(placeElement.value ?? placeElement, "There's no asset place " + placeText + ". They are " + assetPlaces.join(" and ") + ".");

    return {
        ...(output ? { output: output } : {}),
        ...(assetPlace ? { assetPlace: assetPlace } : {}),
        ...(extraElement ? { extraAssets: reader.strings(extraElement, "{ \"Assets/Levels\" }") } : {}),
        ...(bannerElement ? { banner: readBanner(bannerElement, reader) } : {}),
        ...(discElement ? { disc: readDisc(discElement, reader) } : {}),
        ...(depotElement ? { depot: readDepot(depotElement, reader) } : {})
    };
}

//"Homebrew" is what a block without an <Output> means, so it's only written over another one
export function writeOutput(editor: BechamlEditor, block: ElementPath, output: PlatformOutput): void
{
    const path = [...block, { name: "Output", after: ["Language", "Compiler", "CompilerFlags"] }];

    if ("Homebrew" !== output || editor.find(path))
        editor.setValue(path, formatString(output));
}

//Without an element the output decides which is what "" stands for
export function writeAssetPlace(editor: BechamlEditor, block: ElementPath, place: AssetPlace | ""): void
{
    const path = [...block, { name: "AssetPlace", after: ["Language", "Compiler", "CompilerFlags", "Output"] }];

    if (place)
        editor.setValue(path, formatString(place));
    else
        editor.remove(path);
}

export function writeExtraAssets(editor: BechamlEditor, block: ElementPath, names: readonly string[]): void
{
    const path = [...block, { name: "ExtraAssets", after: ["Language", "Compiler", "CompilerFlags", "Output", "AssetPlace"] }];

    if (0 < names.length)
        editor.setValue(path, formatList(names.map(formatString)));
    else
        editor.remove(path);
}
