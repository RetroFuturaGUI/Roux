import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { androidCacheFolder, androidVersionsFile, checkAndroidBinding, readVersions } from "../setup/AndroidBinding.js";
import type { MachineEnvironment } from "../setup/Environment.js";
import { scriptFile } from "../setup/Scripts.js";

//A project with RetroFuturaGUI's cmake/AndroidVersions.txt, and a home with nothing installed: no PATH, no caches
function project(): { folder: string; environment: MachineEnvironment; dispose: () => void }
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-android-"));
    mkdirSync(path.join(folder, "RetroFuturaGUI", "cmake"), { recursive: true });
    writeFileSync(androidVersionsFile(folder), "# comment\nRUST_TARGETS=aarch64-linux-android,x86_64-linux-android\r\nPYTHON_VERSION=3.14.10\nDOTNET_MINIMUM=8\n");
    const home = path.join(folder, "home");
    mkdirSync(home);
    const environment: MachineEnvironment = { platform: "linux", variables: { PATH: "" }, homeDirectory: home };
    return { folder: folder, environment: environment, dispose: () => rmSync(folder, { recursive: true, force: true }) };
}

test("reads AndroidVersions.txt: KEY=VALUE lines, comments and Windows line ends left out", () =>
{
    const { folder, dispose } = project();

    try
    {
        const versions = readVersions(path.join(folder, "RetroFuturaGUI", "cmake", "AndroidVersions.txt"));
        assert.equal(versions?.get("RUST_TARGETS"), "aarch64-linux-android,x86_64-linux-android");
        assert.equal(versions?.get("PYTHON_VERSION"), "3.14.10");
        assert.equal(versions?.size, 3);
        assert.equal(readVersions(path.join(folder, "missing.txt")), undefined);
    }
    finally
    {
        dispose();
    }
});

test("skips projects without Android or without a binding", async () =>
{
    const { folder, environment, dispose } = project();

    try
    {
        assert.equal((await checkAndroidBinding(environment, undefined)).result.status, "skipped");
        assert.equal((await checkAndroidBinding(environment, { language: "C++", projectFolder: folder })).result.status, "skipped");
    }
    finally
    {
        dispose();
    }
});

test("offers each language's install script from Roux, run in a terminal with the project's versions", async () =>
{
    const { folder, environment, dispose } = project();

    try
    {
        const rust = await checkAndroidBinding(environment, { language: "Rust", projectFolder: folder });
        assert.equal(rust.result.status, "error");
        assert.match(rust.result.detail, /rustup/);
        assert.equal(rust.result.fixes[0]?.kind, "terminal");
        assert.equal(rust.result.fixes[0]?.command, "sh " + scriptFile(environment, "InstallRust") + " " + androidVersionsFile(folder));
        assert.ok(existsSync(scriptFile(environment, "InstallRust")), "the script is where the row runs it from");
        assert.ok(existsSync(scriptFile({ ...environment, platform: "win32" }, "InstallRust")));

        const csharp = await checkAndroidBinding({ ...environment, platform: "win32" }, { language: "C#", projectFolder: folder });
        assert.match(csharp.result.fixes[0]?.command ?? "", /^call .*[\\/]scripts[\\/]InstallCSharp\.cmd .*AndroidVersions\.txt .*CSharpProject$/);
    }
    finally
    {
        dispose();
    }
});

test("finds CPython's Android packages in the shared cache", async () =>
{
    const { folder, environment, dispose } = project();

    try
    {
        const before = await checkAndroidBinding(environment, { language: "Python", projectFolder: folder });
        assert.equal(before.result.status, "error");

        const cache = androidCacheFolder(environment);
        assert.equal(cache, path.join(environment.homeDirectory, ".cache", "RetroFuturaGUI", "Android"));
        mkdirSync(cache, { recursive: true });

        for (const arch of ["aarch64", "x86_64"])
            writeFileSync(path.join(cache, "python-3.14.10-" + arch + "-linux-android.tar.gz"), "");

        const after = await checkAndroidBinding(environment, { language: "Python", projectFolder: folder });
        assert.equal(after.result.status, "ok");
    }
    finally
    {
        dispose();
    }
});

test("says when RetroFuturaGUI has no Android tools", async () =>
{
    const { folder, environment, dispose } = project();

    try
    {
        rmSync(path.join(folder, "RetroFuturaGUI"), { recursive: true });
        const check = await checkAndroidBinding(environment, { language: "Rust", projectFolder: folder });
        assert.equal(check.result.status, "error");
        assert.match(check.result.detail, /submodule/);
    }
    finally
    {
        dispose();
    }
});