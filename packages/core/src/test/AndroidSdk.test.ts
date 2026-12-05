import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { androidVersionsFile } from "../setup/AndroidBinding.js";
import { checkAndroidSdk } from "../setup/AndroidSdk.js";
import type { MachineEnvironment } from "../setup/Environment.js";
import { scriptFile } from "../setup/Scripts.js";

//A project with RetroFuturaGUI's cmake/AndroidVersions.txt, and a home without an SDK
function project(): { folder: string; environment: MachineEnvironment; dispose: () => void }
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-android-sdk-"));
    mkdirSync(path.join(folder, "RetroFuturaGUI", "cmake"), { recursive: true });
    writeFileSync(androidVersionsFile(folder), "SDK_CMDLINE_TOOLS_BUILD=17093898\nSDK_PLATFORM=35\nSDK_BUILD_TOOLS=36.1.0\nSDK_NDK=30.0.16248370\n");
    const home = path.join(folder, "home");
    mkdirSync(home);
    const environment: MachineEnvironment = { platform: "linux", variables: { PATH: "" }, homeDirectory: home };
    return { folder: folder, environment: environment, dispose: () => rmSync(folder, { recursive: true, force: true }) };
}

test("a missing SDK offers InstallAndroid with the project's versions, on Linux and Windows", () =>
{
    const { folder, environment, dispose } = project();

    try
    {
        const check = checkAndroidSdk(environment, androidVersionsFile(folder));
        assert.equal(check.result.status, "error");
        assert.equal(check.result.fixes[0]?.kind, "terminal");
        assert.equal(check.result.fixes[0]?.command, "sh " + scriptFile(environment, "InstallAndroid") + " " + androidVersionsFile(folder));

        const windows: MachineEnvironment = { ...environment, platform: "win32", variables: { PATH: "", LOCALAPPDATA: path.join(environment.homeDirectory, "AppData", "Local") } };
        assert.match(checkAndroidSdk(windows, androidVersionsFile(folder)).result.fixes[0]?.command ?? "", /^call .*[\\/]scripts[\\/]InstallAndroid\.cmd .*AndroidVersions\.txt$/);

        for (const platform of ["linux", "win32"] as const)
            assert.ok(existsSync(scriptFile({ ...environment, platform: platform }, "InstallAndroid")), "the script is where the row runs it from");
    }
    finally
    {
        dispose();
    }
});

test("without AndroidVersions.txt, only the download page", () =>
{
    const { environment, dispose } = project();

    try
    {
        const check = checkAndroidSdk(environment);
        assert.deepEqual(check.result.fixes.map(fix => fix.kind), ["link"]);
    }
    finally
    {
        dispose();
    }
});

test("looks for the platform AndroidVersions.txt pins", () =>
{
    const { folder, environment, dispose } = project();

    try
    {
        const sdk = path.join(environment.homeDirectory, "Android", "Sdk");
        mkdirSync(path.join(sdk, "platforms", "android-35"), { recursive: true });
        writeFileSync(path.join(sdk, "platforms", "android-35", "android.jar"), "");

        const check = checkAndroidSdk(environment, androidVersionsFile(folder));
        assert.doesNotMatch(check.result.detail, /platforms\/android-/);
        assert.match(check.result.detail, /build-tools/);
        assert.equal(check.result.fixes[0]?.label, "Install");
    }
    finally
    {
        dispose();
    }
});