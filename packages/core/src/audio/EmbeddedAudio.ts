//The audio a console's app carries in its program or beside it. The files the markup defines
import path from "node:path";
import type { GenerateProblem } from "../generate/Generator.js";
import type { FileUse } from "../generate/MarkupGenerator.js";
import type { EmbeddedAsset } from "../generate/ProjectCMake.js";
import { gxPlatforms } from "../project/Catalog.js";
import { audioExtensions, consoleVerdict, readAudioHeader } from "./AudioFile.js";
import { withFileBytes } from "./AudioTags.js";

export interface EmbeddedAudio
{
    readonly byPlatform: ReadonlyMap<string, readonly EmbeddedAsset[]>;
    readonly sources: Readonly<Record<string, string>>; //every file looked at (relative to the project). Nothing is made of them, so each has ""
    readonly problems: readonly GenerateProblem[];
}

export const isAudio = (file: string) => audioExtensions.includes(path.extname(file).toLowerCase());

//uses. Per platform as the files named by the markup it shows
export async function embedAudio(folder: string, uses: ReadonlyMap<string, readonly FileUse[]>): Promise<EmbeddedAudio>
{
    const problems: GenerateProblem[] = [];
    const byPlatform = new Map<string, readonly EmbeddedAsset[]>();
    const sources: Record<string, string> = {};

    for (const platform of gxPlatforms)
    {
        const files = new Map<string, EmbeddedAsset>();

        for (const use of (uses.get(platform) ?? []).filter(named => isAudio(named.file)))
        {
            const place = path.relative(folder, use.source).split(path.sep).join("/");
            sources[place] = "";
            const { plays, playNote } = consoleVerdict(await withFileBytes(use.source, readAudioHeader), platform);

            if (!plays)
            {
                problems.push({ file: use.markup, line: use.line, column: use.column, severity: "warning", message: use.file + " stays out of the " + platform + "'s app. " + playNote });
                continue;
            }

            files.set(use.file, { place: place, runtimeName: use.file });
        }

        if (0 < files.size)
            byPlatform.set(platform, [...files.values()].sort((left, right) => left.runtimeName < right.runtimeName ? -1 : 1));
    }

    return { byPlatform: byPlatform, sources: sources, problems: problems };
}
