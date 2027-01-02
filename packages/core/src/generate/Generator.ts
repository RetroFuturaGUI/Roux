import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AssetPlace, ProjectEdit, ProjectValues } from "@retrofuturagui/roux-protocol";
import { embedAudio, isAudio } from "../audio/EmbeddedAudio.js";
import { findChild } from "../bechaml/Editor.js";
import { LineMap } from "../bechaml/LineMap.js";
import { parseBechaml } from "../bechaml/Parser.js";
import type { Document, Element } from "../bechaml/Syntax.js";
import { bitmapFontPlaces } from "../fonts/BitmapFonts.js";
import { platformBitmapFonts } from "../fonts/PlatformFonts.js";
import { depotNotes } from "../depot/DepotChecks.js";
import { fontNotes, type FindLicense } from "../depot/FontNotes.js";
import { discNotes } from "../disc/DiscChecks.js";
import { discOrder, isListed, layoutNotes } from "../disc/DiscLayout.js";
import { assetNameMistake, assetNotes, assetPlaceOf, extraAssets, runtimeName, type ExtraAsset } from "../project/AssetPlace.js";
import { assetKinds } from "../project/Assets.js";
import { bitmapFontPlatforms, discPlatforms } from "../project/Catalog.js";
import { depotFieldOffset } from "../project/DepotFile.js";
import { discFieldOffset } from "../project/DiscFile.js";
import { projectEditMistake, projectFileName, readProject } from "../project/ProjectFile.js";
import { newCMakeListsText, updateRegions } from "./CMakeRegions.js";
import { schemaVersion, type Schema } from "../schema/Schema.js";
import { headersHash, schemaFile, schemaFileName, schemaPath } from "../schema/SchemaFile.js";
import { cmakeRegions, headerExtensions, libraryGeneratedFolder, projectCMakePath, projectCMakeText, skippedFolders, sourceExtensions, type EmbeddedAsset, type ProjectFiles } from "./ProjectCMake.js";
import { generatedMark, type FileUse } from "./MarkupGenerator.js";
import { embedModels, embeddedModelsFolder, type ConvertedModels } from "../models/EmbeddedModels.js";
import { polygonomiconFolder, polygonomiconSources, type ModelConverter } from "../models/Polygonomicon.js";
import { convertedExtension, writeConverted, type ConvertedFile, type ConvertedFiles } from "../pictures/ConvertedFiles.js";
import { embedPictures } from "../pictures/EmbeddedPictures.js";
import { orientationsHolding, projectConditionPlatforms, type ConditionPlatforms } from "./ConditionCode.js";
import { generatePrefab, generatedPrefabsFolder, libraryPrefabsFolder, prefabName, type PrefabModel, type PrefabProject } from "./PrefabGenerator.js";
import { generateScene, generatedSceneBase, sceneName, type SceneInput } from "./SceneGenerator.js";
import { generatedWindowBase, generateWindow, startFiles } from "./WindowGenerator.js";
import { generateStyles, libraryStyleTarget, projectStyleTarget, stylesFiles, type StyleInput, type StyleTarget } from "./StylesGenerator.js";

export interface GenerateProblem
{
    readonly file: string; //Absolute
    readonly line: number;
    readonly column: number;
    readonly severity: "error" | "warning";
    readonly message: string;
}

export interface GenerateResult
{
    readonly hasProject: boolean; //False without a Project.bechaml: then nothing is generated
    readonly problems: readonly GenerateProblem[];
    readonly written: readonly string[]; //Absolute; files whose text didn't change aren't written
    readonly removed: readonly string[]; //Absolute: files Roux wrote before and no longer writes, such as a renamed scene's
}

//Whether Generate has to run: without a Project.bechaml there's nothing to generate; otherwise it runs when a file it
//reads changed since it last ran, or a file it writes is gone
export type GenerateNeed = "noProject" | "changed" | "unchanged";

const generatedFolder = "source/generated";

//What Generate read when it last ran, by each file's hash. A hidden file, so it isn't taken for source.
const inputsPath = generatedFolder + "/.roux-inputs.json";

//The files Generate always reads. CMakeLists.txt is one too: the project's own lines in it may have broken a marker. Both
//Schema.json files, as RetroFuturaGUI's is read while the project has none
const inputFiles = [projectFileName, "CMakeLists.txt", schemaPath, "RetroFuturaGUI/" + schemaFileName];

//RetroFuturaGUI is a submodule: Roux reads it and never writes into it
const libraryFolderName = "RetroFuturaGUI";

//Where the project's .bechaml files and the classes Roux makes next to them live.
const codeFolder = "source/code";

//Raised whenever Roux writes other text from the same files, so a newer Roux generates again.
const generatorRevision = 11;

//What a console's GPU reads only once it's converted. The other files of <ExtraAssets> are copied as they are
const convertedPictures = [".png", ".jpg", ".jpeg"];
const convertedModels = [".obj"];
const largeTotal = 6 * 1024 * 1024; //a quarter of the GameCube's memory

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export async function generateNeed(folder: string): Promise<GenerateNeed>
{
    if (undefined === await readText(path.join(folder, projectFileName)))
        return "noProject";

    const remembered = await readText(path.join(folder, ...inputsPath.split("/")));
    const pictures = rememberedPictures(remembered);
    const current = await inputsText(folder, pictures);

    for (const written of [projectCMakePath, ...Object.values(pictures)])
    {
        if (written && !await isFile(path.join(folder, ...written.split("/"))))
            return "changed";
    }

    if (current !== remembered)
        return "changed";

    return "unchanged";
}

//The inputs' hashes as Generate keeps them: the fixed ones, every .bechaml file in source/code/ and the .hpp and .cpp
//next to each, since Roux looks into those for slots. For a bitmap platform also App Settings and the baked fonts' tables,
//and the pictures and models converted for a console by their files with the converted ones, and the audio it gets. With models also the sources of
//Polygonomicon, as RetroFuturaGUI reads only what its own version of it wrote. The files <ExtraAssets> brings by their names
//alone, as one that's only copied needs no Generate when it changes
async function inputsText(folder: string, pictures: Readonly<Record<string, string>>): Promise<string>
{
    const hashes: Record<string, string> = {};
    const markup = (await markupFiles(folder)).map(file => path.relative(folder, file).split(path.sep).join("/"));
    const companions = markup.flatMap(file => [".hpp", ".cpp"].map(extension => file.replace(/\.bechaml$/, extension)));

    const libraryFolder = path.join(folder, libraryFolderName);
    const hasModels = Object.values(pictures).some(file => file.startsWith(embeddedModelsFolder + "/"));
    const converterInputs = hasModels ? polygonomiconSources(path.join(folder, ...polygonomiconFolder.split("/"))).map(file => polygonomiconFolder + "/" + file) : [];
    const libraryInputs = [...await libraryPrefabFiles(libraryFolder), ...await libraryStyleFiles(libraryFolder)].map(file => path.relative(folder, file).split(path.sep).join("/"));

    for (const file of [...inputFiles, ...markup, ...companions, ...libraryInputs, ...await bitmapFontInputs(folder), ...converterInputs, ...Object.keys(pictures)])
    {
        const bytes = await readFile(path.join(folder, ...file.split("/"))).catch(() => undefined);
        hashes[file] = bytes ? createHash("sha256").update(bytes).digest("hex") : "";
    }

    return JSON.stringify({ revision: generatorRevision, pictures: pictures, extraAssets: await extraAssetInputs(folder), files: hashes }, undefined, 4) + "\n";
}

//The pictures and models the last Generate converted, and the audio it looked at. None when it wrote nothing that can be read
function rememberedPictures(remembered: string | null | undefined): Readonly<Record<string, string>>
{
    try
    {
        return (JSON.parse(remembered ?? "{}") as { pictures?: Record<string, string> }).pictures ?? {};
    }
    catch
    {
        return {};
    }
}

//What the bitmap platforms' fonts are chosen from: App Settings with the encodings, and every glyph table. None without a bitmap platform
async function bitmapFontInputs(folder: string): Promise<string[]>
{
    const text = await readText(path.join(folder, projectFileName));

    if (!text)
        return [];

    const { values } = readProject(parseBechaml(text));

    if (!values.platforms.some(platform => bitmapFontPlatforms.includes(platform)))
        return [];

    const tables = (await bitmapFontPlaces(folder, values.assets)).map(place => place.folder + "/" + place.name + ".txt");
    return [...(values.appSettings ? [values.appSettings] : []), ...tables];
}

//What <ExtraAssets> brings now, by platform
async function extraAssetInputs(folder: string): Promise<Record<string, string[]>>
{
    const text = await readText(path.join(folder, projectFileName));
    const inputs: Record<string, string[]> = {};

    if (!text)
        return inputs;

    const { values } = readProject(parseBechaml(text));

    for (const platform of discPlatforms.filter(name => values.platforms.includes(name)))
    {
        const assets = await extraAssets(folder, values.assets, values.platformSettings[platform]?.extraAssets ?? []);

        if (0 < assets.length)
            inputs[platform] = assets.map(asset => path.relative(folder, asset.source).split(path.sep).join("/"));
    }

    return inputs;
}

async function markupFiles(folder: string): Promise<string[]>
{
    return (await filesUnder(path.join(folder, ...codeFolder.split("/")))).filter(file => ".bechaml" === path.extname(file).toLowerCase());
}

interface MarkupOutputs
{
    readonly outputs: Map<string, string>;
    readonly leftOut: ReadonlyMap<string, readonly string[]>;
    readonly files: ReadonlyMap<string, readonly FileUse[]>;
    readonly groups: ReadonlyMap<string, FileGroups>;
}

//The same files by who names them, for the order on a disc
interface FileGroups
{
    readonly anywhere: readonly FileUse[]; //flavors and windows
    readonly scenes: readonly (readonly FileUse[])[]; //in the order the windows list them
}

//The scenes' and windows' files and the start function (Roux plan, 6.2.1): every .bechaml in source/code/ whose root is
//<Scene> or <Window>, generated with Schema.json, and Start.cpp when Project.bechaml names a start window. Files with
//another root are other kinds, read by later steps. startWindow is reported at <StartWindow>. leftOut: per platform, the
//sources of the scenes its windows don't show. files: the files named by the markup it shows (platform-specific)
async function markupOutputs(folder: string, namespace: string, startWindow: string, platformStartWindows: ReadonlyMap<string, string>, assetFolders: readonly string[], features: readonly string[], conditionPlatforms: ConditionPlatforms, bitmapFonts: ReadonlyMap<string, readonly string[]>, startWindowMistake: (message: string) => void, problems: GenerateProblem[]): Promise<MarkupOutputs>
{
    const outputs = new Map<string, string>();
    const leftOut = new Map<string, readonly string[]>();
    const files = new Map<string, FileUse[]>();
    const groups = new Map<string, FileGroups>();
    const nothing = { outputs: outputs, leftOut: leftOut, files: files, groups: groups };
    const scenes: { file: string; text: string; document: Document }[] = [];
    const windows: { file: string; text: string; document: Document }[] = [];
    const projectPrefabs: SceneInput[] = [];
    const styleFiles: StyleInput[] = [];

    for (const file of await markupFiles(folder))
    {
        const text = await readText(file);

        if (!text)
            continue;

        const document = parseBechaml(text);

        if ("Scene" === document.root?.name)
            scenes.push({ file: file, text: text, document: document });
        else if ("Window" === document.root?.name)
            windows.push({ file: file, text: text, document: document });
        else if ("Prefab" === document.root?.name)
            projectPrefabs.push({ file: file, text: text, document: document });
        else if ("Flavors" === document.root?.name || "Aesthetic" === document.root?.name)
            styleFiles.push({ file: file, text: text, document: document });
    }

    if (0 === scenes.length + windows.length + projectPrefabs.length + styleFiles.length)
    {
        if (startWindow)
            startWindowMistake("<StartWindow> names " + startWindow + ", which isn't a window file.");

        return nothing;
    }

    const first = ([...scenes, ...windows, ...projectPrefabs, ...styleFiles][0] as { file: string }).file;
    const schemaSource = await schemaFile(folder);
    const schemaText = await readText(schemaSource);
    const schema = schemaText ? JSON.parse(schemaText) as Schema : undefined;

    if (!schema || schemaVersion !== schema.schemaVersion)
    {
        const message = schema ? path.relative(folder, schemaSource).split(path.sep).join("/") + " was made by another Roux: run roux schema." : "Scenes and windows are generated with " + schemaPath + ", which is missing: run roux schema.";
        problems.push({ file: schema ? schemaSource : first, line: 1, column: 1, severity: "error", message: message });
        return nothing;
    }

    if (!/^[A-Za-z_]\w*$/.test(namespace))
    {
        problems.push({ file: path.join(folder, projectFileName), line: 1, column: 1, severity: "error", message: "The project's Name " + namespace + " can't name the C++ namespace of its scenes and windows." });
        return nothing;
    }

    //The flavors and Aesthetics first, so every scene, prefab and window can check the ones it names. RetroFuturaGUI's, whose
    //code goes to source/generated/RetroFuturaGUI/Styles/, then the project's. A name is one file's only
    const styleNames: StyleNames = { flavors: new Map(), aesthetics: new Map() };
    const library = await libraryStyles(path.join(folder, libraryFolderName), folder, schema, conditionPlatforms, styleNames, problems);
    library.outputs.forEach((text, file) => outputs.set(file, text));

    const anywhere = [...library.files]; //Named outside a scene. The flavors which any scene may use and the windows
    const registerFunctions = generateStyleFiles(styleFiles, folder, schema, assetFolders, conditionPlatforms, flavorNames => projectStyleTarget(folder, namespace, flavorNames), styleNames, problems, outputs, anywhere);
    const flavorNames = styleNames.flavors;
    const aestheticNames = styleNames.aesthetics;

    const prefabs = await prefabModels(folder, namespace, schema, assetFolders, conditionPlatforms, projectPrefabs, problems, outputs);
    const names = new Map<string, string>();

    for (const scene of scenes)
    {
        const name = sceneName(scene.document);

        if (name && names.has(name))
            problems.push({ file: scene.file, line: 1, column: 1, severity: "error", message: "Another scene is named " + name + " already: " + names.get(name) + "." });
        else if (name)
            names.set(name, path.relative(folder, scene.file));
    }

    //The user's class files beside a .bechaml, as they are now; undefined when one isn't UTF-8.
    const userClass = async (file: string) =>
    {
        const stem = file.replace(/\.bechaml$/i, "");
        const userHeader = await readText(stem + ".hpp");
        const userSource = await readText(stem + ".cpp");

        if (null !== userHeader && null !== userSource)
            return { userHeader: userHeader, userSource: userSource };

        problems.push({ file: stem + (null === userHeader ? ".hpp" : ".cpp"), line: 1, column: 1, severity: "error", message: "The file isn't UTF-8." });
        return undefined;
    };

    const loads = new Map<string, readonly string[]>();
    const sceneSources = new Map<string, readonly string[]>();
    const sceneFiles = new Map<string, readonly FileUse[]>();

    //Every window file's window, for a scene's Slots.OpenWindow(Windows.X), known before any window is generated
    const openableWindows = new Set(windows.map(window => sceneName(window.document)).filter((name): name is string => undefined !== name));

    for (const scene of scenes)
    {
        const user = await userClass(scene.file);

        if (!user)
            continue;

        const result = generateScene(scene, { folder: folder, namespace: namespace, schema: schema, sceneNames: new Set(names.keys()), windowNames: openableWindows, assetFolders: assetFolders, prefabs: prefabs, flavorNames: new Set(flavorNames.keys()), aestheticNames: new Set(aestheticNames.keys()), features: features, conditionPlatforms: conditionPlatforms, ...user });
        problems.push(...result.problems);
        result.outputs.forEach((text, file) => outputs.set(file, text));

        if (!result.name)
            continue;

        loads.set(result.name, result.loads);
        sceneFiles.set(result.name, result.files);
        const sources = [...result.outputs.keys(), scene.file.replace(/\.bechaml$/i, ".cpp")].filter(file => ".cpp" === path.extname(file));
        sceneSources.set(result.name, [...new Set(sources)].map(file => path.relative(folder, file).split(path.sep).join("/")).sort(byName));
    }

    //Every scene is built by the one window listing it, as SceneLoader takes each scene's name once.
    const windowNames = new Map<string, string>();
    const listedBy = new Map<string, string>();
    const shownOn = new Map<string, Set<string>>(); //The platforms each listed scene is shown on.

    for (const window of windows)
    {
        const user = await userClass(window.file);

        if (!user)
            continue;

        const result = generateWindow(window, { folder: folder, namespace: namespace, schema: schema, scenes: loads, assetFolders: assetFolders, flavorNames: new Set(flavorNames.keys()), aestheticNames: new Set(aestheticNames.keys()), conditionPlatforms: conditionPlatforms, ...user });
        problems.push(...result.problems);
        result.outputs.forEach((text, file) => outputs.set(file, text));

        if (!result.name)
            continue;

        if (windowNames.has(result.name))
            problems.push({ file: window.file, line: 1, column: 1, severity: "error", message: "Another window is named " + result.name + " already: " + windowNames.get(result.name) + "." });

        windowNames.set(result.name, window.file);
        anywhere.push(...result.files);

        for (const scene of result.scenes)
        {
            const other = listedBy.get(scene.name);

            if (other && other !== result.name)
                problems.push({ file: window.file, line: 1, column: 1, severity: "error", message: scene.name + " is listed by " + other + " already; a scene is shown by one window." });

            listedBy.set(scene.name, result.name);
            const shown = shownOn.get(scene.name) ?? new Set<string>();
            shownOn.set(scene.name, shown);

            for (const target of conditionPlatforms.platforms.filter(platform => 0 < orientationsHolding([scene.element.guard], platform, conditionPlatforms.host).length))
                shown.add(target.platform);
        }
    }

    for (const { platform } of conditionPlatforms.platforms)
    {
        const unshown = [...shownOn].filter(([, platforms]) => !platforms.has(platform)).map(([name]) => name).sort(byName);
        leftOut.set(platform, unshown.flatMap(name => sceneSources.get(name) ?? []));
        const shown = [...sceneFiles].filter(([name]) => shownOn.get(name)?.has(platform)).flatMap(([, uses]) => uses);
        const onPlatform = (uses: readonly FileUse[]) => uses.filter(use => use.platforms.includes(platform));
        files.set(platform, onPlatform([...anywhere, ...shown]));
        groups.set(platform, { anywhere: onPlatform(anywhere), scenes: [...shownOn].filter(([, platforms]) => platforms.has(platform)).map(([name]) => onPlatform(sceneFiles.get(name) ?? [])) });
    }

    if (0 < scenes.length)
        generatedSceneBase(folder, namespace).forEach((text, file) => outputs.set(file, text));

    if (0 < windows.length)
        generatedWindowBase(folder, namespace, [...windowNames.keys()]).forEach((text, file) => outputs.set(file, text));

    if (startWindow)
    {
        const windowNamed = (file: string) => [...windowNames].find(([, windowFile]) => windowFile === path.resolve(folder, file))?.[0];
        const start = windowNamed(startWindow);
        const platformStarts = new Map<string, string>();

        for (const [platform, file] of platformStartWindows)
        {
            const platformStart = windowNamed(file);

            if (platformStart)
                platformStarts.set(platform, platformStart);
            else
                startWindowMistake("<" + platform + ">'s <StartWindow> names " + file + ", which isn't a window file that could be generated.");
        }

        if (start)
            startFiles(folder, namespace, start, platformStarts, projectFileName, library.hasStyles, bitmapFonts).forEach((text, file) => outputs.set(file, text));
        else
            startWindowMistake("<StartWindow> names " + startWindow + ", which isn't a window file that could be generated.");
    }
    //Start calls RegisterStyles, and every Flavors file's source is declared in Styles.hpp
    if (startWindow || 0 < styleFiles.length)
        stylesFiles(projectStyleTarget(folder, namespace), registerFunctions).forEach((text, file) => outputs.set(file, text));

    const generated = path.join(folder, ...generatedFolder.split("/")) + path.sep;
    const libraryFolder = path.join(folder, libraryFolderName) + path.sep;

    for (const file of [...outputs.keys()])
    {
        //RetroFuturaGUI is a submodule, so nothing is written into it. Only a library prefab's code class can land there,
        //when it lacks a slot its .bechaml declares (or is missing). Its author adds it in the library
        if (file.startsWith(libraryFolder))
        {
            outputs.delete(file);
            problems.push({ file: file, line: 1, column: 1, severity: "error", message: "The prefab's slots need this file of its code class changed, and Roux doesn't write into RetroFuturaGUI: add the slots there yourself." });
            continue;
        }

        //A file in source/generated/ that Roux didn't write is someone's work: it stays, and Generate stops.
        const existing = await readText(file);

        if (file.startsWith(generated) && "string" === typeof existing && !existing.startsWith(generatedMark))
            problems.push({ file: file, line: 1, column: 1, severity: "error", message: "Roux didn't write this file, so it doesn't overwrite it: move it away, or rename the scene." });
    }

    return { outputs: outputs, leftOut: leftOut, files: files, groups: groups };
}

//RetroFuturaGUI's predefined prefabs: source/Prefabs/<Name>/<Name>.bechaml, each in a folder of its own
async function libraryPrefabFiles(libraryFolder: string): Promise<string[]>
{
    const prefabsFolder = path.join(libraryFolder, "source", "Prefabs");
    const entries = await readdir(prefabsFolder, { withFileTypes: true }).catch(() => []);
    const files: string[] = [];

    for (const entry of entries.filter(candidate => candidate.isDirectory()).sort((left, right) => byName(left.name, right.name)))
    {
        const file = path.join(prefabsFolder, entry.name, entry.name + ".bechaml");

        if (await isFile(file))
            files.push(file);
    }

    return files;
}

//RetroFuturaGUI's own style files (.bechaml/Plan.md 7.1): its flavors in source/Flavors/, its Aesthetics in source/Aesthetics/
async function libraryStyleFiles(libraryFolder: string): Promise<string[]>
{
    const files: string[] = [];

    for (const kind of ["Flavors", "Aesthetics"])
    {
        const kindFolder = path.join(libraryFolder, "source", kind);
        const entries = await readdir(kindFolder, { withFileTypes: true }).catch(() => []);

        for (const entry of entries.filter(candidate => candidate.isFile() && ".bechaml" === path.extname(candidate.name).toLowerCase()).sort((left, right) => byName(left.name, right.name)))
            files.push(path.join(kindFolder, entry.name));
    }

    return files;
}

//Every flavor and Aesthetic known so far, by name, with the file defining it relative to the project
interface StyleNames
{
    readonly flavors: Map<string, string>;
    readonly aesthetics: Map<string, string>;
}

//Generates style files for one target and adds their names to the known ones, a name given twice being an error. The
//Flavors files go first, so an Aesthetic's entries are checked against every flavor they may borrow. Returns the
//functions RegisterStyles calls. The files their markup names go into files
function generateStyleFiles(inputs: readonly StyleInput[], folder: string, schema: Schema, assetFolders: readonly string[], conditionPlatforms: ConditionPlatforms, target: (flavorNames: ReadonlySet<string>) => StyleTarget, names: StyleNames, problems: GenerateProblem[], outputs: Map<string, string>, files: FileUse[]): string[]
{
    const registerFunctions: string[] = [];
    const isAesthetic = (input: StyleInput) => "Aesthetic" === input.document.root?.name;

    for (const input of [...inputs.filter(candidate => !isAesthetic(candidate)), ...inputs.filter(isAesthetic)])
    {
        const result = generateStyles(input, folder, schema, assetFolders, target(new Set(names.flavors.keys())), conditionPlatforms);
        const known = "Aesthetic" === result.kind ? names.aesthetics : names.flavors;
        problems.push(...result.problems);
        files.push(...result.files);
        result.outputs.forEach((text, file) => outputs.set(file, text));

        if (result.registerFunction)
            registerFunctions.push(result.registerFunction);

        for (const { name } of result.names)
        {
            const other = known.get(name);

            if (undefined !== other)
                problems.push({ file: input.file, line: 1, column: 1, severity: "error", message: ("Aesthetic" === result.kind ? "Another Aesthetic is named " : "Another Flavors file names a flavor ") + name + " already: " + other + "." });
            else
                known.set(name, path.relative(folder, input.file));
        }
    }

    return registerFunctions;
}

//RetroFuturaGUI's own flavors and Aesthetics, generated into the project's source/generated/RetroFuturaGUI/Styles/, with
//RegisterStyles in RetroFuturaGuiStyles.cpp. Their names go into names. Nothing when the library has no style files
async function libraryStyles(libraryFolder: string, folder: string, schema: Schema, conditionPlatforms: ConditionPlatforms, names: StyleNames, problems: GenerateProblem[]): Promise<{ outputs: Map<string, string>; files: readonly FileUse[]; hasStyles: boolean }>
{
    const outputs = new Map<string, string>();
    const files: FileUse[] = [];
    const inputs = await readInputs(await libraryStyleFiles(libraryFolder), problems);

    if (0 === inputs.length)
        return { outputs: outputs, files: files, hasStyles: false };

    const registerFunctions = generateStyleFiles(inputs, folder, schema, [], conditionPlatforms, flavorNames => libraryStyleTarget(folder, flavorNames), names, problems, outputs, files);
    stylesFiles(libraryStyleTarget(folder), registerFunctions).forEach((text, file) => outputs.set(file, text));

    //The library's flavors start with the name of the Aesthetic they're made for (7.1), so a project's names rarely clash
    const aestheticNames = [...names.aesthetics.keys()];

    for (const [name, file] of names.flavors)
    {
        if (!aestheticNames.some(aesthetic => name.startsWith(aesthetic)))
            problems.push({ file: path.join(folder, file), line: 1, column: 1, severity: "warning", message: "RetroFuturaGUI's flavor " + name + " doesn't start with the name of one of its Aesthetics" + (aestheticNames.length ? " (" + aestheticNames.join(", ") + ")" : "") + ", as the library's flavors do: " + (aestheticNames[0] ?? "Synthwave") + name + "." });
    }

    return { outputs: outputs, files: files, hasStyles: true };
}

async function readInputs(files: readonly string[], problems: GenerateProblem[]): Promise<SceneInput[]>
{
    const inputs: SceneInput[] = [];

    for (const file of files)
    {
        const text = await readText(file);

        if (null === text)
            problems.push({ file: file, line: 1, column: 1, severity: "error", message: "The file isn't UTF-8." });
        else if (undefined !== text)
            inputs.push({ file: file, text: text, document: parseBechaml(text) });
    }

    return inputs;
}

//What the library's predefined prefabs generate: their code goes to the project's source/generated/RetroFuturaGUI/Prefabs/,
//which RetroFuturaGUI compiles from there. Their code classes stay in the library's <Name>/code/, only read
async function libraryPrefabProject(folder: string, schema: Schema, input: SceneInput, problems: GenerateProblem[]): Promise<PrefabProject>
{
    const prefabFolder = path.dirname(input.file);
    return { folder: folder, namespace: "RetroFuturaGUI::Prefabs", schema: schema, assetFolders: [], outputFolder: path.join(folder, ...libraryPrefabsFolder.split("/")), ...await prefabCode(path.join(prefabFolder, "code"), input, problems) };
}

//Where a prefab's own code class goes, and its files as they are now: undefined while one doesn't exist yet. A file that
//isn't UTF-8 is reported and left alone.
async function prefabCode(codeFolder: string, input: SceneInput, problems: GenerateProblem[]): Promise<{ codeFolder: string; userHeader: string | undefined; userSource: string | undefined }>
{
    const name = prefabName(input.document.root) ?? path.basename(input.file, ".bechaml");
    const read = async (file: string) =>
    {
        const text = await readText(file);

        if (null === text)
            problems.push({ file: file, line: 1, column: 1, severity: "error", message: "The file isn't UTF-8." });

        return text ?? undefined;
    };

    return { codeFolder: codeFolder, userHeader: await read(path.join(codeFolder, name + "Code.hpp")), userSource: await read(path.join(codeFolder, name + "Code.cpp")) };
}

//Every prefab a scene may place, by name: RetroFuturaGUI's, whose code goes to source/generated/RetroFuturaGUI/Prefabs/,
//and the project's, whose code goes to source/generated/Prefabs/ with the scenes'. A prefab placing another is generated
//after it, so it knows that one's widgets. RetroFuturaGUI's may place only RetroFuturaGUI's, the project's either
async function prefabModels(folder: string, namespace: string, schema: Schema, assetFolders: readonly string[], conditionPlatforms: ConditionPlatforms, projectPrefabs: readonly SceneInput[], problems: GenerateProblem[], outputs: Map<string, string>): Promise<Map<string, PrefabModel>>
{
    const models = new Map<string, PrefabModel>();
    const files = new Map<string, string>();
    const generate = (input: SceneInput, project: PrefabProject) =>
    {
        const result = generatePrefab(input, { ...project, conditionPlatforms: conditionPlatforms }, models);
        problems.push(...result.problems);
        result.outputs.forEach((text, file) => outputs.set(file, text));

        if (!result.model)
            return false;

        if (models.has(result.model.name))
            problems.push({ file: input.file, line: 1, column: 1, severity: "error", message: "Another prefab is named " + result.model.name + " already: " + path.relative(folder, files.get(result.model.name) ?? "") + "." });

        models.set(result.model.name, result.model);
        files.set(result.model.name, input.file);
        return true;
    };

    const library = await readInputs(await libraryPrefabFiles(path.join(folder, libraryFolderName)), problems);
    const libraryProjects = new Map<SceneInput, PrefabProject>();

    for (const input of library)
        libraryProjects.set(input, await libraryPrefabProject(folder, schema, input, problems));

    inDependencyOrder(library, input => generate(input, libraryProjects.get(input) as PrefabProject), problems);

    const projectProjects = new Map<SceneInput, PrefabProject>();

    for (const input of projectPrefabs)
    {
        const code = await prefabCode(path.dirname(input.file), input, problems);
        projectProjects.set(input, { folder: folder, namespace: namespace + "::Prefabs", schema: schema, assetFolders: assetFolders, outputFolder: path.join(folder, ...generatedPrefabsFolder.split("/")), ...code });
    }

    inDependencyOrder(projectPrefabs, input => generate(input, projectProjects.get(input) as PrefabProject), problems);
    return models;
}

//Generates each prefab once those it places are. A prefab whose own generation failed leaves the ones placing it out, as its
//errors are reported already. Prefabs placing each other in a loop are reported where each places the next
function inDependencyOrder(inputs: readonly SceneInput[], generate: (input: SceneInput) => boolean, problems: GenerateProblem[]): void
{
    const placed = new Map<SceneInput, Element[]>(inputs.map(input => [input, placedPrefabs(input.document.root)]));
    const byName = new Map<string, SceneInput>();

    for (const input of inputs)
    {
        const name = prefabName(input.document.root);

        if (name && !byName.has(name))
            byName.set(name, input);
    }

    const done = new Set<SceneInput>();
    const failed = new Set<SceneInput>();
    let pending = [...inputs];
    let progress = true;

    while (progress && 0 < pending.length)
    {
        progress = false;

        for (const input of pending)
        {
            //Waiting for a prefab of this group still to come, itself included. One generated, or one of another group or of none, is ready
            const needs = (placed.get(input) ?? []).map(element => byName.get(element.name.slice("Prefab:".length))).filter((need): need is SceneInput => undefined !== need);

            if (needs.some(need => !done.has(need) && !failed.has(need)))
                continue;

            progress = true;

            if (needs.some(need => failed.has(need)) || !generate(input))
                failed.add(input);
            else
                done.add(input);
        }

        pending = pending.filter(input => !done.has(input) && !failed.has(input));
    }

    //What's left places itself, or a prefab that places it again
    for (const input of pending)
    {
        const lineMap = new LineMap(input.text);
        const name = prefabName(input.document.root) ?? path.basename(input.file, ".bechaml");

        for (const element of placed.get(input) ?? [])
        {
            const placedName = element.name.slice("Prefab:".length);
            const need = byName.get(placedName);

            if (!need || !pending.includes(need))
                continue;

            const position = lineMap.position(element.start);
            problems.push({ file: input.file, line: position.line, column: position.column, severity: "error", message: need === input
                ? name + " places itself; a prefab can't hold itself."
                : name + " places " + placedName + ", which places " + name + " again, directly or through another prefab; a prefab can't hold itself." });
        }
    }
}

//Every <Prefab:Name> of a prefab file, at any depth
function placedPrefabs(element: Element | undefined): Element[]
{
    if (!element)
        return [];

    return element.elements.flatMap(child => [...(child.name.startsWith("Prefab:") ? [child] : []), ...placedPrefabs(child)]);
}

//Generate's first part (Roux plan, 6.1 and 6.2): Project.bechaml becomes source/generated/Project.cmake and Roux's
//regions in CMakeLists.txt. Nothing is written while anything has an error, and an unchanged file isn't written.
//findLicense looks up the fonts a store's package is baked from. Without it they aren't checked
export async function generateProject(folder: string, findLicense?: FindLicense, convertModel?: ModelConverter): Promise<GenerateResult>
{
    const projectFile = path.join(folder, projectFileName);
    const projectText = await readText(projectFile);

    if (undefined === projectText)
        return { hasProject: false, problems: [], written: [], removed: [] };

    const problems: GenerateProblem[] = [];

    if (null === projectText)
        return { hasProject: true, problems: [{ file: projectFile, line: 1, column: 1, severity: "error", message: "The file isn't UTF-8." }], written: [], removed: [] };

    const document = parseBechaml(projectText);
    const lineMap = new LineMap(projectText);
    const at = (offset: number, severity: GenerateProblem["severity"], message: string) =>
    {
        const position = lineMap.position(offset);
        problems.push({ file: projectFile, line: position.line, column: position.column, severity: severity, message: message });
    };

    for (const diagnostic of document.diagnostics)
        at(diagnostic.start, "error", diagnostic.message);

    if (0 < problems.length)
        return { hasProject: true, problems: problems, written: [], removed: [] };

    const { values, problems: valueProblems } = readProject(document);

    for (const problem of valueProblems)
        at(problem.start, "error", problem.message);

    for (const mistake of valueMistakes(values, document))
        at(mistake.offset, "error", mistake.message);

    for (const platform of values.platforms.filter(name => discPlatforms.includes(name)))
    {
        for (const note of await assetNotes(values.platformSettings[platform], folder, values.assets))
            at(platformElementOffset(document, platform, note.field), "error" === note.severity ? "error" : "warning", note.text);
    }

    for (const platform of values.platforms.filter(name => "DiscImage" === values.platformSettings[name]?.output))
    {
        const settings = values.platformSettings[platform];

        for (const note of [...await discNotes(settings?.disc, settings?.banner, folder, values.name, values.authors), ...await layoutNotes(settings, folder, values.assets)])
        {
            if ("note" !== note.severity)
                at(discFieldOffset(document, platform, note.field), note.severity, note.text);
        }
    }

    for (const platform of values.platforms.filter(name => "DolphinDepot" === values.platformSettings[name]?.output))
    {
        const settings = values.platformSettings[platform];

        for (const note of [...await depotNotes(settings?.depot, settings?.banner, values, folder), ...(findLicense ? await fontNotes(folder, values, platform, findLicense) : [])])
        {
            if ("note" !== note.severity)
                at(depotFieldOffset(document, platform, note.field), note.severity, note.text);
        }
    }

    if (problems.some(problem => "error" === problem.severity))
        return { hasProject: true, problems: problems, written: [], removed: [] };

    const staleSchema = await schemaStaleness(folder);

    if (staleSchema)
        problems.push({ file: staleSchema, line: 1, column: 1, severity: "warning", message: "RetroFuturaGUI's headers changed since Schema.json was made: run roux schema." });

    //A platform's own <StartWindow> stands in for the project's on that platform
    const platformStartWindows = new Map(values.platforms.flatMap(platform => values.platformSettings[platform]?.startWindow ? [[platform, values.platformSettings[platform]?.startWindow ?? ""] as [string, string]] : []));
    const bitmapFonts = await platformBitmapFonts(folder, values);
    const fontTables = new Map([...bitmapFonts].map(([platform, fonts]) => [platform, fonts.map(font => font.table)] as const));
    const { outputs, leftOut, files: namedFiles, groups } = await markupOutputs(folder, values.name, values.startWindow, platformStartWindows, values.assets, values.features, projectConditionPlatforms(values), fontTables, message => at(elementOffset(document, "StartWindow"), "error", message), problems);
    const extra = new Map<string, readonly ExtraAsset[]>();

    for (const platform of values.platforms.filter(name => discPlatforms.includes(name)))
    {
        const fontFolders = (bitmapFonts.get(platform) ?? []).map(font => path.posix.dirname(font.table)); //these are in the program already
        const assets = await extraAssets(folder, values.assets, values.platformSettings[platform]?.extraAssets ?? []);
        extra.set(platform, assets.filter(asset => !fontFolders.includes(path.posix.dirname(asset.file))));
    }

    const extraUse = (platform: string, asset: ExtraAsset): FileUse =>
    {
        const { line, column } = lineMap.position(platformElementOffset(document, platform, "ExtraAssets", asset.index));
        return { file: asset.file, source: asset.source, kind: assetKinds[path.extname(asset.file).toLowerCase()], platforms: [platform], isRepeated: false, linePlatforms: [], markup: projectFile, line: line, column: column };
    };

    const usesWith = (extensions: readonly string[], left: (asset: ExtraAsset) => boolean) => new Map([...new Set([...namedFiles.keys(), ...extra.keys()])].map(platform => [platform,
    [
        ...(namedFiles.get(platform) ?? []),
        ...(extra.get(platform) ?? []).filter(asset => extensions.includes(path.extname(asset.file).toLowerCase()) && !left(asset)).map(asset => extraUse(platform, asset))
    ]] as const));

    //A model brings its own pictures, so a folder with both doesn't bring them a second time
    const modelUses = usesWith(convertedModels, () => false);
    const models = await embedModels(folder, modelUses, convertModel);
    const isOfModel = (asset: ExtraAsset) => !asset.isNamed && path.relative(folder, asset.source).split(path.sep).join("/") in models.sources;
    const pictureUses = usesWith(convertedPictures, isOfModel);
    const isBeside = (platform: string) => "BesideApp" === assetPlaceOf(values.platformSettings[platform]);
    const pictures = await embedPictures(folder, pictureUses);
    const audio = await embedAudio(folder, namedFiles);
    problems.push(...models.problems, ...pictures.problems, ...audio.problems);

    const embedded = new Map<string, readonly EmbeddedAsset[]>();
    const beside = new Map<string, readonly EmbeddedAsset[]>();

    for (const platform of new Set([...bitmapFonts.keys(), ...pictures.byPlatform.keys(), ...models.byPlatform.keys(), ...audio.byPlatform.keys(), ...extra.keys()]))
    {
        const fonts = (bitmapFonts.get(platform) ?? []).map(font => ({ place: font.folder, runtimeName: path.posix.dirname(font.table) }));
        const copied = (extra.get(platform) ?? []).filter(asset => ![...convertedModels, ...convertedPictures].includes(path.extname(asset.file).toLowerCase()) && !isOfModel(asset));
        const named = (audio.byPlatform.get(platform) ?? []).filter(file => !copied.some(asset => file.runtimeName === asset.file)); //<ExtraAssets> may list it too
        const assets = platformAssets(platform, isBeside(platform), [pictures, models], [...copied.map(asset => ({ place: path.relative(folder, asset.source).split(path.sep).join("/"), runtimeName: asset.file })), ...named]);
        const extraUses = copied.map(asset => extraUse(platform, asset));
        const uses = [...(pictureUses.get(platform) ?? []), ...extraUses];

        for (const { name, message } of assetNameMistakes(assets, isBeside(platform) ? "BesideApp" : "InProgram"))
        {
            //A model's own picture is named nowhere, so that one is reported at the platform
            const use = uses.find(candidate => name === candidate.file || name.startsWith(candidate.file + "."));

            if (use)
                problems.push({ file: use.markup, line: use.line, column: use.column, severity: "error", message: message });
            else
                at(platformElementOffset(document, platform, "ExtraAssets"), "error", message);
        }

        if (!isBeside(platform))
        {
            const audioFiles = [...copied.map(asset => asset.source).filter(isAudio), ...named.map(file => path.join(folder, ...file.place.split("/")))];
            const audioSizes = await Promise.all(audioFiles.map(async file => (await stat(file)).size));
            const problem = memoryProblem(platform,
            [
                { name: "pictures", size: pictures.sizes.get(platform) ?? 0, use: pictureUses.get(platform)?.filter(use => "Texture" === use.kind).at(-1) },
                { name: "models", size: models.sizes.get(platform) ?? 0, use: modelUses.get(platform)?.filter(use => "Model" === use.kind).at(-1) },
                { name: "audio", size: audioSizes.reduce((sum, size) => sum + size, 0), use: [...(namedFiles.get(platform) ?? []), ...extraUses].filter(use => isAudio(use.file)).at(-1) }
            ]);

            if (problem)
                problems.push(problem);
        }

        embedded.set(platform, [...fonts, ...(isBeside(platform) ? [] : assets)]);

        if (!isBeside(platform))
        {
            beside.set(platform, []);
            continue;
        }

        const settings = values.platformSettings[platform];
        const layout = settings?.disc?.layout ?? [];
        const allNamed = [...(namedFiles.get(platform) ?? []), ...(extra.get(platform) ?? [])].map(use => use.file);
        const { order, unusedEntries } = besideOrder(assets, models, groups.get(platform), allNamed, layout.map(name => runtimeName(name, values.assets)));
        beside.set(platform, order);

        for (const index of "DiscImage" === settings?.output ? unusedEntries : [])
            at(layoutEntryOffset(document, platform, index), "warning", layout[index] + " isn't on the disc: no scene shown there names it, and <ExtraAssets> doesn't list it.");
    }

    const stale = await staleFiles(folder, outputs);
    const files = { ...await projectFiles(folder, values, [...outputs.keys()], stale, leftOut), embedded: embedded, beside: beside };

    for (const missing of values.assets.filter(asset => !files.assetFolders.includes(asset)))
        at(elementOffset(document, "Assets"), "warning", "The asset folder " + missing + " doesn't exist, so the build copies nothing from it.");

    outputs.set(path.join(folder, ...projectCMakePath.split("/")), projectCMakeText(values, files));

    const cmakeListsFile = path.join(folder, "CMakeLists.txt");
    const cmakeLists = await readText(cmakeListsFile);
    const regions = cmakeRegions(values, files);

    if (null === cmakeLists)
    {
        problems.push({ file: cmakeListsFile, line: 1, column: 1, severity: "error", message: "The file isn't UTF-8." });
    }
    else if (undefined === cmakeLists)
    {
        outputs.set(cmakeListsFile, newCMakeListsText(regions));
    }
    else
    {
        const update = updateRegions(cmakeLists, regions, "CMakeLists.txt");

        for (const problem of update.problems)
            problems.push({ file: cmakeListsFile, line: problem.line, column: 1, severity: problem.severity, message: problem.message });

        if (undefined !== update.text)
            outputs.set(cmakeListsFile, update.text);
    }

    if (problems.some(problem => "error" === problem.severity))
        return { hasProject: true, problems: problems, written: [], removed: [] };

    const written: string[] = [];

    for (const [file, text] of outputs)
    {
        if (text === await readText(file))
            continue;

        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, text, "utf8");
        written.push(file);
    }

    written.push(...await writeConverted(pictures), ...await writeConverted(models));

    for (const file of stale)
        await rm(file, { force: true });

    //Kept after the writes, so it holds CMakeLists.txt as Roux left it. It isn't reported: it's Roux's own bookkeeping.
    const inputsFile = path.join(folder, ...inputsPath.split("/"));
    const inputs = await inputsText(folder, { ...audio.sources, ...models.sources, ...pictures.sources });

    if (inputs !== await readText(inputsFile))
        await writeFile(inputsFile, inputs, "utf8");

    return { hasProject: true, problems: problems, written: written, removed: [...stale, ...pictures.stale, ...models.stale] };
}

//Values that read fine but can't be generated from, such as a version written by hand that isn't one. The Project tab
//never writes them; a hand edit can.
function valueMistakes(values: ProjectValues, document: Document): { offset: number; message: string }[]
{
    const checks: [ProjectEdit, string][] =
    [
        [{ key: "name", value: values.name }, "Name"],
        [{ key: "version", value: values.version }, "Version"],
        [{ key: "cmakeVersion", value: values.cmakeVersion }, "CMakeVersion"],
        [{ key: "platforms", value: values.platforms }, "Platforms"],
        [{ key: "features", value: values.features }, "Features"],
        [{ key: "assets", value: values.assets }, "Assets"]
    ];

    const mistakes: { offset: number; message: string }[] = [];

    for (const [edit, element] of checks)
    {
        const mistake = projectEditMistake(edit);

        if (mistake)
            mistakes.push({ offset: elementOffset(document, element), message: "<" + element + ">: " + mistake });
    }

    if (0 === values.platforms.length)
        mistakes.push({ offset: elementOffset(document, "Platforms"), message: "<Platforms> lists no platform, so there's nothing to build." });

    for (const platform of values.platforms)
    {
        const settings = values.platformSettings[platform];
        const mistake = settings ? projectEditMistake({ key: "platform", platform: platform, value: settings }) : "";

        if (mistake)
            mistakes.push({ offset: elementOffset(document, platform), message: "<" + platform + ">: " + mistake });
    }

    return mistakes;
}

//A console's converted pictures and models and the files copied as they are by where they are in the project and how the app finds
//them. Beside the app a converted one shows by its ending what it is, and RetroFuturaGUI adds that when it looks for it
function platformAssets(platform: string, isBeside: boolean, converted: readonly ConvertedFiles[], copied: readonly EmbeddedAsset[]): EmbeddedAsset[]
{
    const files = converted.flatMap(kind => kind.byPlatform.get(platform) ?? []);
    return [...files.map(file => ({ place: file.file, runtimeName: isBeside ? besideName(file) : file.runtimeFile })), ...copied];
}

function besideName(file: ConvertedFile): string
{
    return file.runtimeFile + path.extname(file.file);
}

//The files beside an app in their order on its disc, and which entries of <Layout> brought none.
//named. Every file the markup or <ExtraAssets> names. layout. The entries by their names in the app
function besideOrder(assets: readonly EmbeddedAsset[], models: ConvertedModels, groups: FileGroups | undefined, named: readonly string[], layout: readonly (string | undefined)[]): { readonly order: readonly EmbeddedAsset[]; readonly unusedEntries: readonly number[] }
{
    const byName = new Map(assets.map(asset => [asset.runtimeName, asset]));
    const filesOf = (file: string) => [...(models.filesOf.get(file) ?? []).map(besideName), file + convertedExtension, file].filter(name => byName.has(name));
    const allOf = (uses: readonly FileUse[]) => uses.flatMap(use => filesOf(use.file));
    const names = [...byName.keys()];
    const listed = layout.map(entry => undefined === entry ? [] : [...named.filter(file => isListed(entry, file)).flatMap(filesOf), ...names.filter(name => isListed(entry, name))]);
    const order = discOrder({ names: names, anywhere: allOf(groups?.anywhere ?? []), scenes: (groups?.scenes ?? []).map(allOf), listed: listed });
    return { order: order.flatMap(name => byName.get(name) ?? []), unusedEntries: [...listed.keys()].filter(index => 0 === listed[index]?.length) };
}

//What a console's program carries when that takes much of its memory. Reported where the last file of the largest kind is named
function memoryProblem(platform: string, kinds: readonly { name: string; size: number; use: FileUse | undefined }[]): GenerateProblem | undefined
{
    const carried = kinds.filter(kind => 0 < kind.size);
    const total = carried.reduce((sum, kind) => sum + kind.size, 0);
    const use = [...carried].sort((left, right) => right.size - left.size).find(kind => kind.use)?.use;

    if (largeTotal >= total || !use)
        return undefined;

    const names = carried.map(kind => kind.name);
    const listed = 1 < names.length ? names.slice(0, -1).join(", ") + " and " + names.at(-1) : names[0];
    const advice = names.includes("audio") ? "Beside the app (<AssetPlace>), audio is read a little at a time instead." : "Smaller ones, or fewer, leave more to the app.";
    return { file: use.markup, line: use.line, column: use.column, severity: "warning", message: "The " + platform + "'s " + listed + ("audio" === listed ? " takes " : " take ") + (total / 1024 / 1024).toFixed(1) + " MB of its memory, which holds the whole program too. " + advice };
}

//The names that can't be, with why
function assetNameMistakes(assets: readonly EmbeddedAsset[], place: AssetPlace): { name: string; message: string }[]
{
    const mistakes: { name: string; message: string }[] = [];
    const known = new Map<string, string>();

    for (const { runtimeName: name } of assets)
    {
        const mistake = assetNameMistake(name, place);
        const other = known.get(name.toLowerCase());
        known.set(name.toLowerCase(), name);

        if (mistake)
            mistakes.push({ name: name, message: mistake });
        else if (other && "BesideApp" === place)
            mistakes.push({ name: name, message: other + " and " + name + " can't both lie beside the app, as not every disc or card tells upper from lower case." });
    }

    return mistakes;
}

function elementOffset(document: Document, name: string): number
{
    const root = document.root;
    return (root && findChild(root, { name: name }))?.start ?? root?.start ?? 0;
}

//An element in a platform's block, or the block where it has none. index. An entry of its list
function platformElementOffset(document: Document, platform: string, name: string, index?: number): number
{
    const block = document.root && findChild(document.root, { name: platform });
    const element = block && findChild(block, { name: name });
    const entry = undefined !== index && "List" === element?.value?.kind ? element.value.items[index] : undefined;
    return entry?.start ?? element?.start ?? block?.start ?? 0;
}

function layoutEntryOffset(document: Document, platform: string, index: number): number
{
    const block = document.root && findChild(document.root, { name: platform });
    const disc = block && findChild(block, { name: "Disc" });
    const value = disc && findChild(disc, { name: "Layout" })?.value;
    return ("List" === value?.kind ? value.items[index]?.start : undefined) ?? disc?.start ?? 0;
}

//Roux's C++ files and the folders holding its headers, in a fixed order so Project.cmake only changes with them: those
//in source/generated/ now and those this Generate writes there. The user's files in source/code/ are found by CMake
//while building.
async function projectFiles(folder: string, values: ProjectValues, planned: readonly string[], stale: readonly string[], leftOut: ReadonlyMap<string, readonly string[]>): Promise<Omit<ProjectFiles, "embedded" | "beside">>
{
    const sources: string[] = [];
    const includeDirectories = ["source", generatedFolder, "source/code"];
    const generated = path.join(folder, ...generatedFolder.split("/"));
    //RetroFuturaGUI's generated files are compiled by the library, which finds them through RETROFUTURAGUI_GENERATED_DIR
    const library = path.join(folder, ...libraryGeneratedFolder.split("/")) + path.sep;
    const present = (await filesUnder(generated)).filter(file => !stale.includes(file));
    const all = [...new Set([...present, ...planned.filter(file => file.startsWith(generated + path.sep))])].filter(file => !file.startsWith(library)).sort(byName);

    for (const file of all)
    {
        const relative = path.relative(folder, file).split(path.sep).join("/");
        const extension = path.extname(file).toLowerCase();

        if (sourceExtensions.includes(extension))
            sources.push(relative);

        const directory = path.posix.dirname(relative);

        if (headerExtensions.includes(extension) && !includeDirectories.includes(directory))
            includeDirectories.push(directory);
    }

    const assetFolders: string[] = [];

    for (const asset of values.assets)
    {
        if (await isDirectory(path.join(folder, ...asset.split("/"))))
            assetFolders.push(asset);
    }

    return { sources: sources, includeDirectories: includeDirectories, assetFolders: assetFolders, leftOut: leftOut };
}

//Every file under the folder, sorted, skipping hidden folders and other tools' output; none when it doesn't exist.
async function filesUnder(folder: string): Promise<string[]>
{
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    const files: string[] = [];

    for (const entry of [...entries].sort((first, second) => byName(first.name, second.name)))
    {
        const full = path.join(folder, entry.name);

        if (entry.isDirectory())
        {
            if (!entry.name.startsWith(".") && !skippedFolders.includes(entry.name))
                files.push(...await filesUnder(full));
        }
        else if (entry.isFile())
        {
            files.push(full);
        }
    }

    return files;
}

//Files in source/generated/ that Roux wrote (they start with its mark) and this Generate doesn't write any more, such as a
//renamed scene's: they go, so they're neither compiled nor left behind. A file without the mark stays.
async function staleFiles(folder: string, outputs: ReadonlyMap<string, string>): Promise<string[]>
{
    const stale: string[] = [];

    for (const file of await filesUnder(path.join(folder, ...generatedFolder.split("/"))))
    {
        if (outputs.has(file))
            continue;

        const text = await readText(file);

        if ("string" === typeof text && text.startsWith(generatedMark))
            stale.push(file);
    }

    return stale;
}

function byName(first: string, second: string): number
{
    return first < second ? -1 : first > second ? 1 : 0;
}

async function isDirectory(folder: string): Promise<boolean>
{
    return (await stat(folder).catch(() => undefined))?.isDirectory() ?? false;
}

//A missing file is undefined; a file that isn't UTF-8 is null.
async function readText(file: string): Promise<string | undefined | null>
{
    const bytes = await readFile(file).catch(() => undefined);

    if (!bytes)
        return undefined;

    try
    {
        return decoder.decode(bytes);
    }
    catch
    {
        return null;
    }
}

async function isFile(file: string): Promise<boolean>
{
    return (await stat(file).catch(() => undefined))?.isFile() ?? false;
}

//The Schema.json Generate reads, when the library's headers no longer match the hash it was made from; undefined when they
//do, or when there's no Schema.json to compare.
async function schemaStaleness(folder: string): Promise<string | undefined>
{
    const libraryFolder = path.join(folder, libraryFolderName);
    const file = await schemaFile(folder);
    const text = await readText(file);

    if (!text)
        return undefined;

    const madeFrom = (JSON.parse(text) as { headersHash?: string }).headersHash;
    return madeFrom === await headersHash(path.join(libraryFolder, "source")) ? undefined : file;
}
