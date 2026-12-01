//ExcludeOn: a window's <Scene>, or a widget, left out of some platforms' builds. ExcludeOn={ Android } or
//ExcludeOn={ "Android", ..." } names platforms, or groups of them (Catalog's platformGroups), bare or quoted. The
//generated code that builds or shows it goes inside an #if, so on those platforms it doesn't exist. Its member stays empty,
//and the code around it guards that as it guards every widget it may not get
import type { Value } from "../bechaml/Syntax.js";
import { platformGroups, platformNames } from "../project/Catalog.js";

export const excludeOnAttribute = "ExcludeOn";

//The define a platform's build sets, as RetroFuturaGUI's CMakeLists.txt names it: TARGET_PLATFORM_ANDROID for Android
export function platformDefine(platform: string): string
{
    return "TARGET_PLATFORM_" + platform.toUpperCase();
}

//The platforms ExcludeOn's value names, groups spread into theirs, or what's wrong with it
export function readExcludeOn(value: Value | undefined): { platforms: string[] } | { mistake: string }
{
    const example = "ExcludeOn takes a list of platforms or groups: ExcludeOn={ Android }.";

    if (!value || "List" !== value.kind)
        return { mistake: example };

    const platforms: string[] = [];

    for (const item of value.items)
    {
        const name = "String" === item.kind ? item.value : "Reference" === item.kind && 1 === item.segments.length && !item.arguments ? item.segments[0] : undefined;

        if (undefined === name)
            return { mistake: example };

        const group = platformGroups[name];

        if (platformNames.includes(name))
            platforms.push(name);
        else if (group)
            platforms.push(...group);
        else
            return { mistake: name + " is neither a platform nor a group. The platforms are " + platformNames.join(", ") + "; the groups " + Object.keys(platformGroups).join(", ") + "." };
    }

    return { platforms: [...new Set(platforms)] };
}

//The line that keeps what follows, up to an #endif, out of the given platforms' builds
export function excludeOnCondition(platforms: readonly string[]): string
{
    return "#if !(" + platforms.map(platform => "defined(" + platformDefine(platform) + ")").join(" || ") + ")";
}