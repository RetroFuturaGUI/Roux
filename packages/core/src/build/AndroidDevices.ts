//Android for the Build tab. Where the SDK and NDK are, the devices to run on (phones adb sees, emulators running or not),
//and starting an emulator. Setup.md, section 7, installs what this needs
import { execFile, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { TargetDevice } from "@retrofuturagui/roux-protocol";
import { variable, type MachineEnvironment } from "../setup/Environment.js";

//vcpkg's triplet for each ABI an Android device runs
const abiTriplets: Record<string, string> =
{
    "arm64-v8a": "arm64-android",
    "x86_64": "x64-android",
    "armeabi-v7a": "arm-neon-android",
    "x86": "x86-android"
};

//The ABI a build is for when no device is chosen yet: a phone's
export const defaultAbi = "arm64-v8a";

//The oldest Android the app runs on (posix_spawn, which PlatformBridge uses, came with 28)
export const minimumApiLevel = 28;

export interface AndroidSdk
{
    readonly sdk: string;
    readonly ndk: string; //"" when no NDK is installed
    readonly adb: string;
    readonly emulator: string;
}

export function tripletOf(abi: string): string | undefined
{
    return abiTriplets[abi];
}

//Where Android Studio and Setup.md put the SDK, for a computer without ANDROID_HOME: in a program started from the desktop,
//a variable set in ~/.bashrc only is missing
function defaultSdkFolder(environment: MachineEnvironment): string
{
    if ("win32" === environment.platform)
        return path.join(variable(environment, "LOCALAPPDATA") || path.join(environment.homeDirectory, "AppData", "Local"), "Android", "Sdk");

    if ("darwin" === environment.platform)
        return path.join(environment.homeDirectory, "Library", "Android", "sdk");

    return path.join(environment.homeDirectory, "Android", "Sdk");
}

//The SDK from ANDROID_HOME (or ANDROID_SDK_ROOT), else from where it's usually installed; the NDK from ANDROID_NDK_HOME or
//else the newest in the SDK's ndk/ folder
export function findAndroidSdk(environment: MachineEnvironment): AndroidSdk | undefined
{
    const sdk = variable(environment, "ANDROID_HOME") || variable(environment, "ANDROID_SDK_ROOT") || defaultSdkFolder(environment);

    if (!existsSync(sdk))
        return undefined;

    const executable = (folder: string, name: string) => path.join(sdk, folder, "win32" === environment.platform ? name + ".exe" : name);
    let ndk = variable(environment, "ANDROID_NDK_HOME");

    if (!ndk || !existsSync(ndk))
    {
        const ndkFolder = path.join(sdk, "ndk");
        const versions = existsSync(ndkFolder) ? readdirSync(ndkFolder).sort((first, second) => first.localeCompare(second, undefined, { numeric: true })) : [];
        ndk = 0 < versions.length ? path.join(ndkFolder, versions[versions.length - 1] ?? "") : "";
    }

    return { sdk: sdk, ndk: ndk, adb: executable("platform-tools", "adb"), emulator: executable("emulator", "emulator") };
}

//A program's output, or "" when it fails or takes longer than the limit
function capture(file: string, args: string[], timeout = 15000): Promise<string>
{
    return new Promise(resolve =>
    {
        execFile(file, args, { timeout: timeout, windowsHide: true }, (error, stdout) => resolve(error ? "" : String(stdout)));
    });
}

//The emulators' AVDs, by the name the emulator gives them, with the ABI their system image has
function listAvds(sdk: AndroidSdk, environment: MachineEnvironment): Promise<{ name: string; abi: string }[]>
{
    return capture(sdk.emulator, ["-list-avds"]).then(output => output.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith("INFO")).map(name =>
    {
        const config = path.join(variable(environment, "ANDROID_AVD_HOME") || path.join(environment.homeDirectory, ".android", "avd"), name + ".avd", "config.ini");
        const abi = existsSync(config) ? /^abi\.type\s*=\s*(\S+)/m.exec(readFileSync(config, "utf8"))?.[1] ?? "" : "";
        return { name: name, abi: abi };
    }));
}

//Every device to run on. Those adb sees (phones, and emulators that run), then the emulators that don't run yet, by their AVD.
//A phone that hasn't allowed USB debugging is listed, but can't be chosen to run on
export async function listDevices(sdk: AndroidSdk, environment: MachineEnvironment): Promise<TargetDevice[]>
{
    const devices: TargetDevice[] = [];
    const runningAvds = new Set<string>();
    const lines = (await capture(sdk.adb, ["devices", "-l"])).split(/\r?\n/).slice(1).map(line => line.trim()).filter(Boolean);

    for (const line of lines)
    {
        const [serial = "", state = ""] = line.split(/\s+/);
        const model = /\bmodel:(\S+)/.exec(line)?.[1]?.replace(/_/g, " ") ?? serial;

        if ("device" !== state)
        {
            devices.push({ id: serial, label: model + " (" + ("unauthorized" === state ? "allow USB debugging on it" : state) + ")", abi: "", kind: "device", isReady: false });
            continue;
        }

        const abi = (await capture(sdk.adb, ["-s", serial, "shell", "getprop", "ro.product.cpu.abi"])).trim();

        if (!serial.startsWith("emulator-"))
        {
            devices.push({ id: serial, label: model + " (" + abi + ")", abi: abi, kind: "device", isReady: true });
            continue;
        }

        const avd = await avdNameOf(sdk, serial);
        runningAvds.add(avd);
        devices.push({ id: serial, label: "Emulator " + (avd || serial) + " (" + abi + ", running)", abi: abi, kind: "emulator", isReady: true });
    }

    for (const avd of await listAvds(sdk, environment))
    {
        if (runningAvds.has(avd.name))
            continue;

        devices.push({ id: "avd:" + avd.name, label: "Emulator " + avd.name + " (" + avd.abi + ", starts on Run)", abi: avd.abi, kind: "avd", isReady: true });
    }

    return devices;
}

//The AVD a running emulator was started from: Android's own property, which the emulator sets, else its console
async function avdNameOf(sdk: AndroidSdk, serial: string): Promise<string>
{
    const property = (await capture(sdk.adb, ["-s", serial, "shell", "getprop", "ro.boot.qemu.avd_name"])).trim();

    if (property)
        return property;

    return (await capture(sdk.adb, ["-s", serial, "emu", "avd", "name"])).split(/\r?\n/)[0]?.trim() ?? "";
}

//Starts the emulator of the AVD on its own, so it keeps running after Run and Roux, and waits until Android has booted.
//Reports progress through note. Resolves with its adb serial, or "" when it didn't come up in time.
//
//The emulator resumes from the snapshot it saved when it was last closed. A broken one crashes it moments after it loaded,
//so an emulator that ends before it has booted is started once more without loading the snapshot (a cold boot)
export async function startEmulator(sdk: AndroidSdk, avd: string, note: (text: string) => void, isStopping: () => boolean): Promise<string>
{
    for (const isColdBoot of [false, true])
    {
        let hasExited = false;
        const child = spawn(sdk.emulator, ["-avd", avd, ...(isColdBoot ? ["-no-snapshot-load"] : [])], { detached: true, stdio: "ignore", windowsHide: false });
        child.on("exit", () => { hasExited = true; });
        child.on("error", () => { hasExited = true; });
        child.unref();
        note(isColdBoot ? "The emulator ended before it had booted, which a broken snapshot does: starting it again without the snapshot." : "Started the emulator " + avd + "; waiting for Android to boot.");

        const serial = await waitForBoot(sdk, avd, () => hasExited || isStopping());

        if (serial)
        {
            note("The emulator has booted as " + serial + ".");
            return serial;
        }

        if (!hasExited || isStopping())
            return "";
    }

    return "";
}

//The serial of the emulator of the AVD once Android has booted on it, or "" when it gave up or isn't coming
async function waitForBoot(sdk: AndroidSdk, avd: string, hasEnded: () => boolean): Promise<string>
{
    const deadline = Date.now() + 240000;
    let serial = "";

    while (Date.now() < deadline && !hasEnded())
    {
        await new Promise(resolve => setTimeout(resolve, 2000));

        //adb lists it as offline until Android's side connects, and the AVD's name only shows once it has
        if (!serial)
        {
            const serials = (await capture(sdk.adb, ["devices"])).split(/\r?\n/).filter(line => /^emulator-\d+\s+device\b/.test(line)).map(line => line.split(/\s+/)[0] ?? "");

            for (const candidate of serials)
            {
                if (avd === await avdNameOf(sdk, candidate))
                    serial = candidate;
            }

            continue;
        }

        if ("1" === (await capture(sdk.adb, ["-s", serial, "shell", "getprop", "sys.boot_completed"])).trim())
            return serial;
    }

    return "";
}

//Whether the app's process runs on the device
export async function isAppRunning(sdk: AndroidSdk, serial: string, identifier: string): Promise<boolean>
{
    return "" !== (await capture(sdk.adb, ["-s", serial, "shell", "pidof", identifier], 5000)).trim();
}