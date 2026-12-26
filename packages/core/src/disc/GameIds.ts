//What a GameCube disc's ID is made of (.bechaml/Plan.md 3.4): system, game, region and publisher, GMapmy. Case matters
//everywhere. The publishers and the taken game codes are in GameIdTables.ts
import { takenGameCodes } from "./GameIdTables.js";

export type ConsoleRegion = "Japan" | "America" | "Europe";
export const consoleRegions: readonly ConsoleRegion[] = ["Japan", "America", "Europe"]; //in the order of their values at 0x458

export interface DiscSystem
{
    readonly letter: string;
    readonly name: string;
}

export interface DiscRegion
{
    readonly letter: string;
    readonly name: string;
    readonly consoles: readonly ConsoleRegion[]; //those it may be made for, the first when the project names none
    readonly serial?: string; //the last part of the serial printed on a disc: DL-DOL-GFZP-EUR
}

export const discSystems: readonly DiscSystem[] =
[
    { letter: "G", name: "GameCube" },
    { letter: "D", name: "Demo disc or rerelease" },
    { letter: "P", name: "Promotional disc" },
    { letter: "U", name: "Utility disc" }
];

//A GameCube starts only discs of its own region, so every letter is bound to the console sold there
export const officialRegions: readonly DiscRegion[] =
[
    { letter: "E", name: "USA", consoles: ["America"], serial: "USA" },
    { letter: "P", name: "Europe", consoles: ["Europe"], serial: "EUR" },
    { letter: "J", name: "Japan", consoles: ["Japan"], serial: "JPN" },
    { letter: "K", name: "Korea", consoles: ["Japan"], serial: "KOR" },
    { letter: "W", name: "Taiwan, Hong Kong, Macau", consoles: ["Japan"], serial: "TWN" },
    { letter: "D", name: "Germany", consoles: ["Europe"], serial: "NOE" },
    { letter: "F", name: "France", consoles: ["Europe"], serial: "FRA" },
    { letter: "H", name: "Netherlands", consoles: ["Europe"], serial: "HOL" },
    { letter: "I", name: "Italy", consoles: ["Europe"], serial: "ITA" },
    { letter: "R", name: "Russia", consoles: ["Europe"], serial: "RUS" },
    { letter: "S", name: "Spain", consoles: ["Europe"], serial: "ESP" },
    { letter: "U", name: "Australia", consoles: ["Europe"], serial: "AUS" },
    { letter: "V", name: "Scandinavia", consoles: ["Europe"] },
    { letter: "X", name: "Other languages, special releases", consoles: ["Europe", "America"] },
    { letter: "Y", name: "Other languages, special releases", consoles: ["Europe", "America"] },
    { letter: "Z", name: "Other languages, special releases", consoles: ["Europe", "America"] },
    { letter: "L", name: "Japanese imports to Europe", consoles: ["Europe"] },
    { letter: "M", name: "American imports to Europe", consoles: ["Europe"] },
    { letter: "N", name: "Japanese imports to America", consoles: ["America"] },
    { letter: "B", name: "European imports to America", consoles: ["America"] },
    { letter: "Q", name: "Japanese imports to Korea", consoles: ["Japan"] },
    { letter: "T", name: "American imports to Korea", consoles: ["Japan"] }
];

//Ours, for nations that never had a letter: the lowercase letters, the digits and the four capitals no GameCube disc uses.
//The serials are ISO 3166's, but the United Kingdom's is the printed one. Where it isn't known which console was sold,
//America comes first
export const customRegions: readonly DiscRegion[] =
[
    { letter: "a", name: "Argentina", consoles: ["America"], serial: "ARG" },
    { letter: "b", name: "Brazil", consoles: ["America"], serial: "BRA" },
    { letter: "c", name: "China", consoles: ["Japan"], serial: "CHN" },
    { letter: "d", name: "Denmark", consoles: ["Europe"], serial: "DNK" },
    { letter: "e", name: "Egypt", consoles: ["America", "Europe"], serial: "EGY" },
    { letter: "f", name: "Finland", consoles: ["Europe"], serial: "FIN" },
    { letter: "g", name: "Greece", consoles: ["Europe"], serial: "GRC" },
    { letter: "h", name: "Hungary", consoles: ["Europe"], serial: "HUN" },
    { letter: "i", name: "India", consoles: ["America", "Europe"], serial: "IND" },
    { letter: "j", name: "Indonesia", consoles: ["America", "Japan"], serial: "IDN" },
    { letter: "k", name: "Slovakia", consoles: ["Europe"], serial: "SVK" },
    { letter: "l", name: "Lithuania", consoles: ["Europe"], serial: "LTU" },
    { letter: "m", name: "Mexico", consoles: ["America"], serial: "MEX" },
    { letter: "n", name: "Norway", consoles: ["Europe"], serial: "NOR" },
    { letter: "o", name: "Portugal", consoles: ["Europe"], serial: "PRT" },
    { letter: "p", name: "Poland", consoles: ["Europe"], serial: "POL" },
    { letter: "q", name: "Qatar", consoles: ["America", "Europe"], serial: "QAT" },
    { letter: "r", name: "Romania", consoles: ["Europe"], serial: "ROU" },
    { letter: "s", name: "Saudi Arabia", consoles: ["America"], serial: "SAU" },
    { letter: "t", name: "Thailand", consoles: ["America", "Japan"], serial: "THA" },
    { letter: "u", name: "Ukraine", consoles: ["Europe"], serial: "UKR" },
    { letter: "v", name: "Vietnam", consoles: ["America", "Japan"], serial: "VNM" },
    { letter: "w", name: "Sweden", consoles: ["Europe"], serial: "SWE" },
    { letter: "x", name: "South Africa", consoles: ["Europe"], serial: "ZAF" },
    { letter: "y", name: "Turkey", consoles: ["Europe"], serial: "TUR" },
    { letter: "z", name: "Czechia", consoles: ["Europe"], serial: "CZE" },
    { letter: "0", name: "Israel", consoles: ["America", "Europe"], serial: "ISR" },
    { letter: "1", name: "Malaysia", consoles: ["America", "Japan"], serial: "MYS" },
    { letter: "2", name: "Singapore", consoles: ["America", "Japan"], serial: "SGP" },
    { letter: "3", name: "Philippines", consoles: ["America", "Japan"], serial: "PHL" },
    { letter: "4", name: "Estonia", consoles: ["Europe"], serial: "EST" },
    { letter: "5", name: "Latvia", consoles: ["Europe"], serial: "LVA" },
    { letter: "6", name: "Bulgaria", consoles: ["Europe"], serial: "BGR" },
    { letter: "7", name: "Croatia", consoles: ["Europe"], serial: "HRV" },
    { letter: "8", name: "Serbia", consoles: ["Europe"], serial: "SRB" },
    { letter: "9", name: "Slovenia", consoles: ["Europe"], serial: "SVN" },
    { letter: "A", name: "Austria", consoles: ["Europe"], serial: "AUT" }, //the Wii's own channels use A, for every region
    { letter: "C", name: "Canada", consoles: ["America"], serial: "CAN" },
    { letter: "G", name: "United Kingdom", consoles: ["Europe"], serial: "UKV" },
    { letter: "O", name: "Colombia", consoles: ["America"], serial: "COL" }
];

//The consoles a disc with this region letter may be made for, the first when the project names none. Every letter and
//digit is in one of the lists, so only another character has none
export function consolesOf(letter: string): readonly ConsoleRegion[]
{
    return [...officialRegions, ...customRegions].find(region => letter === region.letter)?.consoles ?? [];
}

export interface GameCodeUse
{
    readonly isTaken: boolean; //a game has this system letter and code
    readonly otherSystems: readonly string[]; //the system letters under which only other games have the code
    readonly differentCase: readonly string[]; //taken ones with the system letter that differ by case alone: GFZ for GFz
}

//Which known games share the code
export function useOfGameCode(system: string, code: string): GameCodeUse
{
    const wanted = (system + code).toLowerCase();
    const known = Object.entries(takenGameCodes).flatMap(([letter, codes]) => [...codes].map(taken => letter + taken));

    return {
        isTaken: known.includes(system + code),
        otherSystems: Object.keys(takenGameCodes).filter(letter => system !== letter && takenGameCodes[letter]?.has(code)),
        differentCase: known.filter(taken => system + code !== taken && wanted === taken.toLowerCase())
    };
}
