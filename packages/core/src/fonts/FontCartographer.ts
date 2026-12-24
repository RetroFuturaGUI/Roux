import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { MachineEnvironment } from "../setup/Environment.js";
import { sourceHash } from "../setup/PlatformBridgeLibrary.js";
import { rouxProgram, runTool, type ChosenTools } from "../setup/RouxProgram.js";

//Bakes one bitmap font from a job file's text (FontCartographer/Source/JobFile.hpp). problem is "" when it worked
export type Bake = (job: string) => Promise<{ warnings: string[]; problem: string }>;

//FontCartographer as a program. Roux's submodule, or the one of the project's Roux when Roux itself runs from elsewhere
//(the VS Code extension). Built into build/Roux/, so it never gets in the way of a build of its own
export function fontCartographer(environment: MachineEnvironment, rouxFolder: string, projectFolder: string, tools: ChosenTools, progress: (text: string) => void): Bake
{
    const candidates = [path.join(rouxFolder, "FontCartographer"), path.join(projectFolder, "Roux", "FontCartographer")];

    return async job =>
    {
        const program = await rouxProgram(environment, tools, progress,
            {
                name: "FontCartographer",
                does: "bakes the bitmap fonts",
                purpose: "to bake bitmap fonts",
                sources: candidates.find(folder => existsSync(path.join(folder, "CMakeLists.txt")) && existsSync(path.join(folder, "Source", "Main.cpp"))),
                buildFolder: path.join(rouxFolder, "FontCartographer", "build", "Roux"),
                stamp: stamp,
                configureArguments: ["-DBUILD_MODE=exec"]
            });

        if ("string" !== typeof program)
            return { warnings: [], problem: program.problem };

        const folder = await mkdtemp(path.join(os.tmpdir(), "roux-font-"));

        try
        {
            const file = path.join(folder, "font.job");
            await writeFile(file, job);
            const run = await runTool(program, [file], environment.variables);

            if (0 !== run.code)
                return { warnings: [], problem: run.errors.trim() || "FontCartographer ended with code " + run.code + "." };

            return { warnings: run.output.split(/\r?\n/).filter(line => "" !== line.trim()), problem: "" };
        }
        finally
        {
            await rm(folder, { recursive: true, force: true });
        }
    };
}

//What the program is built from. Its folder, its CMakeLists.txt and every source
function stamp(sources: string): string
{
    const hash = createHash("sha256").update(path.resolve(sources));
    const files = readdirSync(path.join(sources, "Source"), { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name)).sort();

    for (const file of [path.join(sources, "CMakeLists.txt"), ...files])
        hash.update(path.relative(sources, file) + " " + sourceHash(file) + "\n");

    return hash.digest("hex");
}
