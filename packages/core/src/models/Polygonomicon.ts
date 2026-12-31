//Polygonomicon as a program. It converts a model to a .plgn file, which a console's GPU draws from where it lies in memory
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { MachineEnvironment } from "../setup/Environment.js";
import { sourceHash } from "../setup/PlatformBridgeLibrary.js";
import { rouxProgram, runTool, type ChosenTools } from "../setup/RouxProgram.js";

//Starts every .plgn file
export const plgnMark = "PLGN";

//Where the project has it. RetroFuturaGUI reads the files with the same version of it that wrote them
export const polygonomiconFolder = "RetroFuturaGUI/Polygonomicon";

const vertexFormat = 2; //GX_VTXFMT2, which nothing else in RetroFuturaGUI uses

export interface PlgnModel
{
    readonly bytes: Buffer;
    readonly files: readonly string[]; //the material files it read (absolute)
    readonly pictures: readonly string[]; //the ones on the model, by their paths from its folder
    readonly missingPictures: readonly string[]; //as the model names them
}

export interface NoModel
{
    readonly problem: string;
    readonly isProgramMissing: boolean; //then no other model can be converted either
}

//Converts a model for GX. root: no material file or picture is looked for outside of this folder
export type ModelConverter = (source: string, root: string) => Promise<PlgnModel | NoModel>;

//progress: told what a conversion waits for, while the program is built
export type MakeModelConverter = (progress: (text: string) => void) => ModelConverter;

//Built into Roux's folder the first time a model is converted, and again when its sources change
export function polygonomicon(environment: MachineEnvironment, rouxFolder: string, projectFolder: string | undefined, tools: ChosenTools): MakeModelConverter
{
    const sources = projectFolder && path.join(projectFolder, ...polygonomiconFolder.split("/"));

    return progress => async (source, root) =>
    {
        //A log takes a line per stage, not one per compiled file.
        const program = await rouxProgram(environment, tools, text => { if (!/, step \d/.test(text)) progress(text); },
            {
                name: "Polygonomicon",
                does: "converts the models",
                purpose: "to convert models",
                sources: sources && 0 < polygonomiconSources(sources).length ? sources : undefined,
                buildFolder: path.join(rouxFolder, "Polygonomicon", "build"),
                stamp: stamp,
                configureArguments: ["-DPOLYGONOMICON_MODE=Full", "-DPOLYGONOMICON_BUILD_PROGRAM=ON", "-DPOLYGONOMICON_BUILD_TESTS=OFF"]
            });

        if ("string" !== typeof program)
            return { problem: program.problem, isProgramMissing: true };

        const folder = await mkdtemp(path.join(os.tmpdir(), "roux-model-"));

        try
        {
            const job = path.join(folder, "model.job");
            const output = path.join(folder, "model.plgn");
            await writeFile(job, ["Source " + source, "Root " + root, "Output " + output, "Target GX", "VertexFormat " + vertexFormat, ""].join("\n"));
            const run = await runTool(program, [job], environment.variables);

            if (0 !== run.code)
                return { problem: run.errors.trim() || "Polygonomicon ended with code " + run.code + ".", isProgramMissing: false };

            return { bytes: await readFile(output), ...readReport(run.output) };
        }
        finally
        {
            await rm(folder, { recursive: true, force: true });
        }
    };
}

//What the program prints. One thing the model uses per line, such as "Picture textures/wood.png"
export function readReport(output: string): Omit<PlgnModel, "bytes">
{
    const lines = output.split(/\r?\n/);
    const named = (kind: string) => lines.filter(line => line.startsWith(kind + " ")).map(line => line.slice(kind.length + 1));
    return { files: named("File").map(file => path.resolve(file)), pictures: named("Picture"), missingPictures: named("MissingPicture") };
}

//The files the program is built from, by their paths from its folder. None when it isn't there
export function polygonomiconSources(folder: string): string[]
{
    if (!existsSync(path.join(folder, "CMakeLists.txt")))
        return [];

    const files = ["Include", "Source"].filter(name => existsSync(path.join(folder, name))).flatMap(name => readdirSync(path.join(folder, name), { recursive: true, withFileTypes: true }))
        .filter(entry => entry.isFile()).map(entry => path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join("/")).sort();

    return 0 < files.length ? ["CMakeLists.txt", ...files] : [];
}

function stamp(sources: string): string
{
    const hash = createHash("sha256").update(path.resolve(sources));

    for (const file of polygonomiconSources(sources))
        hash.update(file + " " + sourceHash(path.join(sources, file)) + "\n");

    return hash.digest("hex");
}