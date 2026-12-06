//What conditions (.bechaml/Plan.md 2.10) become in the generated C++. Roux works a condition out for each platform of the
//project; the platforms where an element is there share one #if, as RetroFuturaGUI's CMakeLists.txt defines
//TARGET_PLATFORM_<NAME> for each build. Orientation is the one name known only while the app runs
import type { ProjectValues } from "@retrofuturagui/roux-protocol";
import { guardHolds, hostPlatformName, orientations, type ConditionContext, type Orientation } from "../bechaml/Conditions.js";
import type { Guard } from "../bechaml/Syntax.js";
import { languageStandards, platformNames } from "../project/Catalog.js";

//One platform the project builds for, with the language and standard its block in Project.bechaml names
export interface PlatformTarget
{
    readonly platform: string;
    readonly language: string;
    readonly standard: string;
}

//What every condition of a generated file is worked out against
export interface ConditionPlatforms
{
    readonly platforms: readonly PlatformTarget[];
    readonly host: string;
}

//Without a project's own list, as in a file generated on its own. every platform, in C++23
export const everyPlatform: ConditionPlatforms =
{
    platforms: platformNames.map(platform => ({ platform: platform, language: "C++", standard: "23" })),
    host: hostPlatformName()
};

//The project's platforms from Project.bechaml. A project naming none yet is worked out for every platform
export function projectConditionPlatforms(values: ProjectValues): ConditionPlatforms
{
    if (0 === values.platforms.length)
        return everyPlatform;

    return {
        platforms: values.platforms.map(platform =>
        {
            const settings = values.platformSettings[platform];
            const language = settings?.language || "C++";
            return { platform: platform, language: language, standard: settings?.standard || (languageStandards[language] ?? []).at(-1) || "" };
        }),
        host: hostPlatformName()
    };
}

//The define a platform's build sets, as RetroFuturaGUI's CMakeLists.txt names it. TARGET_PLATFORM_ANDROID for Android
export function platformDefine(platform: string): string
{
    return "TARGET_PLATFORM_" + platform.toUpperCase();
}

export function conditionContext(target: PlatformTarget, host: string, orientation: Orientation): ConditionContext
{
    return { targetPlatform: target.platform, hostPlatform: host, language: target.language, standard: target.standard, orientation: orientation };
}

//In which orientations an element with these guards is there on one platform: both, one, or none. guards its own and
//those of the elements it's inside, any order
export function orientationsHolding(guards: readonly (Guard | undefined)[], target: PlatformTarget, host: string): Orientation[]
{
    return orientations.filter(orientation => guards.every(guard => guardHolds(guard, conditionContext(target, host, orientation))));
}

//The #if's condition that holds on the given platforms of the project, the shorter of naming them or naming the others.
//Undefined when it holds on all of them, so no #if is needed
export function platformsCondition(holding: readonly string[], platforms: ConditionPlatforms): string | undefined
{
    const all = platforms.platforms.map(target => target.platform);
    const others = all.filter(platform => !holding.includes(platform));

    if (0 === others.length)
        return undefined;

    const defined = (names: readonly string[]) => names.map(platform => "defined(" + platformDefine(platform) + ")").join(" || ");

    if (0 < holding.length && holding.length <= others.length)
        return defined(holding);

    return "!(" + defined(others) + ")";
}