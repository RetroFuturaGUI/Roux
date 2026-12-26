//manifest.json, an app's entry in Dolphin Depot's registry (https://dolphindepot.org/docs/manifest-schema/)
import type { DepotEntry, DepotSettings } from "@retrofuturagui/roux-protocol";

//Where the app goes on an SD card
export function installFolder(slug: string): string
{
    return "apps/" + slug;
}

//depotNotes has made sure that the registry takes it all. programName is the .dol's in the release
export function makeManifest(depot: DepotSettings, entry: DepotEntry, programName: string): string
{
    const manifest =
    {
        name: entry.name,
        author: entry.author,
        description_short: entry.summary,
        ...(entry.description ? { description_long: entry.description } : {}),
        category: depot.category,
        platforms: entry.consoles,
        peripherals: entry.peripherals,
        license: { spdx: entry.license, ...(entry.permission ? { notes: entry.permission } : {}) },
        source: releaseSource(depot, programName),
        treatments:
        [
            { treatment: "contents.move", arguments: [programName, installFolder(entry.slug) + "/default.dol"] },
            { treatment: "registry.copy", arguments: ["opening.bnr", installFolder(entry.slug) + "/opening.bnr"] }
        ]
    };

    return JSON.stringify(manifest, null, 4) + "\n";
}

//The store looks through GitHub's and GitLab's releases itself. It doesn't know Codeberg, whose newest release has an address
//that stays the same. Forgejo, which Codeberg runs on, doesn't document that one (tried 2026-12-26)
function releaseSource(depot: DepotSettings, programName: string): object
{
    if ("Codeberg" === depot.host)
        return { type: "direct_url", url: "https://codeberg.org/" + depot.repository + "/releases/download/latest/" + programName };

    return { type: "GitLab" === depot.host ? "gitlab_release" : "github_release", repository: depot.repository, asset_pattern: programName };
}
