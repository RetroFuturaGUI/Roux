//Models built into a console's program. What Roux makes of Polygonomicon's answers and the pictures on a model
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { FileUse } from "../generate/MarkupGenerator.js";
import { embedModels } from "../models/EmbeddedModels.js";
import { polygonomicon, polygonomiconSources, readReport, type ModelConverter } from "../models/Polygonomicon.js";
import { gxFormats, gxHeaderSize, gxModelSize, gxModelTexture } from "../pictures/GxTexture.js";
import { lastLines } from "../setup/RouxProgram.js";
import { testPng } from "./TestPng.js";

async function inFolder(files: Readonly<Record<string, string | Buffer>>, check: (folder: string) => Promise<void>): Promise<void>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-embedded-models-"));

    try
    {
        for (const [file, contents] of Object.entries(files))
        {
            mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
            writeFileSync(path.join(folder, file), contents);
        }

        await check(folder);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
}

function use(folder: string, file: string, line: number): FileUse
{
    return { file: file, source: path.join(folder, ...file.split("/")), kind: "Model", platforms: ["GameCube"], isRepeated: false, linePlatforms: [], markup: "MenuScene.bechaml", line: line, column: 1 };
}

const plgn = (rest: object = {}) => ({ bytes: Buffer.from("PLGN"), files: [], pictures: [], missingPictures: [], ...rest });

test("reads what Polygonomicon reports", () =>
{
    const report = readReport("File " + path.resolve("My Box.mtl") + "\r\nPicture textures/my wood.png\r\nMissingPicture lost.png\n");
    assert.deepEqual(report, { files: [path.resolve("My Box.mtl")], pictures: ["textures/my wood.png"], missingPictures: ["lost.png"] });
    assert.deepEqual(readReport(""), { files: [], pictures: [], missingPictures: [] });
});

test("builds Polygonomicon from the project's RetroFuturaGUI, and says what's missing for it", async () =>
{
    const sources = { "RetroFuturaGUI/Polygonomicon/CMakeLists.txt": "", "RetroFuturaGUI/Polygonomicon/Include/Read/Format.hpp": "", "RetroFuturaGUI/Polygonomicon/Source/Main.cpp": "", "RetroFuturaGUI/Polygonomicon/Tests/Tests.cpp": "" };
    const environment = { platform: process.platform, variables: {} } as Parameters<typeof polygonomicon>[0];

    await inFolder(sources, async folder =>
    {
        assert.deepEqual(polygonomiconSources(path.join(folder, "RetroFuturaGUI", "Polygonomicon")), ["CMakeLists.txt", "Include/Read/Format.hpp", "Source/Main.cpp"]);
        const progress: string[] = [];
        const converter = polygonomicon(environment, path.join(folder, "Roux"), folder, async () => ({ paths: {}, problems: ["Compiler: not found (see Setup)"] }));
        const result = await converter(text => progress.push(text))("Box.obj", folder);
        assert.deepEqual(result, { problem: "Polygonomicon converts the models, but it can't be built: Compiler: not found (see Setup)", isProgramMissing: true });
        assert.equal(progress.length, 1);
    });

    await inFolder({ "Project.bechaml": "" }, async folder =>
    {
        const converter = polygonomicon(environment, path.join(folder, "Roux"), folder, () => assert.fail("there's nothing to build"));
        const result = await converter(() => undefined)("Box.obj", folder);
        assert.ok("problem" in result && result.isProgramMissing && result.problem.includes("sources aren't there"));
    });
});

test("shows a compiler's errors, however far up they are", () =>
{
    const steps = Array.from({ length: 9 }, (_, index) => "[" + index + "/9] Building CXX object Error" + index + ".cpp.obj").join("\r\n");
    assert.equal(lastLines("Reader.cpp(113): error C2665: no overload\r\n" + steps), "Reader.cpp(113): error C2665: no overload");
    assert.equal(lastLines("Reader.cpp:113:5: error: no match\n" + steps), "Reader.cpp:113:5: error: no match");
    assert.equal(lastLines(steps).split("\n").length, 6);
});

test("puts a model's pictures beside it by their paths, and notices every file it's made from", async () =>
{
    await inFolder({ "Assets/Models/Box/Box.obj": "", "Assets/Models/Shared/wood.png": testPng(2, 2, () => [255, 0, 0, 255]), "Assets/Models/Box/broken.png": "no picture" }, async folder =>
    {
        const roots: string[] = [];
        const converter: ModelConverter = async (source, root) =>
        {
            roots.push(root);
            return plgn({ files: [path.join(path.dirname(source), "Box.mtl")], pictures: ["../Shared/wood.png", "broken.png"], missingPictures: ["lost.png"] });
        };
        const file = "Assets/Models/Box/Box.obj";
        const result = await embedModels(folder, new Map([["GameCube", [use(folder, file, 3), use(folder, file, 5)]]]), converter);

        assert.deepEqual(roots, [path.join(folder, "Assets")], "converted once, from within its asset folder");
        assert.deepEqual(result.byPlatform.get("GameCube"),
        [
            { file: "source/generated/Models/Assets/Models/Box/Box.obj.plgn", runtimeFile: file },
            { file: "source/generated/Models/Assets/Models/Shared/wood.png.gx", runtimeFile: "Assets/Models/Shared/wood.png.model" }
        ]);
        assert.deepEqual(result.sources,
        {
            "Assets/Models/Shared/wood.png": "source/generated/Models/Assets/Models/Shared/wood.png.gx",
            "Assets/Models/Box/broken.png": "",
            "Assets/Models/Box/lost.png": "",
            "Assets/Models/Box/Box.obj": "source/generated/Models/Assets/Models/Box/Box.obj.plgn",
            "Assets/Models/Box/Box.mtl": "source/generated/Models/Assets/Models/Box/Box.obj.plgn"
        });
        assert.deepEqual(result.problems.map(problem => [problem.line, problem.message.split(".png")[0]]), [[3, "The picture broken"], [3, "The picture lost"], [5, "The picture broken"], [5, "The picture lost"]]);
    });
});

test("says once that no model can be converted, and tries again the next time", async () =>
{
    await inFolder({}, async folder =>
    {
        const uses = new Map([["GameCube", [use(folder, "Assets/Box.obj", 3), use(folder, "Assets/Tape.obj", 5)]]]);
        const result = await embedModels(folder, uses, async () => ({ problem: "No compiler.", isProgramMissing: true }));
        assert.deepEqual(result.problems.map(problem => [problem.severity, problem.line, problem.message]), [["warning", 3, "The GameCube shows no models for now, as they can't be converted. No compiler."]]);
        assert.deepEqual([result.byPlatform.size, result.converted.size], [0, 0]);
        assert.deepEqual(result.sources, { "Assets/Box.obj": "source/generated/Models/Assets/Box.obj.plgn" }, "the file isn't there, so Generate runs again");
        assert.equal((await embedModels(folder, uses, undefined)).problems.length, 1);
    });
});

test("gives a model's picture sides that repeat, and smaller copies", () =>
{
    assert.deepEqual([gxModelSize(1114, 517), gxModelSize(768, 128), gxModelSize(100, 3), gxModelSize(1, 1)],
        [{ width: 512, height: 256 }, { width: 512, height: 64 }, { width: 128, height: 4 }, { width: 1, height: 1 }]);

    const pixels = new Uint8Array(16 * 8 * 4).map((_, index) => 3 === index % 4 ? 255 : 0 === index % 4 ? 0 === (index >> 2) % 2 ? 255 : 0 : 0);
    const file = gxModelTexture({ width: 16, height: 8, pixels: pixels }, new Uint8Array(16));
    assert.deepEqual([file.readUInt16BE(4), file.readUInt16BE(6), file[8], file.readUInt32BE(8) & 0xFFFFFF], [16, 8, 4, gxFormats.RGB565]);
    assert.equal(file.length, gxHeaderSize + (8 + 2 + 1 + 1 + 1) * 32, "16 x 8, 8 x 4, 4 x 2, 2 x 1 and 1 x 1");
    assert.equal(file.readUInt16BE(gxHeaderSize + 8 * 32), 16 << 11, "the stripes blend");
});