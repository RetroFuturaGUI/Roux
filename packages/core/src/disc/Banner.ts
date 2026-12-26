//opening.bnr, the disc's picture and texts in the console's menu and in Dolphin's game list (.bechaml/Plan.md 3.4)
import type { BannerSettings } from "@retrofuturagui/roux-protocol";
import { bannerFields, bannerHeight, bannerLanguages, bannerTexts, bannerWidth } from "./BannerChecks.js";
import { encodeDiscText } from "./DiscText.js";
import type { ConsoleRegion } from "./GameIds.js";
import type { Picture } from "./PngImage.js";

const pictureOffset = 0x20;
const textsOffset = pictureOffset + bannerWidth * bannerHeight * 2;
const textsSize = bannerFields.reduce((sum, field) => sum + field.size, 0);
const tileSize = 4;

//One for Europe holds six languages, one for America or Japan its only one. Without a picture it's black. bannerNotes has made sure that the texts fit
export function makeBanner(settings: BannerSettings | undefined, consoleRegion: ConsoleRegion, picture: Picture | undefined, projectName: string, authors: readonly string[]): Buffer
{
    const languages = bannerLanguages[consoleRegion];
    const banner = Buffer.alloc(textsOffset + languages.length * textsSize);
    banner.write(1 === languages.length ? "BNR1" : "BNR2", 0, "latin1");
    writePicture(banner, picture);
    let offset = textsOffset;

    for (const language of languages)
    {
        const texts = bannerTexts(settings, language, projectName, authors);

        for (const field of bannerFields)
        {
            const encoded = encodeDiscText(texts[field.key].text, consoleRegion);

            if ("missing" in encoded || field.size <= encoded.bytes.length)
                throw new Error("The banner's " + language + " " + field.name + " doesn't fit.");

            banner.set(encoded.bytes, offset);
            offset += field.size;
        }
    }

    return banner;
}

//The graphics chip reads a picture in tiles of 4 x 4 pixels
function writePicture(banner: Buffer, picture: Picture | undefined): void
{
    let offset = pictureOffset;

    for (let top = 0; bannerHeight > top; top += tileSize)
    {
        for (let left = 0; bannerWidth > left; left += tileSize)
        {
            for (let index = 0; tileSize * tileSize > index; ++index)
            {
                const pixel = ((top + Math.floor(index / tileSize)) * bannerWidth + left + index % tileSize) * 4;
                const [red = 0, green = 0, blue = 0, alpha = 255] = picture?.pixels.subarray(pixel, pixel + 4) ?? [];
                banner.writeUInt16BE(rgb5a3(red, green, blue, alpha), offset);
                offset += 2;
            }
        }
    }
}

//The chip's 16-bit color: 5 bits each for an opaque pixel, else 4 bits each and 3 of alpha
export function rgb5a3(red: number, green: number, blue: number, alpha: number): number
{
    const bits = (value: number, count: number) => Math.round(value * ((1 << count) - 1) / 255);
    const opacity = bits(alpha, 3);

    if (7 === opacity)
        return 0x8000 | bits(red, 5) << 10 | bits(green, 5) << 5 | bits(blue, 5);

    return opacity << 12 | bits(red, 4) << 8 | bits(green, 4) << 4 | bits(blue, 4);
}
