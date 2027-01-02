//Where a disc's files lie. <Layout> in <Disc> and the order Roux gives the rest (.bechaml/Plan.md 3.4)
import type { OutputNote, PlatformSettings } from "@retrofuturagui/roux-protocol";
import { isAudio } from "../audio/EmbeddedAudio.js";
import { assetPathNotes, assetPlaceOf, extraAssetsMistake } from "../project/AssetPlace.js";

//Right behind the program, or up to the disc's outer edge, where the drive reads faster
export const discEdges = ["Inner", "Outer"] as const;

//The files beside an app by their names there, and what brings them
export interface LayoutFiles
{
    readonly names: readonly string[]; //all of them
    readonly anywhere: readonly string[]; //named outside of a scene, such as by a flavor
    readonly scenes: readonly (readonly string[])[]; //each scene's as its markup names them, in the order the windows list the scenes
    readonly listed: readonly (readonly string[])[]; //each <Layout> entry's
}

//From the slow end to the fast one: what only C++ opens, the last scene to the first, what several scenes share, and the list with
//its first entry furthest out. A scene's audio comes after its other files, so those are read in one go
export function discOrder(files: LayoutFiles): string[]
{
    const scenes = files.scenes.map(names => new Set(names));
    const shared = new Set([...files.anywhere, ...[...new Set(files.scenes.flat())].filter(name => 1 < scenes.filter(scene => scene.has(name)).length)]);
    const groups = scenes.map(scene => [...scene].filter(name => !shared.has(name)));
    const named = new Set([...shared, ...groups.flat()]);
    const audioLast = (names: readonly string[]) => [...names.filter(name => !isAudio(name)), ...names.filter(isAudio)];
    const order = [files.names.filter(name => !named.has(name)), ...groups.reverse(), [...shared]].flatMap(audioLast);

    const taken = new Set<string>();
    const fastest = files.listed.map(entry =>
    {
        const names = order.filter(name => entry.includes(name) && !taken.has(name));
        names.forEach(name => taken.add(name));
        return names;
    });

    return [...order.filter(name => !taken.has(name)), ...fastest.reverse().flat()];
}

//Whether an entry of <Layout> means a file beside the app. entry. Its own name there, such as Assets/Ship or Assets/Ship/Hull.png
export function isListed(entry: string, name: string): boolean
{
    return name.startsWith(entry + "/") || [name, name.replace(/(\.model)?\.gx$|\.plgn$/, "")].includes(entry);
}

//What's to say about <Layout> beside its mistakes, which discNotes reports
export async function layoutNotes(settings: PlatformSettings | undefined, folder: string, assetFolders: readonly string[]): Promise<OutputNote[]>
{
    const { edge = "", layout = [] } = settings?.disc ?? {};

    if (extraAssetsMistake(layout))
        return [];

    if ("InProgram" === assetPlaceOf(settings) && ("Outer" === edge || 0 < layout.length))
        return [{ severity: "warning", field: 0 < layout.length ? "Layout" : "Edge", text: "The app's files are inside the program, so there are none to place on the disc. <AssetPlace> can put them beside the app." }];

    return assetPathNotes("Layout", layout, folder, assetFolders);
}
