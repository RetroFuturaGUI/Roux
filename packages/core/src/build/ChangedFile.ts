import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

//Writes a file and the folders it's in. One that's the same stays, so its time tells when it last changed: false then
export async function writeChangedFile(file: string, contents: Buffer): Promise<boolean>
{
    if ((await stat(file).catch(() => undefined))?.size === contents.length && contents.equals(await readFile(file)))
        return false;

    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents);
    return true;
}
