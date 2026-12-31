import { readFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

//What Roux reads from a model file. The files it loads besides itself (an OBJ's MTL and textures, a glTF's buffers and
//images) and the names it gives its meshes, as Assimp hands them to Model::GetMesh. The model itself is drawn by the
//page, with three.js

//The model files the library loads through Assimp, by extension, with their format's name
export const modelFormats: Readonly<Record<string, string>> =
{
    ".obj": "Wavefront OBJ",
    ".gltf": "glTF",
    ".glb": "glTF binary",
    ".fbx": "FBX",
    ".dae": "Collada",
    ".3ds": "3D Studio",
    ".blend": "Blender"
};

export const modelExtensions: readonly string[] = Object.keys(modelFormats);

//What a model loads besides itself, so what the models view takes along with one: materials, buffers and textures
export const modelPartExtensions: readonly string[] = [".mtl", ".bin", ".png", ".jpg", ".jpeg", ".bmp", ".tga", ".gif", ".hdr", ".psd", ".dds", ".tif", ".tiff", ".webp"];

const textureExtensions = modelPartExtensions.filter(extension => ".mtl" !== extension && ".bin" !== extension);

//A file the model names. As it names it, relative to the model's folder, and where it is, undefined when it's missing
export interface ModelPart
{
    named: string;
    absolute: string | undefined;
}

//The names a model file gives its meshes, as Assimp hands them to Model::GetMesh. On OBJ's objects and groups, a glTF's or
//GLB's nodes. Undefined for another format or a file that can't be read.
export function readMeshNames(file: string): readonly string[] | undefined
{
    const extension = path.extname(file).toLowerCase();

    try
    {
        if (".obj" === extension)
        {
            const names = readFileSync(file, "utf8").split(/\r?\n/).map(line => /^[og]\s+(.+?)\s*$/.exec(line)?.[1]).filter((name): name is string => undefined !== name);
            return [...new Set(names)];
        }

        if (".gltf" === extension || ".glb" === extension)
        {
            const nodes = (gltfJson(readFileSync(file), extension) as { nodes?: { name?: unknown }[] }).nodes ?? [];
            return [...new Set(nodes.map(node => node.name).filter((name): name is string => "string" === typeof name))];
        }
    }
    catch
    {
        return undefined;
    }

    return undefined;
}

//A GLB is a 12-byte header, then its JSON chunk. Its length, its type, then the JSON
function gltfJson(bytes: Buffer, extension: string): unknown
{
    return JSON.parse(".glb" === extension ? bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString("utf8") : bytes.toString("utf8"));
}

//The files the model loads besides itself. An OBJ's mtllib files and their texture maps, a glTF's buffers and images,
//a Collada file's images. FBX, 3DS and Blender files name theirs inside binary data, so for them every texture in the
//model's own folder is taken, unless the model lies loose in an asset folder (root), where they'd be anyone's
export async function modelParts(file: string, root: string): Promise<ModelPart[]>
{
    const extension = path.extname(file).toLowerCase();
    const folder = path.dirname(file);
    const parts = new Map<string, ModelPart>();
    const add = async (named: string): Promise<ModelPart | undefined> =>
    {
        const clean = named.replace(/\\/g, "/").replace(/^\.\//, "");

        if (!clean || clean.startsWith("data:"))
            return undefined;

        if (!parts.has(clean.toLowerCase()))
            parts.set(clean.toLowerCase(), { named: clean, absolute: await findPart(folder, root, clean) });

        return parts.get(clean.toLowerCase());
    };

    if (".obj" === extension)
    {
        for (const library of libraryNames(await readFile(file, "utf8")))
        {
            const absolute = (await add(library))?.absolute;

            for (const texture of absolute ? textureNames(await readFile(absolute, "utf8")) : [])
                await add(texture);
        }
    }
    else if (".gltf" === extension || ".glb" === extension)
    {
        const json = gltfJson(await readFile(file), extension) as { buffers?: { uri?: unknown }[]; images?: { uri?: unknown }[] };

        for (const entry of [...(json.buffers ?? []), ...(json.images ?? [])])
        {
            if ("string" === typeof entry.uri)
                await add(decodeURIComponent(entry.uri));
        }
    }
    else if (".dae" === extension)
    {
        for (const match of (await readFile(file, "utf8")).matchAll(/<init_from>\s*([^<]+?)\s*<\/init_from>/g))
        {
            if (textureExtensions.includes(path.extname(match[1]!).toLowerCase()))
                await add(decodeURIComponent(match[1]!.replace(/^file:\/+/, "")));
        }
    }
    else if (path.resolve(folder) !== path.resolve(root))
    {
        for (const texture of await texturesIn(folder))
            await add(path.relative(folder, texture).split(path.sep).join("/"));
    }

    return [...parts.values()];
}

//mtllib names one or more files, separated by spaces.
function libraryNames(obj: string): string[]
{
    return obj.split(/\r?\n/).flatMap(line => /^mtllib\s+(.+?)\s*$/.exec(line)?.[1]?.split(/\s+/) ?? []);
}

//Each map_Kd, map_Bump, bump, norm, disp, refl and so on. Its options (-bm 0.5, -s 1 1 1), then the file
function textureNames(mtl: string): string[]
{
    return mtl.split(/\r?\n/).flatMap(line =>
    {
        const match = /^\s*(?:map_\w+|bump|norm|disp|decal|refl)\s+(.+?)\s*$/i.exec(line);
        const name = match?.[1]?.replace(/^(?:-\w+(?:\s+(?:-?[\d.]+|on|off|[rgbmlz]|sphere|cube_\w+)(?=\s))*\s+)*/, "");
        return name ? [name] : [];
    });
}

//Where a named file is. At its path from the model's folder, else by its name in the model's folder, as Assimp looks
//for a texture whose path was written on another computer. Never outside the asset folder
async function findPart(folder: string, root: string, named: string): Promise<string | undefined>
{
    for (const candidate of [path.resolve(folder, named), path.join(folder, path.basename(named))])
    {
        const inside = path.relative(path.resolve(root), candidate);

        if (!inside.startsWith("..") && !path.isAbsolute(inside) && (await stat(candidate).catch(() => undefined))?.isFile())
            return candidate;
    }

    return undefined;
}

async function texturesIn(folder: string): Promise<string[]>
{
    const found: string[] = [];

    for (const entry of await readdir(folder, { withFileTypes: true, recursive: true }).catch(() => []))
    {
        if (entry.isFile() && textureExtensions.includes(path.extname(entry.name).toLowerCase()))
            found.push(path.join(entry.parentPath, entry.name));
    }

    return found.sort();
}