import { closeSync, existsSync, fstatSync, openSync, readSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import path from "node:path";
import type { LibogcConsole } from "../setup/DevkitPro.js";

//What building for a console with libogc needs besides the tools. The toolchain file CMake gets and Dolphin's folder

//Dolphin's settings saves and log for one build folder, so the user's own Dolphin stays as it is. Clean removes it
const dolphinFolder = "dolphin-user";

//Writes the toolchain file CMake is configured with, and returns it. devkitPro's own refuses a Windows CMake and asks for
//the one in its MSYS2, whose paths neither Ninja nor the editor can read. It works with a Windows CMake all the same
export async function writeLibogcToolchain(buildFolder: string, devkitPro: string, console: LibogcConsole): Promise<string>
{
    const file = path.join(buildFolder, "RouxToolchain.cmake");
    const root = devkitPro.replace(/\\/g, "/");
    const lines =
    [
        "# Written by Roux on every Configure.",
        "# devkitPro's CMake files stop when CMake runs on Windows itself, so they're told it doesn't.",
        "set(ENV{DEVKITPRO} \"" + root + "\")",
        "set(ENV{DEVKITPPC} \"" + root + "/devkitPPC\")",
        "set(ROUX_HOST_WIN32 \"${CMAKE_HOST_WIN32}\")",
        "set(CMAKE_HOST_WIN32 FALSE)",
        "include(\"" + root + "/cmake/" + console.toolchainFile + "\")",
        "set(CMAKE_HOST_WIN32 \"${ROUX_HOST_WIN32}\")",
        ""
    ];

    await mkdir(buildFolder, { recursive: true });
    await writeFile(file, lines.join("\n"), "utf8");
    return file;
}

//Dolphin's arguments to run a program and close with it. Its log goes to a file, which holds what the program prints.
//debuggerPort: Dolphin waits there for a debugger before it starts the program. Its debug mode makes breakpoints work.+
//filesDisc: lies in the drive while a .elf runs
export async function dolphinArguments(buildFolder: string, program: string, debuggerPort?: number, filesDisc?: string): Promise<string[]>
{
    const user = path.join(buildFolder, dolphinFolder);
    const settings = path.join(user, "Config", "Dolphin.ini");

    //Written once, so what's changed in Dolphin later stays. Without it, Dolphin's first start asks about usage reports
    if (!existsSync(settings))
    {
        await mkdir(path.dirname(settings), { recursive: true });
        await writeFile(settings, "[Analytics]\nEnabled = False\nPermissionAsked = True\n[Interface]\nConfirmStop = False\n", "utf8");
    }

    //The last run's, or its lines would show again
    await rm(dolphinLogFile(buildFolder), { force: true });

    const isDebugging = undefined !== debuggerPort;
    const options =
    [
        "Logger.Options.WriteToFile=True",
        "Logger.Options.Verbosity=" + (isDebugging ? 4 : 1), //that Dolphin waits for the debugger is only told from 4 on
        "Logger.Logs.OSREPORT=True",
        ...(filesDisc ? ["Dolphin.Core.DefaultISO=" + filesDisc] : []),
        ...(isDebugging ? ["Logger.Logs.GDB_STUB=True", "Dolphin.Interface.DebugModeEnabled=True", "Dolphin.General.GDBPort=" + debuggerPort] : [])
    ];

    return ["-u", user, "-b", ...options.flatMap(option => ["-C", option]), "-e", program];
}

//In Dolphin's folder, so nobody takes it for the app's own disc and Clean removes it
export function filesDiscFile(buildFolder: string): string
{
    return path.join(buildFolder, dolphinFolder, "Files.iso");
}

export function dolphinLogFile(buildFolder: string): string
{
    return path.join(buildFolder, dolphinFolder, "Logs", "dolphin.log");
}

//A port nothing listens on now, for Dolphin to wait on
export function freePort(): Promise<number>
{
    return new Promise((resolve, reject) =>
    {
        const server = createServer();
        server.on("error", reject);
        server.listen(0, "127.0.0.1", () =>
        {
            const { port } = server.address() as AddressInfo;
            server.close(() => resolve(port));
        });
    });
}

//"47:38:117 Core\HW\EXI\EXI_DeviceIPL.cpp:307 N[OSREPORT]: Hello"
const dolphinLineExpression = /^\d+:\d+:\d+ .*?:\d+ [A-Z]\[([A-Za-z_]+)\]: (.*)$/;

//Follows Dolphin's log while it runs: hands on each line the program prints, and tells once when Dolphin waits for the debugger
export class DolphinLog
{
    private readonly _file: string;
    private readonly _onLine: (text: string) => void;
    private readonly _onWaiting: () => void;
    private _timer: NodeJS.Timeout | undefined;
    private _position = 0;
    private _rest: Buffer = Buffer.alloc(0);
    private _channel = "";
    private _isWaitingTold = false;

    constructor(file: string, onLine: (text: string) => void, onWaiting: () => void)
    {
        this._file = file;
        this._onLine = onLine;
        this._onWaiting = onWaiting;
    }

    start(): void
    {
        this._timer = setInterval(() => this.read(), 200);
    }

    //Reads what's left, once Dolphin closed
    stop(): void
    {
        clearInterval(this._timer);
        this.read();
    }

    private read(): void
    {
        const added = this.addedBytes();

        if (0 === added.length)
            return;

        const all = Buffer.concat([this._rest, added]);
        const end = all.lastIndexOf(0x0A) + 1; //a line Dolphin still writes waits for its end
        this._rest = all.subarray(end);

        //The program's own line end can leave another \r before Dolphin's
        for (const line of all.toString("utf8", 0, end).split(/\r*\n/))
            this.readLine(line);
    }

    private readLine(line: string): void
    {
        const match = dolphinLineExpression.exec(line);

        //A line without Dolphin's beginning goes on with the message before it
        if (match)
            this._channel = match[1] ?? "";

        const text = match ? match[2] ?? "" : line;

        if ("OSREPORT" === this._channel && "" !== text.trim())
            this._onLine(text);

        if ("GDB_STUB" !== this._channel || this._isWaitingTold || !text.startsWith("Waiting for gdb"))
            return;

        this._isWaitingTold = true;
        this._onWaiting();
    }

    private addedBytes(): Buffer
    {
        let file: number;

        try
        {
            file = openSync(this._file, "r");
        }
        catch
        {
            return Buffer.alloc(0); //Dolphin hasn't made it yet
        }

        try
        {
            const added = Buffer.alloc(Math.max(0, fstatSync(file).size - this._position));
            const count = readSync(file, added, 0, added.length, this._position);
            this._position += count;
            return added.subarray(0, count);
        }
        finally
        {
            closeSync(file);
        }
    }
}
