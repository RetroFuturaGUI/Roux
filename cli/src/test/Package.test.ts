import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const main = fileURLToPath(new URL("../main.js", import.meta.url));

const project = (output: string, category = "demos") => `<Project>
    <Name>"MyApp"</Name>
    <Version>"1.0.0"</Version>
    <Platforms>{ "GameCube" }</Platforms>
    <GameCube>
        <Language Name="C++" Standard="23"/>
        <Compiler>"devkitPPC"</Compiler>
        <Output>"${output}"</Output>
        <DolphinDepot Category="${category}" Summary="An app">
            <Release Host="Codeberg" Repository="owner/my-app"/>
        </DolphinDepot>
    </GameCube>
    <Authors>{ "Your Name" }</Authors>
    <License>"MIT"</License>
</Project>
`;

test("roux package makes the store's folders from a build", () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-package-"));

    const run = (...options: string[]) =>
    {
        const result = spawnSync(process.execPath, [main, "package", ...options], { cwd: folder, encoding: "utf8" });
        return { code: result.status, text: result.stdout + result.stderr };
    };

    try
    {
        writeFileSync(path.join(folder, "Project.bechaml"), project("Homebrew"));
        assert.deepEqual([run().code, /set <Output> to "DolphinDepot" in <GameCube>/.test(run().text)], [1, true]);

        writeFileSync(path.join(folder, "Project.bechaml"), project("DolphinDepot"));
        assert.match(run().text, /No build under .* has a MyApp\.dol/);
        assert.match(run("--build").text, /package takes --project <folder> and --build <folder>/);

        const build = path.join("build", "GameCube-Release");
        mkdirSync(path.join(folder, build), { recursive: true });
        writeFileSync(path.join(folder, build, "MyApp.dol"), "a program");

        const manifest = path.join(build, "DolphinDepot", "registry", "myapp", "manifest.json");
        const first = run("--project", folder);
        assert.equal(first.code, 0, first.text);
        assert.match(first.text, /^warning: There's no banner picture/);
        assert.ok(first.text.includes("Wrote " + manifest + ".") && first.text.includes("Roux uploads nothing."), first.text);
        assert.match(readFileSync(path.join(folder, manifest), "utf8"), /"direct_url"/);
        assert.ok(run().text.includes("Up to date: " + path.join(build, "DolphinDepot") + "."), run().text);

        writeFileSync(path.join(folder, "Project.bechaml"), project("DolphinDepot", "demo"));
        const wrong = run("--build", build);
        assert.deepEqual([wrong.code, /^error: There's no category demo/m.test(wrong.text)], [1, true], wrong.text);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});
