import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import type { Installation } from "@retrofuturagui/roux-protocol";
import { findAndroidSdk } from "../build/AndroidDevices.js";
import { readVersions } from "./AndroidBinding.js";
import type { MachineEnvironment } from "./Environment.js";
import { FixList, type Check } from "./Fixes.js";
import { scriptCommand } from "./Scripts.js";
import { withPathCandidates } from "./Tool.js";

const component = "Android SDK";

//The SDK packages packing an APK uses (RetroFuturaGUI/cmake/AndroidPackage.cmake): build-tools (aapt2, zipalign,
//apksigner), the platform it compiles the manifest against, and the NDK, besides the JDK's jar. Setup.md, section 7,
//installs them. The row names what's missing
export function checkAndroidSdk(environment: MachineEnvironment, versionsFile = ""): Check
{
    const fixes = new FixList();
    const found = findAndroidSdk(environment);
    const versions = versionsFile ? readVersions(versionsFile) : undefined;
    const targetSdk = versions?.get("SDK_PLATFORM") || "36";

    //Roux's InstallAndroid installs all of it with the versions AndroidVersions.txt pins, on Windows and Linux
    const addInstall = () =>
    {
        if (versions?.has("SDK_NDK") && ("win32" === environment.platform || "linux" === environment.platform))
            fixes.terminal("Install", scriptCommand(environment, "InstallAndroid", [versionsFile]));
    };

    if (!found)
    {
        addInstall();
        fixes.link("Command-line tools", "https://developer.android.com/studio#command-line-tools-only");
        return fixes.check({ component: component, status: "error", detail: "not found: ANDROID_HOME isn't set and it isn't where it's usually installed (Setup.md, section 7)", installations: [], chosenIndex: -1 });
    }

    const missing: string[] = [];
    const buildTools = newestFolder(path.join(found.sdk, "build-tools"));
    const ndkVersion = found.ndk ? path.basename(found.ndk) : "";

    if (!found.ndk || !existsSync(found.ndk))
        missing.push("an NDK (ndk/<version>)");

    if (!buildTools)
        missing.push("build-tools");

    if (!existsSync(path.join(found.sdk, "platforms", "android-" + targetSdk, "android.jar")))
        missing.push("platforms/android-" + targetSdk);

    if (!existsSync(found.adb))
        missing.push("platform-tools");

    if (0 === withPathCandidates(environment, ["win32" === environment.platform ? "jar.exe" : "jar"], []).length)
        missing.push("a JDK's jar on the PATH");

    const installation: Installation = { version: ndkVersion ? "NDK " + ndkVersion : "no NDK", path: found.sdk, source: "Android SDK", isOnPath: false };

    if (0 < missing.length)
    {
        addInstall();
        return fixes.check({ component: component, status: "error", detail: "missing " + missing.join(", ") + " (Setup.md, section 7)", installations: [installation], chosenIndex: 0 });
    }

    return fixes.check({ component: component, status: "ok", detail: "build-tools " + path.basename(buildTools) + ", android-" + targetSdk, installations: [installation], chosenIndex: 0 });
}

function newestFolder(folder: string): string
{
    if (!existsSync(folder))
        return "";

    const names = readdirSync(folder).sort((first, second) => first.localeCompare(second, undefined, { numeric: true }));
    const newest = names[names.length - 1];
    return newest ? path.join(folder, newest) : "";
}