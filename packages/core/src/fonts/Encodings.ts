import type { BlockCoverage } from "@retrofuturagui/roux-protocol";
import { encodingTableRanges } from "./EncodingCharacters.js";
import { shiftJisRanges } from "./ShiftJisCharacters.js";
import { unicodeBlocks } from "./UnicodeBlocks.js";

//The code points each bitmap encoding stores (as first-last pairs) the way FontCartographer's encoder decides them
const encodingRanges: Readonly<Record<string, readonly number[]>> =
{
    "ASCII": [0x00, 0x7F],
    "Latin1": [0x00, 0xFF],
    ...encodingTableRanges,
    ...shiftJisRanges
};

//How many of each block's characters the encoding stores. The rest are left out of a bitmap. Controls count for neither, as no font draws them
export function encodingCoverage(encoding: string): BlockCoverage[]
{
    const ranges = encodingRanges[encoding] ?? [];

    return unicodeBlocks.filter(block => 0 < block.drawable).map(block =>
    {
        let covered = 0;

        for (let index = 0; index < ranges.length; index += 2)
        {
            const first = Math.max(ranges[index]!, block.first);
            const last = Math.min(ranges[index + 1]!, block.last);

            for (let codePoint = first; codePoint <= last; ++codePoint)
            {
                if (!isControl(codePoint))
                    ++covered;
            }
        }

        return { block: block.name, covered: covered, drawable: block.drawable };
    });
}

function isControl(codePoint: number): boolean
{
    return 0x20 > codePoint || (0x7F <= codePoint && 0x9F >= codePoint);
}
