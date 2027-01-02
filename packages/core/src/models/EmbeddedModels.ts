//The models a console's program carries. The ones the markup it shows names converted to what its GPU draws with the pictures
//on them. They lie in source/generated/Models/ under the names they open by and are built in like the pictures
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { GenerateProblem } from "../generate/Generator.js";
import type { FileUse } from "../generate/MarkupGenerator.js";
import { convertedExtension, plgnExtension, staleConverted, type ConvertedFile, type ConvertedFiles } from "../pictures/ConvertedFiles.js";
import { convert, isConverted as isConvertedPicture } from "../pictures/EmbeddedPictures.js";
import { gxPlatforms } from "../project/Catalog.js";
import { plgnMark, type ModelConverter } from "./Polygonomicon.js";

export const embeddedModelsFolder = "source/generated/Models";

//Ends the name of a model's picture in the program. The same one shown by an Image is converted differently
const modelPictureEnding = ".model";

//A model, converted once for all consoles.
interface ConvertedModel
{
    readonly files: readonly ConvertedFile[]; //itself, then its pictures, as the app reads them
    readonly sizes: ReadonlyMap<string, number>; //by the name in the program
    readonly mistakes: readonly string[]; //each what a warning says, with {platform} for the console's name
    readonly isProgramMissing?: boolean;
}

export interface ConvertedModels extends ConvertedFiles
{
    readonly filesOf: ReadonlyMap<string, readonly ConvertedFile[]>; //each model with its pictures, by the model's name in the app
}

//uses. Per platform as the files named by the markup it shows. converter. Undefined where nothing can convert a model.
export async function embedModels(folder: string, uses: ReadonlyMap<string, readonly FileUse[]>, converter: ModelConverter | undefined): Promise<ConvertedModels>
{
    const problems: GenerateProblem[] = [];
    const converted = new Map<string, Buffer>();
    const byPlatform = new Map<string, readonly ConvertedFile[]>();
    const sources: Record<string, string> = {};
    const totals = new Map<string, number>();
    const models = new Map<string, ConvertedModel>();

    const warn = (use: FileUse, message: string) =>
    {
        if (!problems.some(problem => problem.file === use.markup && problem.line === use.line && problem.column === use.column && problem.message === message))
            problems.push({ file: use.markup, line: use.line, column: use.column, severity: "warning", message: message });
    };

    for (const platform of gxPlatforms)
    {
        const files = new Map<string, ConvertedFile>();
        const sizes = new Map<string, number>();

        for (const use of uses.get(platform) ?? [])
        {
            if ("Model" !== use.kind)
                continue;

            const model = models.get(use.file) ?? await convertModel(folder, use, converter, converted, sources);
            models.set(use.file, model);
            model.mistakes.forEach(mistake => warn(use, mistake.replaceAll("{platform}", platform)));

            if (model.isProgramMissing)
                break; //the other models can't be converted either, so one warning says it

            model.files.forEach(file => files.set(file.runtimeFile, file));
            model.sizes.forEach((size, name) => sizes.set(name, size));

            if (0 < model.files.length && use.linePlatforms.includes(platform))
                warn(use, "The " + platform + " doesn't draw a model's wireframe yet, so " + use.file + " shows without its lines there.");
        }

        totals.set(platform, [...sizes.values()].reduce((sum, size) => sum + size, 0));

        if (0 < files.size)
            byPlatform.set(platform, [...files.values()].sort((left, right) => left.runtimeFile < right.runtimeFile ? -1 : 1));
    }

    const stale = await staleConverted(folder, embeddedModelsFolder, byPlatform, bytes => isConvertedModel(bytes) || isConvertedPicture(bytes));
    return { byPlatform: byPlatform, converted: converted, sources: sources, stale: stale, sizes: totals, problems: problems, filesOf: new Map([...models].map(([name, model]) => [name, model.files])) };
}

async function convertModel(folder: string, use: FileUse, converter: ModelConverter | undefined, converted: Map<string, Buffer>, sources: Record<string, string>): Promise<ConvertedModel>
{
    const none = { files: [], sizes: new Map<string, number>() };
    const target: ConvertedFile = { file: embeddedModelsFolder + "/" + use.file + plgnExtension, runtimeFile: use.file };
    const remember = (source: string, file: string) => { sources[path.relative(folder, source).split(path.sep).join("/")] = file; };

    if (".obj" !== path.extname(use.source).toLowerCase())
        return { ...none, mistakes: ["Only OBJ models are converted for the {platform} so far, so " + use.file + " stays out there. Export it as .obj!"] };

    //The file's name in the app has the asset folder's name in front instead of the folder itself.
    const root = path.join(use.source, ...use.file.split("/").slice(1).map(() => ".."));
    const model = converter ? await converter(use.source, root) : { problem: "There's nothing here to convert them with.", isProgramMissing: true };

    if ("problem" in model)
    {
        //Without the program the next Generate tries again, as the converted file isn't there. Else it waits for another model
        remember(use.source, model.isProgramMissing ? target.file : "");
        return { ...none, isProgramMissing: model.isProgramMissing, mistakes: [model.isProgramMissing ? "The {platform} shows no models for now, as they can't be converted. " + model.problem : use.file + " can't be converted for the {platform}, so it stays out there. " + model.problem] };
    }

    const mistakes: string[] = [];
    const files = new Map<string, ConvertedFile>();
    const sizes = new Map<string, number>();
    const withoutPicture = (name: string, reason: string) => mistakes.push("The picture " + name + " of " + use.file + reason + " Its meshes show their material's color there.");

    for (const name of model.pictures)
    {
        const runtimeName = path.posix.join(path.posix.dirname(use.file), name);
        const picture: ConvertedFile = { file: embeddedModelsFolder + "/" + runtimeName + convertedExtension, runtimeFile: runtimeName + modelPictureEnding };
        const absolute = path.join(path.dirname(use.source), name);
        const size = await convert(folder, absolute, picture, converted, true);
        remember(absolute, undefined === size ? "" : picture.file);

        if (undefined === size)
        {
            withoutPicture(name, " can't be converted for the {platform}. It isn't a PNG or JPEG, or seems damaged.");
            continue;
        }

        files.set(picture.runtimeFile, picture);
        sizes.set(picture.runtimeFile, size);
    }

    for (const name of model.missingPictures)
    {
        withoutPicture(name, " is missing.");
        remember(path.join(path.dirname(use.source), name), ""); //so it's noticed when it's added
    }

    const file = path.join(folder, ...target.file.split("/"));

    if (!(await readFile(file).catch(() => undefined))?.equals(model.bytes))
        converted.set(file, model.bytes);

    sizes.set(target.runtimeFile, model.bytes.length);
    [use.source, ...model.files].forEach(source => remember(source, target.file));
    return { files: [target, ...files.values()], sizes: sizes, mistakes: mistakes };
}

const isConvertedModel = (bytes: Buffer) => plgnMark === bytes.toString("latin1", 0, plgnMark.length);
