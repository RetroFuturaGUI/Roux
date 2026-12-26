//The text of a disc's banner as the console stores it (.bechaml/Plan.md 3.4): Shift-JIS on Japanese discs, Windows-1252 on the others
import type { ConsoleRegion } from "./GameIds.js";

const shiftJisDecoder = new TextDecoder("shift_jis");

//0x80 to 0x9F, a space where Windows-1252 has nothing. They're written out, as some versions of Node decode them as Latin-1's control characters
const windows1252Extras = "€ ‚ƒ„…†‡ˆ‰Š‹Œ Ž  ‘’“”•–—˜™š›œ žŸ";
const windows1252 = new Map(Array.from({ length: 0x80 }, (_, index) => [windows1252Extras[index] ?? String.fromCharCode(0x80 + index), 0x80 + index] as const).filter(([character]) => " " !== character));
let shiftJis: Map<string, number> | undefined; //built once a Japanese disc needs it

//Every character with its code. NEC's rows (0xED, 0xEE) repeat IBM's, and 0xF0 to 0xF9 is the user-defined area. Of a
//character with several codes, the first is meant
function shiftJisCodes(): Map<string, number>
{
    if (shiftJis)
        return shiftJis;

    shiftJis = new Map();

    for (let code = 0xA1; 0xDF >= code; ++code)
        shiftJis.set(shiftJisDecoder.decode(Uint8Array.of(code)), code);

    for (let lead = 0x81; 0xFC >= lead; ++lead)
    {
        if ((0xA0 <= lead && 0xDF >= lead) || 0xED === lead || 0xEE === lead || (0xF0 <= lead && 0xF9 >= lead))
            continue;

        for (let trail = 0x40; 0xFC >= trail; ++trail)
        {
            const character = shiftJisDecoder.decode(Uint8Array.of(lead, trail));

            if (0x7F !== trail && 1 === [...character].length && "\uFFFD" !== character && !shiftJis.has(character))
                shiftJis.set(character, lead << 8 | trail);
        }
    }

    return shiftJis;
}

export function discEncodingName(consoleRegion: ConsoleRegion): string
{
    return "Japan" === consoleRegion ? "Shift-JIS" : "Windows-1252";
}

//The text's bytes, or the first character the disc can't store
export function encodeDiscText(text: string, consoleRegion: ConsoleRegion): { readonly bytes: Uint8Array } | { readonly missing: string }
{
    const codes = "Japan" === consoleRegion ? shiftJisCodes() : windows1252;
    const bytes: number[] = [];

    for (const character of text)
    {
        const codePoint = character.codePointAt(0) ?? 0;
        const code = 0x7F > codePoint ? codePoint : codes.get(character);

        if (undefined === code)
            return { missing: character };

        bytes.push(...(0xFF < code ? [code >> 8, code & 0xFF] : [code]));
    }

    return { bytes: Uint8Array.from(bytes) };
}
