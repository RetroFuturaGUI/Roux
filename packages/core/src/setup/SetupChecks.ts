import type { CheckPlace, CheckResult, Events, PlatformSettings } from "@retrofuturagui/roux-protocol";
import { InvalidParamsError } from "../JsonRpcServer.js";
import { hostPlatform } from "../project/Catalog.js";
import { androidVersionsFile, checkAndroidBinding } from "./AndroidBinding.js";
import { checkAndroidSdk } from "./AndroidSdk.js";
import { findCMake } from "./CMake.js";
import { findCompiler } from "./Compiler.js";
import { checkDevkitPpc, checkLibogc, checkLibogcToolchain, checkPowerPcDebugger, findDevkitPro, libogcConsoles } from "./DevkitPro.js";
import { findDolphin } from "./Dolphin.js";
import type { MachineEnvironment } from "./Environment.js";
import { FixList, type Check, type FixRun } from "./Fixes.js";
import type { FixOutcome, FixRunner } from "./FixRunner.js";
import { checkSubmodules, findGit } from "./Git.js";
import { isChoosable, type MachineSettings } from "./Machine.js";
import { findClang } from "./Clang.js";
import { findClangd } from "./Clangd.js";
import { findNinja } from "./Ninja.js";
import { checkPrebuiltPlatformBridge } from "./PlatformBridgeLibrary.js";
import { checkOtherPlatformToolchain, checkToolchain } from "./Toolchains.js";
import { fileKey } from "./Tool.js";
import { checkFfmpegLicensing, checkPorts, checkVcpkgTool, findVcpkg, hostTriplet, readVcpkgStatus, requiredPorts } from "./Vcpkg.js";

//One of the project's platforms, with its block of Project.bechaml
export interface PlatformContext
{
    name: string;
    settings?: PlatformSettings;
}

//What the checks need from the project. Without a project, RetroFuturaGUI's own needs on this computer's platform
export interface SetupContext
{
    projectFolder?: string;
    requiredCMakeVersion: string;
    hasTrackerModules: boolean;
    platforms: PlatformContext[]; //the project's platforms in its order; this computer's alone without a project
}

//The desktop platforms, which build here when they're this computer's and elsewhere for now when they aren't
const desktopPlatforms = ["Windows", "Linux", "macOS"];

//The vcpkg triplets Android builds for: the emulator's and phones'
const androidTriplets = ["x64-android", "arm64-android"];

//Gets the check of another row of the same run, or its last check when it didn't run this time
type Lookup = (component: string) => Promise<Check>;

//A row of the Setup tab: where it goes, and what checks it
interface Row extends CheckPlace
{
    task: (get: Lookup) => Promise<Check>;
}

type Emit = <E extends "setup.checkStarted" | "setup.checkFinished">(event: E, params: Events[E]) => void;

//Runs the Setup checks, saves chosen installations and runs fixes. It keeps the last check of every component, so a fix
//runs only what that check offered and a choice is only one of the installations it found
export class SetupChecks
{
    private readonly _environment: MachineEnvironment;
    private readonly _machine: MachineSettings;
    private readonly _runner: FixRunner;
    private readonly _emit: Emit;
    private readonly _last = new Map<string, Check>();
    //Fixes that ran, by component, so one that waits for another (Install after its dry run) can run
    private readonly _ranFixes = new Map<string, Set<string>>();
    //The rows of the last run, for the checks a choice reruns along with it
    private _rows: Row[] = [];

    constructor(environment: MachineEnvironment, machine: MachineSettings, runner: FixRunner, emit: Emit)
    {
        this._environment = environment;
        this._machine = machine;
        this._runner = runner;
        this._emit = emit;
    }

    //Runs the given checks (all by default), the others answered from the last run. Each result goes out as an event as
    //soon as it's there, since some checks take seconds. The rows come in the tab's order: this computer's tools, then a
    //section for each of the project's platforms
    async run(context: SetupContext, only?: readonly string[]): Promise<CheckResult[]>
    {
        const choices = await this._machine.choices();
        const rows = this.layout(context, choices);
        const wanted = only ?? rows.map(row => row.component);
        const tasks = new Map<string, Promise<Check>>();
        this._rows = rows;

        const get: Lookup = component => tasks.get(component) ?? Promise.resolve(this._last.get(component) ?? failed({ component: component }, new Error("not run")));

        for (const row of rows)
        {
            if (wanted.includes(row.component))
                this._emit("setup.checkStarted", place(row));
        }

        for (const row of rows)
        {
            const last = this._last.get(row.component);

            const promise = !wanted.includes(row.component) && last ? Promise.resolve(last) : row.task(get).catch(error => failed(row, error)).then(check =>
            {
                const placed = atPlace(check, row);
                this._last.set(row.component, placed);
                this._ranFixes.delete(row.component);
                this._emit("setup.checkFinished", placed.result);
                return placed;
            });

            tasks.set(row.component, promise);
        }

        const checks = await Promise.all(rows.map(row => tasks.get(row.component) ?? Promise.resolve(failed(row, new Error("not run")))));
        return checks.map(check => check.result);
    }

    //The tab's rows. This computer's tools. What every platform's build runs on. Then each platform's own: its compiler,
    //vcpkg's ports for its triplets, PlatformBridge, its SDK, and what its language needs, each checked and installed on
    //its own. A desktop platform other than this computer's builds there for now. PlatformBridge's prebuilt library is
    //what building it from here (cross-compiling) will link, so its row tells whether that library is up to date
    private layout(context: SetupContext, choices: Record<string, string>): Row[]
    {
        const env = this._environment;
        const host = hostPlatform(env.platform);
        let vcpkgStatus: Promise<Map<string, boolean> | undefined> | undefined;

        //vcpkg's installed ports, read once a run, after VCPKG_ROOT's check
        const status = (get: Lookup) =>
        {
            vcpkgStatus ??= get("VCPKG_ROOT").then(chosenPath).then(folder => folder ? readVcpkgStatus(folder) : undefined).catch(() => undefined);
            return vcpkgStatus;
        };

        const root = async (get: Lookup) => chosenPath(await get("VCPKG_ROOT"));
        const devkitPro = async (get: Lookup) => chosenPath(await get("devkitPro"));

        const rows: Row[] =
        [
            { component: "Git", task: () => findGit(env, choices.Git) },
            { component: "Submodules", task: async get => checkSubmodules(chosenPath(await get("Git")), context.projectFolder) },
            { component: "CMake", task: () => findCMake(env, context.requiredCMakeVersion, choices.CMake) },
            { component: "Ninja", task: () => findNinja(env, choices.Ninja) },
            { component: "VCPKG_ROOT", task: () => findVcpkg(env, choices.VCPKG_ROOT) },
            { component: "vcpkg tool", task: async get => checkVcpkgTool(env, await root(get)) },
            { component: "Node", task: async () => new FixList().check({ component: "Node", status: "ok", detail: "runs Roux", installations: [{ version: process.versions.node, path: process.execPath, source: "Node", isOnPath: false }], chosenIndex: 0 }) },
            { component: "Clang", optional: "plain", task: () => findClang(env, choices.Clang) },
            { component: "clangd", optional: "recommended", task: () => findClangd(env) }
        ];

        for (const platform of context.platforms)
        {
            const name = platform.name;
            const settings = platform.settings;
            const libogcConsole = libogcConsoles[name];
            const note = "Android" === name ? "from this computer, for the emulator and phones" : name === host ? "this computer" : desktopPlatforms.includes(name) ? "built on " + name + " for now" : libogcConsole ? "from this computer with devkitPro, run in Dolphin" : "";
            const row = (rowName: string, task: Row["task"], component = name + "/" + rowName): Row => ({ component: component, section: name, ...(note ? { sectionNote: note } : {}), name: rowName, task: task });

            if ("Android" === name)
            {
                rows.push(row("SDK", async () => checkAndroidSdk(env, context.projectFolder ? androidVersionsFile(context.projectFolder) : "")));

                for (const triplet of androidTriplets)
                    rows.push(row("Ports · " + triplet, async get => checkPorts(env, await root(get), await status(get), triplet, requiredPorts(context.hasTrackerModules, "Android")), name + "/Ports/" + triplet));

                rows.push(row("FFmpeg licensing", async get => combinedFfmpegLicensing(await status(get), androidTriplets)));
                rows.push(row("PlatformBridge", async () => skippedCheck("built from its sources for Android with every build", "ok")));
                rows.push(row("Language", () => context.projectFolder ? checkAndroidBinding(env, { language: settings?.language ?? "C++", projectFolder: context.projectFolder }) : Promise.resolve(skippedCheck("needs a project"))));
                continue;
            }

            //devkitPro and Dolphin keep their names, as Compiler does: Machine.bechaml knows them by it, and the Wii will share them
            if (libogcConsole)
            {
                rows.push(row("devkitPro", async () => findDevkitPro(env, choices.devkitPro), "devkitPro"));
                rows.push(row("devkitPPC", async get => checkDevkitPpc(env, await devkitPro(get), libogcConsole)));
                rows.push(row("libogc", async get => checkLibogc(env, await devkitPro(get), libogcConsole)));
                rows.push(row("Toolchain", async get => checkLibogcToolchain(env, await devkitPro(get), libogcConsole)));
                rows.push({ ...row("Debugger", async get => checkPowerPcDebugger(env, await devkitPro(get))), optional: "plain" });
                rows.push({ ...row("Dolphin", () => findDolphin(env, choices.Dolphin), "Dolphin"), optional: "recommended" });
                continue;
            }

            if (!desktopPlatforms.includes(name))
            {
                rows.push(row("Platform", async () => skippedCheck("Roux doesn't build for " + name + " yet")));
                continue;
            }

            if (name === host)
            {
                const triplet = hostTriplet(env);

                //"Compiler" keeps its name: the build and Machine.bechaml know this computer's compiler by it
                rows.push(row("Compiler", () => findCompiler(env, choices.Compiler, settings?.compiler), "Compiler"));
                rows.push(row("Ports · " + triplet, async get => checkPorts(env, await root(get), await status(get), triplet, requiredPorts(context.hasTrackerModules, name)), name + "/Ports/" + triplet));
                rows.push(row("FFmpeg licensing", async get => checkFfmpegLicensing(await status(get), triplet)));
                rows.push(row("PlatformBridge", async () => skippedCheck("built from its sources with every build, which refreshes its prebuilt library in libs/", "ok")));
                rows.push(row("Language", () => checkToolchain(env, settings)));
                continue;
            }

            rows.push(row("Compiler", async () => skippedCheck(name + " builds on " + name + " for now: building it from " + host + " (cross-compiling) comes later")));
            rows.push(row("Ports", async () => skippedCheck("vcpkg builds the ports for " + name + " on " + name)));
            rows.push(row("PlatformBridge", async () => checkPrebuiltPlatformBridge(context.projectFolder, name)));
            rows.push(row("Language", () => checkOtherPlatformToolchain(env, name, settings)));
        }

        return rows;
    }

    //The installation each of the components chose, running the checks first when they haven't run yet. A component
    //whose check found nothing usable isn't in paths. Problems says why, in the check's own words
    async chosenTools(context: SetupContext, wanted: readonly string[]): Promise<{ paths: Record<string, string>; problems: string[] }>
    {
        if (wanted.some(component => !this._last.has(component)))
            await this.run(context);

        const paths: Record<string, string> = {};
        const problems: string[] = [];

        for (const component of wanted)
        {
            const check = this._last.get(component);
            const chosen = check ? chosenPath(check) : undefined;

            if (chosen)
                paths[component] = chosen;
            else
                problems.push(component + ": " + (check?.result.detail || "not found") + " (see Setup)");
        }

        return { paths: paths, problems: problems };
    }

    //Saves the choice and checks the component again, with what depends on it
    async choose(component: string, chosen: string, context: SetupContext): Promise<CheckResult>
    {
        const last = this._last.get(component);

        if (!isChoosable(component) || !last)
            throw new InvalidParamsError(component + " has no installations to choose from.");

        if (!last.result.installations.some(installation => fileKey(installation.path) === fileKey(chosen)))
            throw new InvalidParamsError(chosen + " isn't one of the " + component + " installations found.");

        const message = await this._machine.choose(component, chosen);

        if (message)
            throw new Error(message);

        const results = await this.run(context, [component, ...this.dependents(component)]);
        return results.find(result => component === result.component) ?? last.result;
    }

    //A terminal or environment fix is followed by all checks again, so what it changed shows at once
    async runFix(component: string, fixId: string, context: SetupContext): Promise<FixOutcome>
    {
        const check = this._last.get(component);
        const run = check?.runs.get(fixId);
        const fix = check?.result.fixes.find(entry => fixId === entry.id);

        if (!check || !run || !fix)
            throw new InvalidParamsError(component + " offers no fix " + fixId + ".");

        const ran = this._ranFixes.get(component) ?? new Set<string>();

        if (fix.after && !ran.has(fix.after))
        {
            const first = check.result.fixes.find(entry => fix.after === entry.id);
            return { isDone: false, output: (first?.label ?? "The fix before it") + " has to run first." };
        }

        const outcome = await this.execute(run, fix.label + " " + component.replace(/\//g, " "));
        ran.add(fixId);
        this._ranFixes.set(component, ran);

        if ("terminal" === run.kind || "environment" === run.kind)
            await this.run(context);

        return outcome;
    }

    //Checks that read what another check chose, rerun along with it. Git's submodules, what vcpkg has installed, and
    //what's in the chosen devkitPro
    private dependents(component: string): string[]
    {
        if ("Git" === component)
            return ["Submodules"];

        if ("devkitPro" === component)
            return this._rows.filter(row => row.section && row.section in libogcConsoles && "devkitPro" !== row.component && "Dolphin" !== row.component).map(row => row.component);

        if ("VCPKG_ROOT" === component)
            return this._rows.map(row => row.component).filter(row => "vcpkg tool" === row || row.includes("/Ports/") || row.endsWith("/FFmpeg licensing"));

        return [];
    }

    private execute(run: FixRun, title: string): Promise<FixOutcome>
    {
        switch (run.kind)
        {
            case "terminal":
                return this._runner.terminal(run.commandLine, run.cwd, "Roux: " + title, run.variables);
            case "capture":
                return this._runner.capture(run.file, run.args, run.cwd, run.variables);
            case "environment":
                return this._runner.setEnvironment(run.name, run.value);
            case "link":
                return Promise.resolve({ isDone: true, output: run.url });
        }
    }
}

//The installation a check chose, unless it found nothing usable
function chosenPath(check: Check): string | undefined
{
    return "error" === check.result.status ? undefined : check.result.installations[check.result.chosenIndex]?.path;
}

function failed(row: CheckPlace, error: unknown): Check
{
    return atPlace(new FixList().check({ component: row.component, status: "error", detail: "the check failed: " + (error instanceof Error ? error.message : String(error)), installations: [], chosenIndex: -1 }), row);
}

//A row nothing has to be checked for, with why. Not needed, or done by the build itself
function skippedCheck(detail: string, status: "ok" | "skipped" = "skipped"): Check
{
    return new FixList().check({ component: "", status: status, detail: detail, installations: [], chosenIndex: -1 });
}

//The row's place, without its task
function place(row: CheckPlace): CheckPlace
{
    return { component: row.component, ...(row.section ? { section: row.section } : {}), ...(row.sectionNote ? { sectionNote: row.sectionNote } : {}), ...(row.name ? { name: row.name } : {}), ...(row.optional ? { optional: row.optional } : {}) };
}

//The check as its row shows it: its id, section and name, whatever the check called itself
function atPlace(check: Check, row: CheckPlace): Check
{
    return { result: { ...check.result, ...place(row) }, runs: check.runs };
}

//vcpkg's ffmpeg for several triplets: fine when it is for each, else what the first that isn't says
function combinedFfmpegLicensing(status: Map<string, boolean> | undefined, triplets: readonly string[]): Check
{
    const checks = triplets.map(triplet => checkFfmpegLicensing(status, triplet));
    const failing = checks.find(check => "error" === check.result.status);

    if (failing)
        return failing;

    if (checks.every(check => "skipped" === check.result.status))
        return checks[0] ?? skippedCheck("needs vcpkg");

    return new FixList().check({ component: "", status: "ok", detail: checks.map((check, index) => triplets[index] + ": " + check.result.detail).join("; "), installations: [], chosenIndex: -1 });
}