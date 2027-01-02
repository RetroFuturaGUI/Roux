import { randomUUID } from "node:crypto";
import { appendFile, copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AssetClash, AssetFile, AssetList, AssetSection, AssetView, AudioInfo, ModelInfo } from "@retrofuturagui/roux-protocol";
import { audioExtensions, audioVerdict, consoleVerdict, readAudioHeader, type AudioBuildSettings } from "../audio/AudioFile.js";
import { withFileBytes } from "../audio/AudioTags.js";
import { InvalidParamsError } from "../JsonRpcServer.js";
import { gxPlatforms } from "./Catalog.js";
import { modelExtensions, modelFormats, modelPartExtensions, modelParts, readMeshNames } from "../models/ModelFile.js";

//The Assets tab (Roux plan, section 12): the pictures, audio files and models in the project's asset folders and in
//RetroFuturaGUI's premade Resources, and files added to the project's

//What SceneLoader::AddAsset loads a file as, by its extension. A file of another kind (a video, a sound) loads when its
//widget asks for it
export type AssetKind = "Texture" | "Svg" | "Model";
export const assetKinds: Readonly<Record<string, AssetKind>> = { ".png": "Texture", ".jpg": "Texture", ".jpeg": "Texture", ".bmp": "Texture", ".tga": "Texture", ".gif": "Texture", ".hdr": "Texture", ".psd": "Texture", ".svg": "Svg", ".obj": "Model", ".fbx": "Model", ".gltf": "Model", ".glb": "Model", ".dae": "Model", ".3ds": "Model", ".blend": "Model" };

//The pictures the tab shows and takes: what the library loads as a texture or an SVG.
export const pictureExtensions: readonly string[] = Object.entries(assetKinds).filter(([, kind]) => "Model" !== kind).map(([extension]) => extension);

//The pictures a page can show itself, by their MIME type. The others (.tga, .psd, .hdr) show their extension instead
const previewTypes: Readonly<Record<string, string>> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".bmp": "image/bmp", ".svg": "image/svg+xml" };

const libraryFolder = "RetroFuturaGUI/Resources";
const maximumPreviewBytes = 4 * 1024 * 1024; //a bigger picture shows its extension, so a page isn't sent megabytes per tile
const maximumChunkBytes = 768 * 1024; //a piece of an upload, decoded; the UI sends 512 KiB, which stays under roux serve's 1 MiB per request
const maximumUploadBytes = 256 * 1024 * 1024;
const maximumReadBytes = 1024 * 1024; //a piece of an audio file or a model sent to the page to play or draw
const isName = (text: string) => /^[A-Za-z_]\w*$/.test(text);

//What each view lists and what it takes, with what it calls them (with their article), and the folder in the first
//asset folder added files go to. The models view takes a model's materials and textures along with it
const views: Readonly<Record<AssetView, { extensions: readonly string[]; noun: string; takes: readonly string[]; takesNoun: string; folder: string }>> =
{
    pictures: { extensions: pictureExtensions, noun: "a picture", takes: pictureExtensions, takesNoun: "a picture", folder: "Images" },
    audio: { extensions: audioExtensions, noun: "an audio file", takes: audioExtensions, takesNoun: "an audio file", folder: "Audio" },
    models: { extensions: modelExtensions, noun: "a model", takes: [...modelExtensions, ...modelPartExtensions], takesNoun: "a model, material or texture", folder: "Models" },
    //A bitmap font baked elsewhere. FontCartographer's glyph table and its pages, and its recipe if it has one (Extras tab)
    bitmapFonts: { extensions: [".txt"], noun: "a bitmap font", takes: [".txt", ".png", ".i4", ".bechaml"], takesNoun: "a bitmap font's glyph table, page or recipe", folder: "Fonts/Bitmap" }
};

//What a page may read in pieces: audio to play, models and what they load to draw.
const readableExtensions: readonly string[] = [...audioExtensions, ...modelExtensions, ...modelPartExtensions];

interface Upload
{
    readonly temporaryFile: string;
    readonly target: string;   //absolute
    readonly savedAs: string;  //relative to the project, with /
    received: number;
}

//Which audio the project's app plays, by how it's built and for which platforms
export interface AudioSettings extends AudioBuildSettings
{
    platforms: readonly string[];
}

export class AssetSession
{
    private readonly _folder: string;
    private readonly _assetFolders: () => Promise<readonly string[]>;
    private readonly _audioSettings: () => Promise<AudioSettings>;
    private readonly _uploads = new Map<string, Upload>();

    //assetFolders: the project's, as Project.bechaml lists them now. audioSettings: how it builds the library, which decides what audio plays
    constructor(folder: string, assetFolders: () => Promise<readonly string[]>, audioSettings: () => Promise<AudioSettings> = async () => ({ hasTrackerModules: true, allowsNonRoyaltyFreeCodecs: false, platforms: [] }))
    {
        this._folder = folder;
        this._assetFolders = assetFolders;
        this._audioSettings = audioSettings;
    }

    async list(view: AssetView = "pictures"): Promise<AssetList>
    {
        const projectFolders = await this._assetFolders();
        const extensions = views[view].extensions;
        const sections: AssetSection[] = [];

        for (const folder of projectFolders)
            sections.push({ folder: folder, isReadOnly: false, files: await this.files(folder, "Assets", extensions) });

        if (await isDirectory(path.join(this._folder, libraryFolder)))
            sections.push({ folder: libraryFolder, isReadOnly: true, files: await this.files(libraryFolder, "RetroFuturaGUI", extensions) });

        return { sections: sections, destination: await this.destination(view), extensions: [...views[view].takes] };
    }

    //The picture as a data: URL, or "" when a page can't show it (a .tga) or it's too big to send for a tile
    async preview(folder: string, file: string): Promise<{ dataUrl: string }>
    {
        const absolute = await this.listedFile(folder, file, pictureExtensions, "a picture");
        const type = previewTypes[path.extname(absolute).toLowerCase()];

        if (!type || maximumPreviewBytes < (await stat(absolute)).size)
            return { dataUrl: "" };

        return { dataUrl: "data:" + type + ";base64," + (await readFile(absolute)).toString("base64") };
    }

    //What the audio file says about itself, and whether the project's build plays it
    async audioInfo(folder: string, file: string): Promise<AudioInfo>
    {
        const absolute = await this.listedFile(folder, file, audioExtensions, "an audio file");
        const header = await withFileBytes(absolute, readAudioHeader);
        const { isModule: _isModule, problem: _problem, ...info } = header;
        const settings = await this._audioSettings();
        const consoles = settings.platforms.filter(platform => gxPlatforms.includes(platform)).map(platform => ({ platform: platform, ...consoleVerdict(header, platform) }));
        const isOnlyForConsoles = 0 < consoles.length && consoles.length === settings.platforms.length;
        return { ...info, ...(isOnlyForConsoles ? { plays: false, playNote: "" } : audioVerdict(header, settings)), isOnlyForConsoles: isOnlyForConsoles, consoles: consoles };
    }

    //The files the model loads besides itself, and its meshes' names where Roux can read them, as markup checks them
    async modelInfo(folder: string, file: string): Promise<ModelInfo>
    {
        const absolute = await this.listedFile(folder, file, modelExtensions, "a model");
        const root = path.join(this._folder, folder);
        const extension = path.extname(absolute).toLowerCase();
        const modelFolder = path.posix.dirname(file.replace(/\\/g, "/"));
        const parts = await Promise.all((await modelParts(absolute, root)).map(async part => part.absolute
            ? { path: path.relative(root, part.absolute).split(path.sep).join("/"), size: (await stat(part.absolute)).size, isMissing: false }
            : { path: path.posix.join(modelFolder, part.named), size: 0, isMissing: true }));
        const meshNames = readMeshNames(absolute);
        return { format: modelFormats[extension] ?? extension, parts: parts, meshNames: meshNames ? [...meshNames] : null, canPreview: ".blend" !== extension };
    }

    //A piece of an audio file, a model or a file a model loads, from the offset, for the page to play or draw it
    async read(folder: string, file: string, offset: number): Promise<{ data: string; size: number }>
    {
        const absolute = await this.listedFile(folder, file, readableExtensions, "an audio file, a model or a file a model loads");

        if (!Number.isSafeInteger(offset) || 0 > offset)
            throw new InvalidParamsError("An offset is a whole number of bytes from 0.");

        return withFileBytes(absolute, async bytes => ({ data: (await bytes.read(offset, maximumReadBytes)).toString("base64"), size: bytes.size }));
    }

    //The names already taken in the destination, so the UI can ask before sending a file
    async clashes(names: readonly string[], view: AssetView = "pictures", subfolder?: string): Promise<{ clashes: string[] }>
    {
        const destination = await this.destination(view, subfolder);

        if (!destination)
            return { clashes: [] };

        const taken: string[] = [];

        for (const name of names)
        {
            if (await isFile(path.join(this._folder, destination, name)))
                taken.push(name);
        }

        return { clashes: taken };
    }

    //subfolder: a folder of its own inside the view's, which a model takes with its texture (Models/Cassette)
    async uploadStart(name: string, onClash: AssetClash, view: AssetView = "pictures", subfolder?: string): Promise<{ uploadId: string; savedAs: string }>
    {
        const destination = await this.destination(view, subfolder);
        const { takes, takesNoun } = views[view];

        if (!destination)
            throw new InvalidParamsError("The project names no asset folder: add one in the Project tab first.");

        if (name !== path.basename(name) || name.startsWith(".") || /[\\/:*?"<>|]/.test(name))
            throw new InvalidParamsError(name + " isn't a file name.");

        if (!takes.includes(path.extname(name).toLowerCase()))
            throw new InvalidParamsError(name + " isn't " + takesNoun + " the library loads: " + takes.join(", ") + ".");

        await mkdir(path.join(this._folder, destination), { recursive: true });
        const savedName = "replace" === onClash ? name : await freeName(path.join(this._folder, destination), name);
        const uploadId = randomUUID();
        const temporaryFile = path.join(os.tmpdir(), "roux-upload-" + uploadId);
        await writeFile(temporaryFile, Buffer.alloc(0));
        this._uploads.set(uploadId, { temporaryFile: temporaryFile, target: path.join(this._folder, destination, savedName), savedAs: destination + "/" + savedName, received: 0 });
        return { uploadId: uploadId, savedAs: destination + "/" + savedName };
    }

    async uploadChunk(uploadId: string, data: string): Promise<{ received: number }>
    {
        const upload = this.upload(uploadId);
        const bytes = Buffer.from(data, "base64");

        if (maximumChunkBytes < bytes.length)
            throw new InvalidParamsError("A piece of an upload holds " + maximumChunkBytes + " bytes at most.");

        if (maximumUploadBytes < upload.received + bytes.length)
        {
            await this.abandon(uploadId);
            throw new InvalidParamsError("A file holds " + maximumUploadBytes / 1024 / 1024 + " MiB at most.");
        }

        await appendFile(upload.temporaryFile, bytes);
        upload.received += bytes.length;
        return { received: upload.received };
    }

    //Puts the file in place only once all of it arrived, so a broken upload never leaves half a picture in the folder
    async uploadEnd(uploadId: string): Promise<{ savedAs: string }>
    {
        const upload = this.upload(uploadId);
        await copyFile(upload.temporaryFile, upload.target);
        await this.abandon(uploadId);
        return { savedAs: upload.savedAs };
    }

    //Removes the uploads that never ended.
    async close(): Promise<void>
    {
        await Promise.all([...this._uploads.keys()].map(uploadId => this.abandon(uploadId)));
    }

    //Where added files go: Images/, Audio/ or Models/ in the project's first asset folder, as the .bechaml plan lays asset
    //folders out, and the subfolder in it
    private async destination(view: AssetView, subfolder?: string): Promise<string>
    {
        if (undefined !== subfolder && (!subfolder || subfolder !== path.basename(subfolder) || subfolder.startsWith(".") || /[\\/:*?"<>|]/.test(subfolder)))
            throw new InvalidParamsError(subfolder + " isn't a folder name.");

        const first = (await this._assetFolders())[0];
        return first ? first.replace(/\\/g, "/").replace(/\/+$/, "") + "/" + views[view].folder + (subfolder ? "/" + subfolder : "") : "";
    }

    //Every file of the view's kinds in the folder and the folders inside it, with the reference markup names it by
    private async files(folder: string, referenceRoot: string, extensions: readonly string[]): Promise<AssetFile[]>
    {
        const found: AssetFile[] = [];
        const root = path.join(this._folder, folder);

        const walk = async (directory: string) =>
        {
            const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);

            for (const entry of entries.sort((first, second) => first.name.localeCompare(second.name)))
            {
                if (entry.name.startsWith("."))
                    continue;

                const absolute = path.join(directory, entry.name);

                if (entry.isDirectory())
                    await walk(absolute);
                else if (entry.isFile() && extensions.includes(path.extname(entry.name).toLowerCase()))
                {
                    const relative = path.relative(root, absolute).split(path.sep).join("/");
                    const status = await stat(absolute);
                    found.push({ path: relative, size: status.size, modified: Math.trunc(status.mtimeMs), reference: reference(referenceRoot, relative) });
                }
            }
        };

        await walk(root);
        return found;
    }

    //A file the list shows, by its folder and path there. Anything else is refused, so a request can't read the computer
    private async listedFile(folder: string, file: string, extensions: readonly string[], noun: string): Promise<string>
    {
        const folders = [...(await this._assetFolders()), libraryFolder];

        if (!folders.includes(folder) || path.isAbsolute(file) || file.replace(/\\/g, "/").split("/").includes(".."))
            throw new InvalidParamsError(folder + "/" + file + " isn't in an asset folder.");

        const absolute = path.join(this._folder, folder, file);

        if (!extensions.includes(path.extname(absolute).toLowerCase()) || !(await isFile(absolute)))
            throw new InvalidParamsError(folder + "/" + file + " isn't " + noun + " in an asset folder.");

        return absolute;
    }

    private upload(uploadId: string): Upload
    {
        const upload = this._uploads.get(uploadId);

        if (!upload)
            throw new InvalidParamsError("There is no upload " + uploadId + ".");

        return upload;
    }

    private async abandon(uploadId: string): Promise<void>
    {
        const upload = this._uploads.get(uploadId);
        this._uploads.delete(uploadId);

        if (upload)
            await rm(upload.temporaryFile, { force: true });
    }
}

//Assets.Images.Logo.png when every folder, the name and the extension are names, else the quoted path, which markup
//looks up in the project's asset folders first, then in RetroFuturaGUI's
export function reference(root: string, relative: string): string
{
    const folders = relative.split("/");
    const file = folders.pop() ?? "";
    const dot = file.lastIndexOf(".");
    const parts = [...folders, file.slice(0, dot), file.slice(dot + 1)];
    return 0 < dot && parts.every(isName) ? [root, ...parts].join(".") : JSON.stringify(relative);
}

//Logo.png, else Logo 2.png, Logo 3.png and so on. The first name not taken in the folder
export async function freeName(folder: string, name: string): Promise<string>
{
    const extension = path.extname(name);
    const stem = name.slice(0, name.length - extension.length);

    for (let number = 1; ; ++number)
    {
        const candidate = 1 === number ? name : stem + " " + number + extension;

        if (!(await isFile(path.join(folder, candidate))))
            return candidate;
    }
}

export async function isFile(file: string): Promise<boolean>
{
    return (await stat(file).catch(() => undefined))?.isFile() ?? false;
}

async function isDirectory(folder: string): Promise<boolean>
{
    return (await stat(folder).catch(() => undefined))?.isDirectory() ?? false;
}