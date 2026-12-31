import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { configuredCompiler, isSameCompiler, visualStudioEnvironment, withVariable } from "../build/Toolset.js";
import type { MachineEnvironment } from "./Environment.js";

//The programs Roux builds for itself. PlatformBridge, which lists the installed fonts, and FontCartographer, which bakes
//the bitmap fonts, and Polygonomicon, which converts models for consoles. Each is built the first time it's needed and again when its sources change

//The tools Setup chose (CMake, Ninja, the compiler, which is the Visual Studio folder on Windows, and VCPKG_ROOT for a
//program that needs it), or why they're missing
export type ChosenTools = () => Promise<{ paths: Record<string, string>; problems: string[] }>;

export interface RouxProgram
{
    name: string;
    does: string; //"lists the installed fonts" as the notes and problems say it
    purpose: string; //"to list the installed fonts"
    sources: string | undefined; //undefined when they aren't there. The program built before is then used as it is
    buildFolder: string;
    stamp: (sources: string) => string; //changes with the sources
    configureArguments: readonly string[];
}

const stampName = "Roux.sources";

//The built program's path, or why there's none.
export async function rouxProgram(environment: MachineEnvironment, tools: ChosenTools, progress: (text: string) => void, program: RouxProgram): Promise<string | { problem: string }>
{
    const { name, does, purpose, sources, buildFolder } = program;
    const file = path.join(buildFolder, "win32" === environment.platform ? name + ".exe" : name);

    if (!sources)
        return existsSync(file) ? file : { problem: name + "'s sources aren't there, so Roux has nothing " + purpose + " with." };

    const stamp = program.stamp(sources);

    if (existsSync(file) && stamp === await readFile(path.join(buildFolder, stampName), "utf8").catch(() => ""))
        return file;

    const building = existsSync(file) ? name + "'s sources changed, so Roux builds it again " + purpose : "Roux builds " + name + " " + purpose + ", the first time only";
    progress(building + ": finding the compiler…");
    const { paths, problems } = await tools();
    const [cmake, ninja, compiler] = [paths.CMake, paths.Ninja, paths.Compiler];

    if (!cmake || !ninja || !compiler || 0 < problems.length)
        return { problem: name + " " + does + ", but it can't be built: " + problems.join("; ") };

    let variables: NodeJS.ProcessEnv = environment.variables;

    if ("win32" === environment.platform)
    {
        const studio = await visualStudioEnvironment(compiler);

        if (!studio)
            return { problem: "vcvars64.bat of " + compiler + " failed, so " + name + " can't be built " + purpose + "." };

        variables = studio;
    }
    else
    {
        variables = withVariable(variables, "CXX", compiler, environment.platform);
    }

    //After vcvars64, which names Visual Studio's own vcpkg
    if (paths.VCPKG_ROOT)
        variables = withVariable(variables, "VCPKG_ROOT", paths.VCPKG_ROOT, environment.platform);

    variables = withVariable(variables, "VSLANG", "1033", environment.platform);

    //A build folder configured from other sources or with another compiler can't be reused
    const cache = await readFile(path.join(buildFolder, "CMakeCache.txt"), "utf8").catch(() => "");
    const home = /^CMAKE_HOME_DIRECTORY:INTERNAL=(.+)$/m.exec(cache)?.[1]?.trim();
    const configured = await configuredCompiler(buildFolder);

    if ((home && path.resolve(home) !== path.resolve(sources)) || (configured && !isSameCompiler(configured, compiler, environment)))
        await rm(buildFolder, { recursive: true, force: true });

    await mkdir(buildFolder, { recursive: true });
    const slashes = (text: string) => text.split(path.sep).join("/");
    progress(building + ": configuring…");
    const configure = await runTool(cmake, ["-S", sources, "-B", buildFolder, "-G", "Ninja", "-DCMAKE_MAKE_PROGRAM=" + slashes(ninja), "-DCMAKE_BUILD_TYPE=Release", ...program.configureArguments], variables);

    if (0 !== configure.code)
        return { problem: name + ", which " + does + ", didn't configure: " + lastLines(configure.output) };

    //Ninja's "[12/40] Building CXX object …" as the note's count.
    progress(building + ": compiling…");
    const build = await runTool(cmake, ["--build", buildFolder], variables, chunk =>
    {
        const steps = [...chunk.matchAll(/\[(\d+)\/(\d+)\]/g)].pop();

        if (steps)
            progress(building + ": compiling, step " + steps[1] + " of " + steps[2] + "…");
    });

    if (0 !== build.code || !existsSync(file))
        return { problem: name + ", which " + does + ", didn't build: " + lastLines(build.output) };

    await writeFile(path.join(buildFolder, stampName), stamp);
    return file;
}

//onOutput: each piece of standard output as it arrives. output holds both streams, errors only standard error
export function runTool(file: string, args: string[], environment: NodeJS.ProcessEnv, onOutput: (chunk: string) => void = () => undefined): Promise<{ code: number; output: string; errors: string }>
{
    return new Promise(resolve =>
    {
        const child = spawn(file, args, { env: environment, windowsHide: true });
        let output = "";
        let errors = "";
        child.stdin.end();
        child.stdout.setEncoding("utf8").on("data", chunk =>
        {
            output += chunk;
            onOutput(chunk);
        });
        child.stderr.setEncoding("utf8").on("data", chunk =>
        {
            output += chunk;
            errors += chunk;
        });
        child.on("error", error => resolve({ code: -1, output: error.message, errors: error.message }));
        child.on("close", code => resolve({ code: code ?? -1, output: output, errors: errors }));
    });
}

//The compiler's errors, which ninja's other steps can push far up. Without any, how the output ends
export function lastLines(output: string): string
{
    const lines = output.trim().split(/\r?\n/);
    const errors = lines.filter(line => /\berror(?: \w+)?:/i.test(line));
    return (0 < errors.length ? errors.slice(0, 6) : lines.slice(-6)).join("\n");
}
