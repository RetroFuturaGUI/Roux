import { fileURLToPath } from "node:url";
import type { MachineEnvironment } from "./Environment.js";
import { commandLine } from "./Fixes.js";

//Roux's install scripts, in the core package's scripts folder. InstallAndroid, InstallRust, InstallPython, InstallCSharp
//and InstallClangd, each as .sh (Linux) and .cmd (Windows). The folder is next to out/, both where Roux runs from its own
//folder and in the copy of the core the VS Code extension carries

//The script for this computer
export function scriptFile(environment: MachineEnvironment, name: string): string
{
    return fileURLToPath(new URL("../../scripts/" + name + ("win32" === environment.platform ? ".cmd" : ".sh"), import.meta.url));
}

//The command line a terminal runs the script with: cmd's call on Windows, sh elsewhere, since a checkout or a .vsix may
//have dropped the .sh files' executable bit
export function scriptCommand(environment: MachineEnvironment, name: string, args: readonly string[] = []): string
{
    const file = scriptFile(environment, name);
    return "win32" === environment.platform ? "call " + commandLine(file, args) : commandLine("sh", [file, ...args]);
}