#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import path from "node:path";
import { buildDepotPackage, buildDiscImage, Core, currentEnvironment, findClang, findProjectFolder, generateProject, makesDepotPackage, makesDiscImage, makeSchema, parseBechaml, projectFileName, readProject, schemaPath, type DiscBuild } from "@retrofuturagui/roux-core";
import type { ProjectValues } from "@retrofuturagui/roux-protocol";
import { checkPaths } from "./Check.js";
import { ServeHost } from "./ServeHost.js";

const usage = `Usage: roux <command>

Commands:
  serve [--project <folder>] [--port <number>] [--no-open] [--vscode]
                                        Opens Roux in the browser, on this computer only. The project is the
                                        nearest folder up with a Project.bechaml, else with a CMakeLists.txt.
                                        --vscode: for VS Code's Simple Browser instead, to try Roux without the extension
  core --stdio [--project <folder>]      The core alone, for an IDE plugin: one JSON-RPC message per line on stdin, its
                                        answers and events, one per line, on stdout
  check [<file or folder>...]           Reports the errors in .bechaml files (in the current folder when none is named)
  generate [--project <folder>]         Writes source/generated/ and Roux's regions in CMakeLists.txt from Project.bechaml
                                        and the .bechaml files: the project's and RetroFuturaGUI's (its prefabs and styles,
                                        into source/generated/RetroFuturaGUI/, as Roux never writes into the library)
  schema [--project <folder>] [--build <folder>]
                                        Writes source/generated/RetroFuturaGUI/Schema.json from RetroFuturaGUI's headers
                                        through Clang, with the flags of a configured build (the newest under build/ when
                                        none is named)
  disc [--project <folder>] [--build <folder>]
                                        Puts a built GameCube program on its disc image, <Name>.iso beside the .dol, for
                                        builds made without Roux (the newest under build/ when none is named)
  package [--project <folder>] [--build <folder>]
                                        Makes the Dolphin Depot package of a built GameCube program, the folder DolphinDepot
                                        beside the .dol, as disc does an image
  build                                 Generate, configure and build (not built yet)
  run                                   Build, then start the program (not built yet)`;

async function main(args: string[]): Promise<number>
{
    const [command, ...options] = args;

    switch (command)
    {
        case "serve":
            return serve(options);
        case "core":
            return coreOverStdio(options);
        case "check":
            return check(options);
        case "generate":
            return generate(options);
        case "schema":
            return schema(options);
        case "disc":
            return disc(options);
        case "package":
            return storePackage(options);
        case "build":
        case "run":
            console.error("roux " + command + " isn't built yet.");
            return 1;
        case undefined:
        case "help":
        case "--help":
            console.log(usage);
            return 0;
        default:
            console.error("Unknown command " + command + ".\n\n" + usage);
            return 1;
    }
}

//An IDE plugin that can't load Node code, such as JetBrains', starts the core this way. Every line on stdin is one JSON-RPC
//message; every answer and event goes to stdout as one line. Diagnostics go to stderr, so stdout carries only messages.
async function coreOverStdio(options: string[]): Promise<number>
{
    let projectFolder: string | undefined;
    let isStdio = false;

    for (let index = 0; options.length > index; ++index)
    {
        if ("--stdio" === options[index])
            isStdio = true;
        else if ("--project" === options[index])
            projectFolder = options[++index];
        else
        {
            console.error("Unknown option " + options[index] + ".\n\n" + usage);
            return 1;
        }
    }

    if (!isStdio)
    {
        console.error("roux core needs --stdio, the only way it talks so far.");
        return 1;
    }

    const folder = await findProjectFolder(projectFolder ?? process.cwd());
    const core = new Core(undefined, { projectFolder: folder });
    const write = (message: unknown) => process.stdout.write(JSON.stringify(message) + "\n");
    core.server.addEventSink(write);

    const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });

    for await (const line of lines)
    {
        if ("" === line.trim())
            continue;

        //Each request is answered when it ends; a long one, such as a build, doesn't hold up the others.
        void core.server.handleText(line).then(answer =>
        {
            if (answer)
                write(answer);
        });
    }

    core.close();
    return 0;
}

async function serve(options: string[]): Promise<number>
{
    let port = 0;
    let shouldOpen = true;
    let isForVSCode = false;
    let projectFolder: string | undefined;

    for (let index = 0; options.length > index; ++index)
    {
        const option = options[index];

        if ("--no-open" === option)
        {
            shouldOpen = false;
            continue;
        }

        //Simple Browser is opened from VS Code, so no other browser is
        if ("--vscode" === option)
        {
            isForVSCode = true;
            shouldOpen = false;
            continue;
        }

        if ("--project" === option)
        {
            projectFolder = options[++index];

            if (!projectFolder)
            {
                console.error("--project needs a folder.");
                return 1;
            }

            continue;
        }

        if ("--port" === option)
        {
            port = Number.parseInt(options[++index] ?? "", 10);

            if (!Number.isInteger(port) || 0 > port || 65535 < port)
            {
                console.error("--port needs a number from 0 to 65535.");
                return 1;
            }

            continue;
        }

        console.error("Unknown option " + option + ".\n\n" + usage);
        return 1;
    }

    const folder = await findProjectFolder(projectFolder ?? process.cwd());
    const core = new Core(undefined, { projectFolder: folder });
    const host = new ServeHost(core, { uiDirectory: uiDirectory(), port: port, forVSCode: isForVSCode });
    const url = await host.start();

    console.log("Roux is running at " + url);
    console.log("Project: " + folder);
    console.log("Only this computer can reach it. Ctrl+C stops it.");

    if (isForVSCode)
        console.log("In VS Code: Ctrl+Shift+P (Cmd+Shift+P on macOS), \"Simple Browser: Show\", then paste the address above.");

    if (shouldOpen)
        openInBrowser(url);

    await new Promise<void>(resolve =>
    {
        process.once("SIGINT", () => resolve());
        process.once("SIGTERM", () => resolve());
    });

    await host.stop();
    core.close();
    return 0;
}

async function generate(options: string[]): Promise<number>
{
    let projectFolder: string | undefined;

    for (let index = 0; options.length > index; ++index)
    {
        if ("--project" !== options[index] || !options[index + 1])
        {
            console.error("--project <folder> is the only option.\n\n" + usage);
            return 1;
        }

        projectFolder = options[++index];
    }

    const folder = await findProjectFolder(projectFolder ?? process.cwd());
    //Only a store's package has its fonts looked up, and only a console its models converted
    let core: Core | undefined;
    const openCore = () => core ??= new Core(currentEnvironment(), { projectFolder: folder });
    const result = await generateProject(folder, font => openCore().sourceLicense(font), (source, root) => openCore().modelConverter(text => console.log(text))(source, root));
    core?.close();
    const relative = (file: string) => path.relative(process.cwd(), file) || file;

    if (!result.hasProject)
    {
        console.error("There's no Project.bechaml in " + folder + ", so there's nothing to generate.");
        return 1;
    }

    for (const problem of result.problems)
        console.log(relative(problem.file) + ":" + problem.line + ":" + problem.column + ": " + problem.severity + ": " + problem.message);

    for (const file of result.written)
        console.log("Wrote " + relative(file) + ".");

    for (const file of result.removed)
        console.log("Removed " + relative(file) + ".");

    const failed = result.problems.some(problem => "error" === problem.severity);

    if (!failed && 0 === result.written.length + result.removed.length)
        console.log("Everything is up to date.");

    return failed ? 1 : 0;
}

//--project <folder> and --build <folder>, which schema, disc and package take. undefined when anything else is there
function projectAndBuild(command: string, options: string[]): { projectFolder?: string; buildFolder?: string } | undefined
{
    const folders: { projectFolder?: string; buildFolder?: string } = {};

    for (let index = 0; options.length > index; index += 2)
    {
        const option = options[index];
        const value = options[index + 1];

        if (("--project" !== option && "--build" !== option) || !value)
        {
            console.error(command + " takes --project <folder> and --build <folder>.\n\n" + usage);
            return undefined;
        }

        folders["--project" === option ? "projectFolder" : "buildFolder"] = value;
    }

    return folders;
}

async function schema(options: string[]): Promise<number>
{
    const folders = projectAndBuild("schema", options);

    if (!folders)
        return 1;

    const { projectFolder, buildFolder } = folders;
    const folder = await findProjectFolder(projectFolder ?? process.cwd());
    const compileCommandsFile = buildFolder ? path.join(path.resolve(buildFolder), "compile_commands.json") : await newestBuildFile(path.join(folder, "build"), "compile_commands.json");

    if (!compileCommandsFile)
    {
        console.error("No configured build under " + path.join(folder, "build") + ": configure one first, or name it with --build.");
        return 1;
    }

    const clang = (await findClang(currentEnvironment())).result;
    const chosen = clang.installations[clang.chosenIndex];

    if (!chosen)
    {
        console.error("Clang wasn't found: install LLVM (winget install LLVM.LLVM).");
        return 1;
    }

    const result = await makeSchema({ libraryFolder: path.join(folder, "RetroFuturaGUI"), file: path.join(folder, ...schemaPath.split("/")), compileCommandsFile: compileCommandsFile, clang: chosen.path });

    if (result.error)
    {
        console.error(result.error);
        return 1;
    }

    for (const problem of result.problems)
        console.log("warning: " + problem);

    const relative = path.relative(process.cwd(), result.file) || result.file;
    console.log((result.isWritten ? "Wrote " : "Up to date: ") + relative + " (" + result.classCount + " classes, " + result.enumCount + " enums), with Clang " + chosen.version + " and " + path.relative(process.cwd(), compileCommandsFile) + ".");
    return 0;
}

interface BuiltProject
{
    readonly folder: string;
    readonly buildFolder: string;
    readonly values: ProjectValues;
}

//The project and its build that disc or package takes, the newest when none is named. undefined after saying what's wrong
async function builtProject(command: string, options: string[], platform: string, output: string, what: string, isMade: (values: ProjectValues, platform: string) => boolean): Promise<BuiltProject | undefined>
{
    const folders = projectAndBuild(command, options);

    if (!folders)
        return undefined;

    const folder = await findProjectFolder(folders.projectFolder ?? process.cwd());
    const projectFile = path.join(folder, projectFileName);
    const text = await readFile(projectFile, "utf8").catch(() => undefined);

    if (undefined === text)
    {
        console.error("There's no " + projectFileName + " in " + folder + ".");
        return undefined;
    }

    const document = parseBechaml(text);
    const { values, problems } = readProject(document);

    if (0 < document.diagnostics.length + problems.length)
    {
        console.error(projectFileName + " has errors: roux generate lists them.");
        return undefined;
    }

    if (!isMade(values, platform))
    {
        console.error(projectFileName + " doesn't ask for " + what + ": set <Output> to \"" + output + "\" in <" + platform + ">.");
        return undefined;
    }

    const program = await newestBuildFile(path.join(folder, "build"), values.name + ".dol");
    const buildFolder = folders.buildFolder ? path.resolve(folders.buildFolder) : program ? path.dirname(program) : undefined;

    if (!buildFolder)
    {
        console.error("No build under " + path.join(folder, "build") + " has a " + values.name + ".dol: build the project first, or name its folder with --build.");
        return undefined;
    }

    return { folder: folder, buildFolder: buildFolder, values: values };
}

//What's to say about a disc or package. false when it couldn't be made
function reportMade(result: Pick<DiscBuild, "notes" | "problem">): boolean
{
    for (const note of result.notes.filter(candidate => "note" !== candidate.severity))
        console.log(note.severity + ": " + note.text);

    if (result.problem)
        console.error(result.problem);

    return "" === result.problem;
}

async function disc(options: string[]): Promise<number>
{
    const platform = "GameCube";
    const project = await builtProject("disc", options, platform, "DiscImage", "a disc image", makesDiscImage);

    if (!project)
        return 1;

    const result = await buildDiscImage(project.folder, project.buildFolder, project.values, platform);

    if (!reportMade(result))
        return 1;

    console.log((result.isWritten ? "Wrote " : "Up to date: ") + (path.relative(process.cwd(), result.file) || result.file) + ".");
    return 0;
}

async function storePackage(options: string[]): Promise<number>
{
    const platform = "GameCube";
    const project = await builtProject("package", options, platform, "DolphinDepot", "a Dolphin Depot package", makesDepotPackage);

    if (!project)
        return 1;

    const core = new Core(currentEnvironment(), { projectFolder: project.folder });
    const result = await buildDepotPackage(project.folder, project.buildFolder, project.values, platform, font => core.sourceLicense(font));
    core.close();

    if (!reportMade(result))
        return 1;

    const relative = (name: string) => path.relative(process.cwd(), path.join(result.folder, name)) || result.folder;

    for (const name of result.written)
        console.log("Wrote " + relative(name) + ".");

    for (const name of result.removed)
        console.log("Removed " + relative(name) + ".");

    if (0 === result.written.length + result.removed.length)
        console.log("Up to date: " + relative("") + ".");
    else
        console.log(result.nextStep);

    return 0;
}

//The file of that name in the build folder where it's the newest
async function newestBuildFile(buildRoot: string, name: string): Promise<string | undefined>
{
    let newest: { file: string; time: number } | undefined;

    for (const entry of await readdir(buildRoot, { withFileTypes: true }).catch(() => []))
    {
        const file = path.join(buildRoot, entry.name, name);
        const time = (await stat(file).catch(() => undefined))?.mtimeMs;

        if (entry.isDirectory() && undefined !== time && (!newest || newest.time < time))
            newest = { file: file, time: time };
    }

    return newest?.file;
}

async function check(paths: string[]): Promise<number>
{
    const report = await checkPaths(0 === paths.length ? ["."] : paths, process.cwd());

    for (const line of report.lines)
        console.log(line);

    const files = 1 === report.fileCount ? "1 file" : report.fileCount + " files";
    const errors = 0 === report.errorCount ? "no errors" : 1 === report.errorCount ? "1 error" : report.errorCount + " errors";
    console.log("Checked " + files + ": " + errors + ".");

    return 0 === report.errorCount ? 0 : 1;
}

//The UI's files, wherever npm put the package
function uiDirectory(): string
{
    const require = createRequire(import.meta.url);
    return path.join(path.dirname(require.resolve("@retrofuturagui/roux-ui/package.json")), "src");
}

function openInBrowser(url: string): void
{
    //start's first quoted argument is the window title, so an empty one comes before the address
    const [command, args]: [string, string[]] =
        "win32" === process.platform ? ["cmd", ["/c", "start", "", url]]
        : "darwin" === process.platform ? ["open", [url]]
        : ["xdg-open", [url]];

    const opener = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
    opener.on("error", () => console.log("Couldn't open a browser; open the address above yourself."));
    opener.unref();
}

process.exitCode = await main(process.argv.slice(2));
