import type { AssetView, BitmapFontSource, FontClash, FontLicense, FontSource } from "@retrofuturagui/roux-protocol";
import { BuildSession, buildSteps, type BuildContext } from "./build/BuildSession.js";
import { depotCatalog } from "./depot/DepotChecks.js";
import { fontNotes } from "./depot/FontNotes.js";
import { discCatalog } from "./disc/DiscCatalog.js";
import { BitmapFonts } from "./fonts/BitmapFonts.js";
import { encodingCoverage } from "./fonts/Encodings.js";
import { fontCartographer } from "./fonts/FontCartographer.js";
import { FontSession } from "./fonts/FontSession.js";
import { GoogleFonts } from "./fonts/GoogleFonts.js";
import { InstalledFonts, rouxFolder } from "./fonts/InstalledFonts.js";
import { InvalidParamsError, JsonRpcServer } from "./JsonRpcServer.js";
import { polygonomicon, type MakeModelConverter } from "./models/Polygonomicon.js";
import { isAppEdit } from "./project/AppSettingsFile.js";
import { AssetSession } from "./project/Assets.js";
import { isBitmapFontBlock, isBitmapFontRecipe, isBitmapFontSource } from "./project/BitmapFontFile.js";
import { bitmapEncodings, hostPlatform } from "./project/Catalog.js";
import { isProjectEdit, minimumCMakeVersion, projectEditMistake } from "./project/ProjectFile.js";
import { ProjectSession } from "./project/ProjectSession.js";
import { currentEnvironment, type MachineEnvironment } from "./setup/Environment.js";
import { systemFixRunner, type FixRunner } from "./setup/FixRunner.js";
import { machineFilePath, MachineSettings } from "./setup/Machine.js";
import { SetupChecks, type SetupContext } from "./setup/SetupChecks.js";

//RetroFuturaGUI's own cmake_minimum_required. Every later CMake is accepted. Used while Project.bechaml gives no valid CMakeVersion
export const defaultCMakeVersion = minimumCMakeVersion;

export interface CoreOptions
{
    projectFolder?: string;
    machineFile?: string; //Machine.bechaml. The user's profile by default
    fixRunner?: FixRunner; //What runs fixes. Tests pass one that installs nothing
    rouxFolder?: string; //where PlatformBridge, FontCartographer and Polygonomicon are built, for the installed fonts, the bitmap fonts and the models. Roux's own folder by default
}

const fontSources: readonly string[] = ["project", "installed", "google"] satisfies FontSource[];
const fontClashes: readonly string[] = ["replace", "keepBoth", "skip"] satisfies FontClash[];
const assetViews: readonly string[] = ["pictures", "audio", "models", "bitmapFonts"] satisfies AssetView[];
const isAssetView = (view: unknown): view is AssetView | undefined => undefined === view || assetViews.includes(view as string);
const isSubfolder = (subfolder: unknown): subfolder is string | undefined => undefined === subfolder || "string" === typeof subfolder;

//Every method the UI can call, behind one JSON-RPC server. Hosts only carry its messages
export class Core
{
    readonly server = new JsonRpcServer();
    readonly modelConverter: MakeModelConverter;
    private readonly _environment: MachineEnvironment;
    private readonly _project: ProjectSession | undefined;
    private readonly _assets: AssetSession | undefined;
    private readonly _fonts: FontSession | undefined;
    private readonly _bitmapFonts: BitmapFonts | undefined;
    private readonly _setup: SetupChecks;
    private readonly _build: BuildSession;

    //Without a project folder, only Setup works; the project methods answer that there's no project
    constructor(environment: MachineEnvironment = currentEnvironment(), options: CoreOptions = {})
    {
        this._environment = environment;

        if (undefined !== options.projectFolder)
        {
            const project = new ProjectSession(options.projectFolder, hostPlatform(environment.platform), snapshot => this.server.emit("project.changed", snapshot));
            this._project = project;
            const assetFolders = async () => (await project.load()).project.values?.assets ?? [];
            const audioSettings = async () =>
            {
                const values = (await project.load()).project.values;
                return { hasTrackerModules: values ? values.features.includes("TrackerModules") : true, allowsNonRoyaltyFreeCodecs: values?.allowNonRoyaltyFreeCodecs ?? false, platforms: values?.platforms ?? [] };
            };
            this._assets = new AssetSession(options.projectFolder, assetFolders, audioSettings);
            const installed = new InstalledFonts(environment, options.rouxFolder ?? rouxFolder, options.projectFolder, async () => this._setup.chosenTools(await this.setupContext(), ["CMake", "Ninja", "Compiler"]),
                text => this.server.emit("fonts.progress", { source: "installed", text: text }));
            const fonts = new FontSession(options.projectFolder, assetFolders, environment, installed, new GoogleFonts());
            this._fonts = fonts;
            const bitmapProgress = (text: string) => this.server.emit("bitmapFonts.progress", { text: text });
            const bake = fontCartographer(environment, options.rouxFolder ?? rouxFolder, options.projectFolder, async () => this._setup.chosenTools(await this.setupContext(), ["CMake", "Ninja", "Compiler", "VCPKG_ROOT"]), bitmapProgress);
            this._bitmapFonts = new BitmapFonts(options.projectFolder, assetFolders, (font, owner) => fonts.sourceFace(font, owner), bake, bitmapProgress);
        }

        const machine = new MachineSettings(options.machineFile ?? machineFilePath(environment));
        this._setup = new SetupChecks(environment, machine, options.fixRunner ?? systemFixRunner(environment), (event, params) => this.server.emit(event, params));

        this.server.register("setup.runChecks", async () => ({ checks: await this._setup.run(await this.setupContext()) }));

        this.server.register("setup.choose", async params =>
        {
            if ("string" !== typeof params?.component || "string" !== typeof params.path)
                throw new InvalidParamsError("setup.choose needs a component and a path.");

            return this._setup.choose(params.component, params.path, await this.setupContext());
        });

        this.server.register("setup.runFix", async params =>
        {
            if ("string" !== typeof params?.component || "string" !== typeof params.fixId)
                throw new InvalidParamsError("setup.runFix needs a component and a fix id.");

            return this._setup.runFix(params.component, params.fixId, await this.setupContext());
        });

        this.modelConverter = polygonomicon(environment, options.rouxFolder ?? rouxFolder, options.projectFolder, async () => this._setup.chosenTools(await this.setupContext(), ["CMake", "Ninja", "Compiler"]));
        this._build = new BuildSession(environment, this._setup, () => this.buildContext(), (event, params) => this.server.emit(event, params), font => this.sourceLicense(font), this.modelConverter);
        this.server.register("build.load", () => this._build.load());
        this.server.register("build.stop", () => this._build.stop());
        this.server.register("build.clean", () => this._build.clean());

        this.server.register("build.setTarget", params =>
        {
            if ("string" !== typeof params?.platform || "string" !== typeof params.buildType)
                throw new InvalidParamsError("build.setTarget needs a platform and a build type.");

            if (undefined !== params.device && "string" !== typeof params.device)
                throw new InvalidParamsError("build.setTarget's device is a device's id.");

            if (undefined !== params.runAsAdmin && "boolean" !== typeof params.runAsAdmin)
                throw new InvalidParamsError("build.setTarget's runAsAdmin is true or false.");

            return this._build.setTarget(params.platform, params.buildType, params.device, params.runAsAdmin);
        });

        this.server.register("build.start", params =>
        {
            if (!Array.isArray(params?.steps) || !params.steps.every(step => buildSteps.includes(step)))
                throw new InvalidParamsError("build.start needs steps out of " + buildSteps.join(", ") + ".");

            if (undefined !== params.isDebugging && "boolean" !== typeof params.isDebugging)
                throw new InvalidParamsError("build.start's isDebugging is true or false.");

            return this._build.start(params.steps, params.isDebugging);
        });

        this.server.register("project.load", () => this.project().load());
        this.server.register("disc.catalog", async () => discCatalog());

        this.server.register("depot.catalog", async () => depotCatalog());

        this.server.register("depot.fontNotes", async params =>
        {
            if ("string" !== typeof params?.platform)
                throw new InvalidParamsError("depot.fontNotes needs a platform.");

            const { folder, project } = await this.project().load();
            return { notes: project.values ? await fontNotes(folder, project.values, params.platform, font => this.sourceLicense(font)) : [] };
        });

        this.server.register("project.create", () => this.project().createProject());
        this.server.register("app.create", () => this.project().createApp());

        this.server.register("project.edit", params =>
        {
            if (!isProjectEdit(params?.edit))
                throw new InvalidParamsError("edit isn't a Project edit.");

            return this.project().editProject(params.edit);
        });

        this.server.register("app.edit", params =>
        {
            if (!isAppEdit(params?.edit))
                throw new InvalidParamsError("edit isn't an App Settings edit.");

            return this.project().editApp(params.edit);
        });

        this.server.register("assets.list", params =>
        {
            if (!isAssetView(params?.view))
                throw new InvalidParamsError("assets.list takes a view: " + assetViews.join(", ") + ".");

            return this.assets().list(params?.view);
        });

        this.server.register("assets.preview", params =>
        {
            if ("string" !== typeof params?.folder || "string" !== typeof params.path)
                throw new InvalidParamsError("assets.preview needs a folder and a path.");

            return this.assets().preview(params.folder, params.path);
        });

        this.server.register("assets.audioInfo", params =>
        {
            if ("string" !== typeof params?.folder || "string" !== typeof params.path)
                throw new InvalidParamsError("assets.audioInfo needs a folder and a path.");

            return this.assets().audioInfo(params.folder, params.path);
        });

        this.server.register("assets.modelInfo", params =>
        {
            if ("string" !== typeof params?.folder || "string" !== typeof params.path)
                throw new InvalidParamsError("assets.modelInfo needs a folder and a path.");

            return this.assets().modelInfo(params.folder, params.path);
        });

        this.server.register("assets.read", params =>
        {
            if ("string" !== typeof params?.folder || "string" !== typeof params.path || "number" !== typeof params.offset)
                throw new InvalidParamsError("assets.read needs a folder, a path and an offset.");

            return this.assets().read(params.folder, params.path, params.offset);
        });

        this.server.register("assets.clashes", params =>
        {
            if (!Array.isArray(params?.names) || !params.names.every(name => "string" === typeof name) || !isAssetView(params.view) || !isSubfolder(params.subfolder))
                throw new InvalidParamsError("assets.clashes needs names, and takes a view and a subfolder.");

            return this.assets().clashes(params.names, params.view, params.subfolder);
        });

        this.server.register("assets.uploadStart", params =>
        {
            if ("string" !== typeof params?.name || ("replace" !== params.onClash && "keepBoth" !== params.onClash) || !isAssetView(params.view) || !isSubfolder(params.subfolder))
                throw new InvalidParamsError("assets.uploadStart needs a name and onClash, replace or keepBoth, and takes a view and a subfolder.");

            return this.assets().uploadStart(params.name, params.onClash, params.view, params.subfolder);
        });

        this.server.register("assets.uploadChunk", params =>
        {
            if ("string" !== typeof params?.uploadId || "string" !== typeof params.data)
                throw new InvalidParamsError("assets.uploadChunk needs an uploadId and data.");

            return this.assets().uploadChunk(params.uploadId, params.data);
        });

        this.server.register("assets.uploadEnd", params =>
        {
            if ("string" !== typeof params?.uploadId)
                throw new InvalidParamsError("assets.uploadEnd needs an uploadId.");

            return this.assets().uploadEnd(params.uploadId);
        });

        this.server.register("fonts.list", params =>
        {
            if (!fontSources.includes(params?.source))
                throw new InvalidParamsError("fonts.list needs a source: " + fontSources.join(", ") + ".");

            return this.fonts().list(params.source);
        });

        this.server.register("fonts.sample", params =>
        {
            if (!fontSources.includes(params?.source) || "string" !== typeof params.family)
                throw new InvalidParamsError("fonts.sample needs a source and a family.");

            return this.fonts().sample(params.source, params.family);
        });

        this.server.register("fonts.coverage", params =>
        {
            if (!fontSources.includes(params?.source) || "string" !== typeof params.family)
                throw new InvalidParamsError("fonts.coverage needs a source and a family.");

            return this.fonts().coverage(params.source, params.family);
        });

        this.server.register("fonts.license", params =>
        {
            if (!fontSources.includes(params?.source) || "string" !== typeof params.family)
                throw new InvalidParamsError("fonts.license needs a source and a family.");

            return this.fonts().license(params.source, params.family);
        });

        this.server.register("fonts.blocks", async () => this.fonts().blocks());

        this.server.register("fonts.covering", params =>
        {
            if (!fontSources.includes(params?.source) || !Array.isArray(params.blocks) || !params.blocks.every(block => "string" === typeof block))
                throw new InvalidParamsError("fonts.covering needs a source and the names of Unicode blocks.");

            return this.fonts().covering(params.source, params.blocks);
        });

        this.server.register("fonts.faces", params =>
        {
            if ("project" !== params?.source && "installed" !== params?.source)
                throw new InvalidParamsError("fonts.faces needs a source: project or installed.");

            return this.fonts().faces(params.source);
        });

        this.server.register("fonts.blockCoverage", params =>
        {
            if (!isBitmapFontBlock(params?.font))
                throw new InvalidParamsError("fonts.blockCoverage needs a font: its block, and a file or an installed family with its style.");

            if (undefined !== params.fallbacks && !(Array.isArray(params.fallbacks) && params.fallbacks.every(isBitmapFontSource)))
                throw new InvalidParamsError("fonts.blockCoverage takes fallbacks as fonts: a file, or an installed family with its style.");

            return this.fonts().blockCoverage(params.font, params.fallbacks);
        });

        this.server.register("fonts.sourceLicense", async params =>
        {
            if (!isBitmapFontSource(params?.font))
                throw new InvalidParamsError("fonts.sourceLicense needs a font: a file, or an installed family with its style.");

            return this.fonts().sourceLicense(params.font);
        });

        this.server.register("bitmapFonts.list", async () => this.bitmapFonts().list());

        this.server.register("bitmapFonts.sample", async params =>
        {
            if ("string" !== typeof params?.name)
                throw new InvalidParamsError("bitmapFonts.sample needs a bitmap font's name.");

            return this.bitmapFonts().sample(params.name);
        });

        this.server.register("bitmapFonts.edit", async params =>
        {
            const edit = params?.edit;
            const isEdit = "string" === typeof edit?.name && ("remove" === edit.kind || (("rename" === edit.kind || "copy" === edit.kind) && "string" === typeof edit.newName) || ("save" === edit.kind && isBitmapFontRecipe(edit.recipe)));

            if (!isEdit)
                throw new InvalidParamsError("bitmapFonts.edit needs an edit: save with a recipe, rename or copy with a newName, or remove, and the font's name.");

            return this.bitmapFonts().edit(edit);
        });

        this.server.register("bitmapFonts.generate", async params =>
        {
            if (!Array.isArray(params?.names) || !params.names.every(name => "string" === typeof name))
                throw new InvalidParamsError("bitmapFonts.generate needs the names of the bitmap fonts, or none for all of them.");

            return this.bitmapFonts().generate(params.names);
        });

        this.server.register("fonts.encodingCoverage", async params =>
        {
            if (!bitmapEncodings.includes(params?.encoding))
                throw new InvalidParamsError("fonts.encodingCoverage needs an encoding: " + bitmapEncodings.join(", ") + ".");

            return { blocks: encodingCoverage(params.encoding) };
        });

        this.server.register("fonts.prepareExport", params =>
        {
            if (!fontSources.includes(params?.source) || "string" !== typeof params.family)
                throw new InvalidParamsError("fonts.prepareExport needs a source and a family.");

            return this.fonts().prepareExport(params.source, params.family);
        });

        this.server.register("fonts.export", params =>
        {
            const clashes = params?.clashes;
            const isClashes = "object" === typeof clashes && null !== clashes && Object.values(clashes).every(choice => fontClashes.includes(choice));

            if (!fontSources.includes(params?.source) || "string" !== typeof params.family || !isClashes)
                throw new InvalidParamsError("fonts.export needs a source, a family and clashes: replace, keepBoth or skip by file name.");

            return this.fonts().export(params.source, params.family, clashes);
        });

        this.server.register("fonts.install", params =>
        {
            if ("string" !== typeof params?.family)
                throw new InvalidParamsError("fonts.install needs a family.");

            return this.fonts().install(params.family);
        });
    }

    //Stops watching the project's files, and removes uploads that never ended
    //What a font a bitmap font is baked from says about its license. Throws when it isn't on this computer
    sourceLicense(font: BitmapFontSource): Promise<FontLicense>
    {
        return this.fonts().sourceLicense(font);
    }

    close(): void
    {
        this._project?.close();
        void this._assets?.close();
    }

    private project(): ProjectSession
    {
        if (!this._project)
            throw new InvalidParamsError("Roux was started without a project folder.");

        return this._project;
    }

    private assets(): AssetSession
    {
        if (!this._assets)
            throw new InvalidParamsError("Roux was started without a project folder.");

        return this._assets;
    }

    private fonts(): FontSession
    {
        if (!this._fonts)
            throw new InvalidParamsError("Roux was started without a project folder.");

        return this._fonts;
    }

    private bitmapFonts(): BitmapFonts
    {
        if (!this._bitmapFonts)
            throw new InvalidParamsError("Roux was started without a project folder.");

        return this._bitmapFonts;
    }

    private async buildContext(): Promise<BuildContext>
    {
        const values = this._project ? (await this._project.load()).project.values : undefined;
        return { folder: this._project?.folder, values: values, setup: await this.setupContext() };
    }

    //What Setup checks against. The project's CMakeVersion, features and language for this computer's platform. Without
    //a readable Project.bechaml, RetroFuturaGUI's defaults (tracker modules are on there)
    private async setupContext(): Promise<SetupContext>
    {
        const host = hostPlatform(this._environment.platform);

        if (!this._project)
            return { requiredCMakeVersion: defaultCMakeVersion, hasTrackerModules: true, platforms: [{ name: host }] };

        const values = (await this._project.load()).project.values;
        const version = values?.cmakeVersion ?? "";
        const platforms = values && 0 < values.platforms.length ? values.platforms : [host];

        return {
            projectFolder: this._project.folder,
            requiredCMakeVersion: version && !projectEditMistake({ key: "cmakeVersion", value: version }) ? version : defaultCMakeVersion,
            hasTrackerModules: values ? values.features.includes("TrackerModules") : true,
            //Every platform gets its own section of Setup, with its block of Project.bechaml
            platforms: platforms.map(platform => ({ name: platform, settings: values?.platformSettings[platform] }))
        };
    }
}