import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { findClangd, parseClangdVersion } from "../setup/Clangd.js";
import type { MachineEnvironment } from "../setup/Environment.js";
import { scriptFile } from "../setup/Scripts.js";

test("reads the version clangd prints", () =>
{
    assert.equal(parseClangdVersion("clangd version 21.1.6\nFeatures: linux+grpc\nPlatform: x86_64-pc-linux-gnu\n"), "21.1.6");
    assert.equal(parseClangdVersion("Ubuntu clangd version 18.1.3 (1ubuntu1)\n"), "18.1.3");
    assert.equal(parseClangdVersion("clang version 18.1.3\n"), "");
});

test("a missing clangd is a warning, with Roux's install script for Linux and Windows", async () =>
{
    const home = mkdtempSync(path.join(os.tmpdir(), "roux-clangd-"));

    try
    {
        const linux: MachineEnvironment = { platform: "linux", variables: { PATH: "" }, homeDirectory: home };
        const check = await findClangd(linux);

        //A computer running the tests may have /usr/bin/clangd. Then there's nothing to install
        if (0 === check.result.installations.length)
        {
            assert.equal(check.result.status, "warning");
            assert.equal(check.result.fixes[0]?.command, "sh " + scriptFile(linux, "InstallClangd"));
        }

        const windows: MachineEnvironment = { platform: "win32", variables: { PATH: "", ProgramFiles: path.join(home, "Program Files") }, homeDirectory: home };
        const onWindows = await findClangd(windows);
        assert.equal(onWindows.result.status, "warning");
        assert.match(onWindows.result.fixes[0]?.command ?? "", /^call .*[\\/]scripts[\\/]InstallClangd\.cmd$/);

        for (const platform of ["linux", "win32"] as const)
            assert.ok(existsSync(scriptFile({ ...linux, platform: platform }, "InstallClangd")));
    }
    finally
    {
        rmSync(home, { recursive: true, force: true });
    }
});

test("asks for RFG_CLANGD_BUILD, which hands clangd a build folder's compile_commands.json", { skip: "win32" === process.platform }, async () =>
{
    const home = mkdtempSync(path.join(os.tmpdir(), "roux-clangd-"));

    try
    {
        //InstallClangd's download: ~/.local/bin/clangd, off the PATH
        const clangd = path.join(home, ".local", "bin", "clangd");
        mkdirSync(path.dirname(clangd), { recursive: true });
        writeFileSync(clangd, "#!/bin/sh\necho 'clangd version 21.1.6'\n");
        chmodSync(clangd, 0o755);

        const environment: MachineEnvironment = { platform: "linux", variables: { PATH: "" }, homeDirectory: home };
        const unset = await findClangd(environment);
        const local = unset.result.installations.find(installation => clangd === installation.path);
        assert.equal(local?.version, "21.1.6");
        assert.equal(unset.result.status, "warning");
        assert.match(unset.result.detail, /RFG_CLANGD_BUILD isn't set/);
        assert.ok(unset.result.fixes.some(fix => "environment" === fix.kind && /RFG_CLANGD_BUILD=Linux-Debug/.test(fix.command)));

        const set = await findClangd({ ...environment, variables: { PATH: "", RFG_CLANGD_BUILD: "Linux-Debug" } });
        assert.equal(set.result.status, "ok");
        assert.equal(set.result.fixes.length, 0);
    }
    finally
    {
        rmSync(home, { recursive: true, force: true });
    }
});