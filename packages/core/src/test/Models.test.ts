import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { modelParts, readMeshNames } from "../models/ModelFile.js";
import { AssetSession } from "../project/Assets.js";

//Models with the files they load, written into a scratch project. What Roux finds of them, and the models view

function write(folder: string, file: string, contents: string | Buffer): string
{
    const absolute = path.join(folder, file);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, contents);
    return absolute;
}

function project(): string
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-models-"));
    write(folder, "Assets/Models/Tape/Tape.obj", "mtllib Tape.mtl\no Reel_Left\nv 0 0 0\ng Reel Right\nusemtl Face\no Reel_Left\n");
    write(folder, "Assets/Models/Tape/Tape.mtl", "newmtl Face\nmap_Kd -bm 0.5 -s 1 1 1 textures\\face.png\nmap_Bump C:\\Users\\Someone\\bump.png\nbump missing.png\n");
    write(folder, "Assets/Models/Tape/textures/face.png", Buffer.from([137, 80, 78, 71]));
    write(folder, "Assets/Models/Tape/bump.png", Buffer.from([137, 80, 78, 71]));
    return folder;
}

test("an OBJ loads its mtllib and the texture maps there, found by path or, written elsewhere, by name; its objects and groups are its meshes", async () =>
{
    const folder = project();

    try
    {
        const model = path.join(folder, "Assets", "Models", "Tape", "Tape.obj");
        const parts = await modelParts(model, path.join(folder, "Assets"));

        assert.deepEqual(parts.map(part => [part.named, part.absolute && path.relative(folder, part.absolute).split(path.sep).join("/")]),
        [
            ["Tape.mtl", "Assets/Models/Tape/Tape.mtl"],
            ["textures/face.png", "Assets/Models/Tape/textures/face.png"],
            ["C:/Users/Someone/bump.png", "Assets/Models/Tape/bump.png"],
            ["missing.png", undefined]
        ]);
        assert.deepEqual(readMeshNames(model), ["Reel_Left", "Reel Right"]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("a glTF loads its buffers and images, a Collada file its images, and an FBX the textures in its own folder", async () =>
{
    const folder = project();

    try
    {
        const gltf = write(folder, "Assets/Models/Lagoon/Lagoon.gltf", JSON.stringify(
        {
            nodes: [{ name: "Water" }, { name: "Island" }, {}],
            buffers: [{ uri: "Lagoon.bin" }, { uri: "data:application/octet-stream;base64,AAAA" }],
            images: [{ uri: "textures/grass%20blade.png" }]
        }));
        write(folder, "Assets/Models/Lagoon/Lagoon.bin", Buffer.alloc(8));
        write(folder, "Assets/Models/Lagoon/textures/grass blade.png", Buffer.alloc(4));
        const root = path.join(folder, "Assets");

        assert.deepEqual((await modelParts(gltf, root)).map(part => [part.named, !!part.absolute]), [["Lagoon.bin", true], ["textures/grass blade.png", true]], "embedded data isn't a file");
        assert.deepEqual(readMeshNames(gltf), ["Water", "Island"]);

        const dae = write(folder, "Assets/Models/Ship/Ship.dae", "<COLLADA><library_images><image><init_from>file:///hull.tga</init_from></image><image><init_from>Ship-mesh</init_from></image></library_images></COLLADA>");
        write(folder, "Assets/Models/Ship/hull.tga", Buffer.alloc(4));
        assert.deepEqual((await modelParts(dae, root)).map(part => [part.named, !!part.absolute]), [["hull.tga", true]]);
        assert.equal(readMeshNames(dae), undefined, "Assimp's names for other formats show only in the app");

        const fbx = write(folder, "Assets/Models/Robot/Robot.fbx", Buffer.alloc(16));
        write(folder, "Assets/Models/Robot/Skin/robot.jpg", Buffer.alloc(4));
        write(folder, "Assets/Models/Robot/notes.txt", "not a texture");
        assert.deepEqual((await modelParts(fbx, root)).map(part => part.named), ["Skin/robot.jpg"]);

        //Loose in the asset folder, the pictures around it are anyone's
        const loose = write(folder, "Assets/Loose.fbx", Buffer.alloc(16));
        write(folder, "Assets/Logo.png", Buffer.alloc(4));
        assert.deepEqual(await modelParts(loose, root), []);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("the models view lists models, reads what they load, and takes a model with its textures into a folder of its own", async () =>
{
    const folder = project();

    try
    {
        write(folder, "RetroFuturaGUI/Resources/Models/Cube/Cube.obj", "o Cube\n");
        const session = new AssetSession(folder, async () => ["Assets"]);

        const list = await session.list("models");
        assert.equal(list.destination, "Assets/Models");
        assert.ok(list.extensions.includes(".obj") && list.extensions.includes(".mtl") && list.extensions.includes(".png"), "it takes a model's materials and textures");
        assert.deepEqual(list.sections.map(section => section.files.map(file => file.reference)), [["Assets.Models.Tape.Tape.obj"], ["RetroFuturaGUI.Models.Cube.Cube.obj"]], "textures aren't listed as models");

        const info = await session.modelInfo("Assets", "Models/Tape/Tape.obj");
        assert.equal(info.format, "Wavefront OBJ");
        assert.deepEqual(info.meshNames, ["Reel_Left", "Reel Right"]);
        assert.equal(info.canPreview, true);
        assert.deepEqual(info.parts.map(part => [part.path, part.isMissing]),
        [
            ["Models/Tape/Tape.mtl", false],
            ["Models/Tape/textures/face.png", false],
            ["Models/Tape/bump.png", false],
            ["Models/Tape/missing.png", true]
        ]);

        const piece = await session.read("Assets", "Models/Tape/textures/face.png", 0);
        assert.deepEqual(Buffer.from(piece.data, "base64"), Buffer.from([137, 80, 78, 71]));
        await assert.rejects(session.modelInfo("Assets", "Models/Tape/Tape.mtl"), /isn't a model/);

        assert.deepEqual(await session.clashes(["Tape.obj", "Tape.mtl", "new.png"], "models", "Tape"), { clashes: ["Tape.obj", "Tape.mtl"] });
        await assert.rejects(session.uploadStart("Ship.obj", "keepBoth", "models", "../Elsewhere"), /isn't a folder name/);
        await assert.rejects(session.uploadStart("notes.txt", "keepBoth", "models", "Ship"), /isn't a model, material or texture/);
        const { uploadId, savedAs } = await session.uploadStart("Ship.obj", "keepBoth", "models", "Ship");
        assert.equal(savedAs, "Assets/Models/Ship/Ship.obj");
        await session.uploadChunk(uploadId, Buffer.from("o Hull\n").toString("base64"));
        await session.uploadEnd(uploadId);
        assert.deepEqual((await session.modelInfo("Assets", "Models/Ship/Ship.obj")).meshNames, ["Hull"]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});