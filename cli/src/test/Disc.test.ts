import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const main = fileURLToPath(new URL("../main.js", import.meta.url));

const project = (output: string, region = "p") => `<Project>
    <Name>"MyApp"</Name>
    <Version>"1.0.0"</Version>
    <Platforms>{ "GameCube" }</Platforms>
    <GameCube>
        <Language Name="C++" Standard="23"/>
        <Compiler>"devkitPPC"</Compiler>
        <Output>"${output}"</Output>
        <Disc Game="q9" Region="${region}" Publisher="my"/>
    </GameCube>
</Project>
`;

test("roux disc puts the newest build's program on a disc", () =>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-disc-"));

    const run = (...options: string[]) =>
    {
        const result = spawnSync(process.execPath, [main, "disc", ...options], { cwd: folder, encoding: "utf8" });
        return { code: result.status, text: result.stdout + result.stderr };
    };

    //A program without sections that starts at the usual address, and an apploader of nothing
    const program = Buffer.alloc(0x120);
    program.writeUInt32BE(0x100, 0x00);
    program.writeUInt32BE(0x80003100, 0x48);
    program.writeUInt32BE(0x20, 0x90);
    program.writeUInt32BE(0x80003100, 0xE0);
    const apploader = Buffer.alloc(0x120);
    apploader.writeUInt32BE(0x100, 0x14);

    try
    {
        writeFileSync(path.join(folder, "Project.bechaml"), project("Homebrew"));
        assert.deepEqual([run().code, /set <Output> to "DiscImage" in <GameCube>/.test(run().text)], [1, true]);

        writeFileSync(path.join(folder, "Project.bechaml"), project("DiscImage"));
        assert.match(run().text, /No build under .* has a MyApp\.dol/);
        assert.match(run("--build").text, /disc takes --project <folder> and --build <folder>/);

        for (const [index, name] of ["Old", "New"].entries())
        {
            const build = path.join(folder, "build", name);
            mkdirSync(build, { recursive: true });
            writeFileSync(path.join(build, "MyApp.dol"), program);
            writeFileSync(path.join(build, "Apploader.img"), apploader);
            utimesSync(path.join(build, "MyApp.dol"), 1000 + index, 1000 + index);
        }

        const image = path.join("build", "New", "MyApp.iso");
        const first = run("--project", folder);
        assert.equal(first.code, 0, first.text);
        assert.ok(first.text.includes("Wrote " + image + "."), first.text);
        assert.match(first.text, /^warning: The disc has no banner picture/);
        assert.equal(readFileSync(path.join(folder, image)).toString("latin1", 0, 6), "Gq9pmy");
        assert.ok(run().text.includes("Up to date: " + image + "."));
        assert.ok(run("--build", path.join("build", "Old")).text.includes("Wrote " + path.join("build", "Old", "MyApp.iso") + "."));

        writeFileSync(path.join(folder, "Project.bechaml"), project("DiscImage", "pp"));
        const wrong = run();
        assert.deepEqual([wrong.code, /^error: A region is one letter/m.test(wrong.text)], [1, true], wrong.text);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});
