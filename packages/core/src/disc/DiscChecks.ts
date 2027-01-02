//What a project says about its disc, checked (.bechaml/Plan.md 3.4). Whatever can't be right is refused by the Project
//tab as an edit. What is still missing, or doesn't fit the disc, becomes a note, so the tab can show it and be used to fix it
import type { BannerSettings, OutputNote, DiscSettings } from "@retrofuturagui/roux-protocol";
import { extraAssetsMistake } from "../project/AssetPlace.js";
import { bannerNotes, type Mistake } from "./BannerChecks.js";
import { discEdges } from "./DiscLayout.js";
import { consoleRegions, consolesOf, customRegions, discSystems, officialRegions, useOfGameCode, type ConsoleRegion } from "./GameIds.js";

//The console the disc is made for: the one the project names, else its region letter's
export function consoleOf(disc: DiscSettings): ConsoleRegion
{
    return consoleRegions.find(name => name === disc.consoleRegion) ?? consolesOf(disc.region)[0] ?? "America";
}

//What can't be right, whatever else is still to be filled in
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

    if (disc.edge && !discEdges.some(edge => edge === disc.edge))
        wrong("Edge", "A disc has no edge " + disc.edge + ". They are " + discEdges.join(" and ") + ".");

    const listMistake = extraAssetsMistake(disc.layout);

    if (listMistake)
        wrong("Layout", listMistake);

    return mistakes;
}

//Empty when the Project tab may write the settings, else why it can't
export function discMistake(disc: DiscSettings): string
{
    return mistakesOf(disc)[0]?.text ?? "";
}

//Everything to say about a disc image's settings, its banner's last. Each is undefined when the project doesn't have it yet
export async function discNotes(disc: DiscSettings | undefined, banner: BannerSettings | undefined, projectFolder: string, projectName: string, authors: readonly string[]): Promise<OutputNote[]>
{
    const ofBanner = (consoleRegion: ConsoleRegion) => bannerNotes(banner, consoleRegion, projectFolder, projectName, authors);

    if (!disc)
        return [{ severity: "error", field: "Disc", text: "A disc image needs a game code, a region and a publisher code in <Disc>." }, ...(banner ? await ofBanner("America") : [])];

    const notes: OutputNote[] = mistakesOf(disc).map(mistake => ({ severity: "error", ...mistake }));
    const add = (severity: OutputNote["severity"], field: string, text: string) => notes.push({ severity: severity, field: field, text: text });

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

    return [...notes, ...await ofBanner(consoleOf(disc))];
}
