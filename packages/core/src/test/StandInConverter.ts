//Stands in for Polygonomicon, so the tests need no compiler. It reads as much of an OBJ as they use
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ModelConverter } from "../models/Polygonomicon.js";

export const standInConverter: ModelConverter = async source =>
{
    const folder = path.dirname(source);
    const named = (text: string, keyword: string) => text.split(/\r?\n/).filter(line => line.startsWith(keyword + " ")).map(line => line.slice(keyword.length + 1));
    const text = readFileSync(source, "utf8");

    if (0 === named(text, "f").length)
        return { problem: "The model has no triangles.", isProgramMissing: false };

    const files = named(text, "mtllib").map(name => path.join(folder, name)).filter(file => existsSync(file));
    const materials = files.map(file => readFileSync(file, "utf8")).join("\n");
    const pictures = named(materials, "map_Kd");
    const isThere = (name: string) => existsSync(path.join(folder, name));
    return { bytes: Buffer.from("PLGN" + text + materials), files: files, pictures: pictures.filter(isThere), missingPictures: pictures.filter(name => !isThere(name)) };
};