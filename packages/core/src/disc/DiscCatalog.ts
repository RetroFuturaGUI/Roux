//What the Project tab offers for a disc (.bechaml/Plan.md 3.4). Codes come without the names of games or publishers
import type { DiscCatalog } from "@retrofuturagui/roux-protocol";
import { discPlatforms } from "../project/Catalog.js";
import { bannerFields, bannerLanguages } from "./BannerChecks.js";
import { consoleRegions, customRegions, discSystems, officialRegions, type DiscRegion } from "./GameIds.js";
import { publisherCodes, takenGameCodes } from "./GameIdTables.js";

export function discCatalog(): DiscCatalog
{
    const regions = (list: readonly DiscRegion[], isOfficial: boolean) =>
        list.map(region => ({ letter: region.letter, name: region.name, consoles: [...region.consoles], isOfficial: isOfficial }));

    return {
        platforms: [...discPlatforms],
        systems: discSystems.map(system => ({ letter: system.letter, name: system.name })),
        regions: [...regions(officialRegions, true), ...regions(customRegions, false)],
        consoleRegions: [...consoleRegions],
        publishers: [...publisherCodes],
        takenGames: Object.fromEntries(Object.entries(takenGameCodes).map(([system, codes]) => [system, [...codes]])),
        languages: Object.fromEntries(consoleRegions.map(name => [name, [...bannerLanguages[name]]])),
        textBytes: Object.fromEntries(bannerFields.map(field => [field.name, field.size - 1]))
    };
}
