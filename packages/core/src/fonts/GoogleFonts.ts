import type { FontFamily, FontSlant, FontStyle } from "@retrofuturagui/roux-protocol";
/*
  Google Fonts, through the addresses its own site uses, which need no API key. The catalog (metadata/fonts), a family's
  files (download/list) and the CSS API, which serves a TrueType file holding only the letters asked for
*/

const catalogAddress = "https://fonts.google.com/metadata/fonts";
const filesAddress = "https://fonts.google.com/download/list?family=";
const cssAddress = "https://fonts.googleapis.com/css2?family=";
const styleNames: Record<string, string> = { "100": "Thin", "200": "ExtraLight", "300": "Light", "400": "Regular", "500": "Medium", "600": "SemiBold", "700": "Bold", "800": "ExtraBold", "900": "Black" };

//A family's file as Google's download offers it. A font from its address, or a license text sent along whole
export interface GoogleFile
{
    name: string;
    url?: string;
    contents?: string;
}

export class GoogleFonts
{
    private _catalog: Promise<FontFamily[]> | undefined;
    private readonly _files = new Map<string, Promise<GoogleFile[]>>();
    private readonly _downloads = new Map<string, Promise<Buffer>>();

    //Every family, sorted by name. Kept for the session once it arrived
    catalog(): Promise<FontFamily[]>
    {
        this._catalog ??= this.readCatalog();
        this._catalog.catch(() => this._catalog = undefined);
        return this._catalog;
    }

    //The family's font files and license. Its variable fonts when it has them, which hold every weight, else its static ones. The README is left out
    files(family: string): Promise<GoogleFile[]>
    {
        let files = this._files.get(family);

        if (!files)
        {
            files = this.readFiles(family);
            files.catch(() => this._files.delete(family));
            this._files.set(family, files);
        }

        return files;
    }

    //A file's bytes, kept for the session: coverage and an export or install after it need the same file
    download(url: string): Promise<Buffer>
    {
        let bytes = this._downloads.get(url);

        if (!bytes)
        {
            bytes = fetchBytes(url);
            bytes.catch(() => this._downloads.delete(url));
            this._downloads.set(url, bytes);
        }

        return bytes;
    }

    //A TrueType file holding only the letters of the text, in the family's style closest to Regular
    async sample(family: FontFamily, text: string): Promise<{ data: Buffer; style: FontStyle }>
    {
        const style = regularStyle(family.styles);
        const axis = "italic" === style.slant ? "1" : "0";
        const css = await fetchText(cssAddress + encodeURIComponent(family.family).replace(/%20/g, "+") + ":ital,wght@" + axis + "," + style.weight + "&text=" + encodeURIComponent(text));
        const url = /url\((https:[^)]+)\)/.exec(css)?.[1];

        if (!url)
            throw new Error("Google Fonts sent no sample of " + family.family + ".");

        return { data: await fetchBytes(url), style: style };
    }

    private async readCatalog(): Promise<FontFamily[]>
    {
        const catalog = JSON.parse(stripGuard(await fetchText(catalogAddress))) as { familyMetadataList: { family: string; category: string; subsets: string[]; fonts: Record<string, unknown>; designers?: string[]; isOpenSource?: boolean; isBrandFont?: boolean }[] };

        return catalog.familyMetadataList.map(entry => ({
            family: entry.family,
            category: entry.category,
            subsets: entry.subsets.filter(subset => "menu" !== subset),
            designers: entry.designers ?? [],
            isOpenLicense: true === entry.isOpenSource,
            isBrandFont: true === entry.isBrandFont,
            styles: Object.keys(entry.fonts).map(googleStyle).sort((first, second) => Number(first.weight) - Number(second.weight) || (italic(first) ? 1 : 0) - (italic(second) ? 1 : 0))
        })).sort((first, second) => first.family.localeCompare(second.family));
    }

    private async readFiles(family: string): Promise<GoogleFile[]>
    {
        const list = JSON.parse(stripGuard(await fetchText(filesAddress + encodeURIComponent(family)))) as { manifest: { files: { filename: string; contents: string }[]; fileRefs: { filename: string; url: string }[] } };
        const fonts = list.manifest.fileRefs.filter(file => /\.(ttf|otf)$/i.test(file.filename));
        const variable = fonts.filter(file => !file.filename.includes("/"));
        const chosen = 0 < variable.length ? variable : fonts;
        const licenses = list.manifest.files.filter(file => /^(OFL|LICENSE|UFL)\.txt$/i.test(file.filename));

        return [
            ...chosen.map(file => ({ name: file.filename.slice(file.filename.lastIndexOf("/") + 1), url: file.url })),
            ...licenses.map(file => ({ name: file.filename, contents: file.contents }))
        ];
    }
}

//The Google Fonts subsets that hold a Unicode block's characters. Most are the block's script by name ("Thai" is thai,
//"Old Italic" old-italic, "Ethiopic Extended" ethiopic); these are the ones named otherwise
const blockSubsets: readonly (readonly [RegExp, readonly string[]])[] =
[
    [/^(Basic Latin|Latin-1 Supplement)$/, ["latin"]],
    [/^Latin Extended Additional$/, ["latin-ext", "vietnamese"]],
    [/^(Latin Extended|IPA Extensions|Spacing Modifier Letters|Combining Diacritical Marks$)/, ["latin-ext"]],
    [/^(Cyrillic Supplement|Cyrillic Extended)/, ["cyrillic-ext"]],
    [/^Greek Extended$/, ["greek-ext"]],
    [/^(Hiragana|Katakana|Kana |Small Kana)/, ["japanese", "kana-extended"]],
    [/^Hangul/, ["korean"]],
    [/^Bopomofo/, ["chinese-traditional", "chinese-hongkong", "chinese-simplified"]],
    [/^(CJK |Kangxi Radicals|Ideographic |Enclosed CJK|Halfwidth and Fullwidth Forms|Vertical Forms)/, ["japanese", "korean", "chinese-simplified", "chinese-traditional", "chinese-hongkong"]],
    [/Mathematical/, ["math"]],
    [/^(Emoticons|Transport and Map Symbols|Supplemental Symbols and Pictographs|Symbols and Pictographs Extended|Miscellaneous Symbols and Pictographs)/, ["emoji", "symbols"]],
    [/^(Arrows|Supplemental Arrows|Miscellaneous Symbols|Miscellaneous Technical|Geometric Shapes|Dingbats|Ornamental Dingbats|Box Drawing|Block Elements|Enclosed Alphanumeric|Control Pictures|Alchemical Symbols|Symbols for Legacy Computing|Chess Symbols|Domino Tiles|Mahjong Tiles|Playing Cards)/, ["symbols", "symbols2"]],
    [/Musical (Symbols|Notation)$/, ["music"]],
    [/^Znamenny/, ["znamenny"]],
    [/^Unified Canadian Aboriginal/, ["canadian-aboriginal"]],
    [/^Braille/, ["braille"]],
    [/^Cypriot/, ["cypriot"]],
    [/^Linear B/, ["linear-b"]],
    [/^Meroitic/, ["meroitic"]],
    [/^Sutton SignWriting/, ["signwriting"]],
    [/^Tamil Supplement$/, ["tamil-supplement", "tamil"]],
    [/^Yi /, ["yi"]]
];

export function subsetsOfBlock(block: string): readonly string[]
{
    const known = blockSubsets.find(([pattern]) => pattern.test(block));

    if (known)
        return known[1];

    return [block.toLowerCase().replace(/ (supplement|extended(-[a-z])?|extensions?|additional)$/, "").replace(/[^a-z0-9]+/g, "-")];
}

//The style a family shows by: Regular, else the upright one nearest 400, else the first
export function regularStyle(styles: readonly FontStyle[]): FontStyle
{
    const distance = (style: FontStyle) => Math.abs(Number(style.weight.split(" ")[0]) - 400) + ("normal" === style.slant ? 0 : 1000);
    return [...styles].sort((first, second) => distance(first) - distance(second))[0] ?? { name: "Regular", weight: "400", slant: "normal" };
}

//"700i" is Bold Italic at 700.
function googleStyle(key: string): FontStyle
{
    const weight = key.replace(/i$/, "");
    const slant: FontSlant = key.endsWith("i") ? "italic" : "normal";
    const name = styleNames[weight] ?? weight;
    return { name: "italic" === slant ? ("Regular" === name ? "Italic" : name + " Italic") : name, weight: weight, slant: slant };
}

function italic(style: FontStyle): boolean
{
    return "italic" === style.slant;
}

//Google's JSON starts with )]}' so a page can't run it as a script
function stripGuard(text: string): string
{
    return text.replace(/^\)\]\}'\s*/, "");
}

async function fetchText(url: string): Promise<string>
{
    return (await fetchOk(url)).text();
}

async function fetchBytes(url: string): Promise<Buffer>
{
    return Buffer.from(await (await fetchOk(url)).arrayBuffer());
}

async function fetchOk(url: string): Promise<Response>
{
    let response: Response;

    try
    {
        response = await fetch(url, { signal: AbortSignal.timeout(60000) });
    }
    catch (error)
    {
        throw new Error("Google Fonts can't be reached: " + (error instanceof Error ? error.message : String(error)), { cause: error });
    }

    if (!response.ok)
        throw new Error("Google Fonts answered " + response.status + " for " + url + ".");

    return response;
}