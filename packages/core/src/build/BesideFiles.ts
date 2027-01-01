//The files the build placed beside a console's program (RetroFuturaGUI/cmake/BesideAssets.cmake)
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { DiscFile } from "../disc/DiscImage.js";

//None when the program carries everything. problem. A file that should be there and isn't
export async function besideFiles(buildFolder: string, name: string): Promise<{ readonly files: readonly DiscFile[]; readonly problem: string }>
{
    const text = await readFile(path.join(buildFolder, name + "BesideFiles.txt"), "utf8").catch(() => "");
    const files: DiscFile[] = [];

    for (const entry of text.split(/\r?\n/).filter(Boolean))
    {
        const file = path.join(buildFolder, ...entry.split("/"));
        const found = await stat(file).catch(() => undefined);

        if (!found?.isFile())
            return { files: [], problem: "There's no " + entry + " in " + buildFolder + ", which belongs beside the program: build the project again." };

        files.push({ name: entry, contents: { file: file, size: found.size } });
    }

    return { files: files, problem: "" };
}
