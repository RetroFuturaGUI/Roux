import path from "node:path";
import { splitSegments } from "../bechaml/Parser.js";
import type { Attribute, Branch, ComparisonOperator, Condition, Document, Element, Guard, Operand, TelevisionName, Value } from "../bechaml/Syntax.js";
import { isStateGuard } from "../bechaml/Conditions.js";
import type { Schema, SchemaClass } from "../schema/Schema.js";
import type { GenerateProblem } from "./Generator.js";
import type { PrefabChild, PrefabModel } from "./PrefabGenerator.js";
import { builtInArguments, ConversionError, cppKeywords, CppWriter, generatedMark, headerName, integerTypes, lowerFirst, MarkupGenerator, trueValue, upperFirst, type FileUse, type SlotDeclaration, type Statement } from "./MarkupGenerator.js";
import { platformsCondition, type ConditionPlatforms, type PlatformTarget } from "./ConditionCode.js";
import { readMeshNames } from "../models/ModelFile.js";
import { featureSceneParts } from "../project/Catalog.js";

//Generate's scenes (Roux plan, 6.1 and 6.2.1). A <Scene> file and Schema.json become the scene's base class
//(<Name>_p.hpp and _setup.cpp in source/generated/impl/Scenes/), and the user's class next to the .bechaml, made once and
//then only given the slots it lacks

export const generatedScenesFolder = "source/generated/impl/Scenes";

export interface SceneInput
{
    readonly file: string; //Absolute.
    readonly text: string;
    readonly document: Document;
}

export interface SceneProject
{
    readonly folder: string;
    readonly namespace: string;
    readonly schema: Schema;
    readonly sceneNames: ReadonlySet<string>; //Every scene's, for Scenes.X.
    readonly windowNames?: ReadonlySet<string>; //Every window's, for Windows.X, left out, none are checked
    readonly assetFolders: readonly string[]; //The project's, relative to it, as Project.bechaml lists them
    readonly userHeader: string | undefined; //The user's <Name>.hpp as it is now; undefined when it doesn't exist yet.
    readonly userSource: string | undefined;
    readonly prefabs: ReadonlyMap<string, PrefabModel>; //Every prefab a scene may place, RetroFuturaGUI's and the project's, by name
    readonly aestheticNames?: ReadonlySet<string>; //Every Aesthetic the project's files define, for Aesthetic=; left out, none are checked
    readonly flavorNames?: ReadonlySet<string>; //Every flavor the project's Flavors files define, for Flavors.X; left out, none are checked
    readonly features?: readonly string[]; //Project.bechaml's, for the parts only a feature compiles in; left out, none are checked
    readonly conditionPlatforms?: ConditionPlatforms; //What its conditions are worked out against; left out, every platform
}

export interface SceneResult
{
    readonly name: string | undefined;
    readonly loads: readonly string[]; //The scenes its Slots.LoadScene(Scenes.X) load, so the windows showing it can check they list them
    readonly files: readonly FileUse[]; //What its markup names, its prefabs' included
    readonly outputs: Map<string, string>; //Absolute paths.
    readonly problems: GenerateProblem[];
}

//The scene's name as its file gives it, so every scene's name is known before any is generated.
export function sceneName(document: Document): string | undefined
{
    const name = document.root?.attributes.find(attribute => "Name" === attribute.name)?.value;
    return "String" === name?.kind ? name.value : undefined;
}

export function generateScene(scene: SceneInput, project: SceneProject): SceneResult
{
    return new SceneGenerator(scene, project).generate();
}

//GeneratedScene.hpp and .cpp: what every generated scene derives from.
export function generatedSceneBase(folder: string, namespace: string): Map<string, string>
{
    const folderPath = path.join(folder, ...generatedScenesFolder.split("/"));
    const header =
    [
        generatedMark + ". Generate rewrites it.",
        "#pragma once",
        "#include \"ISceneHost.hpp\"",
        "#include \"Scene.hpp\"",
        "#include \"Window.hpp\"",
        "#include <concepts>",
        "#include <functional>",
        "#include <memory>",
        "#include <string_view>",
        "#include <utility>",
        "",
        "//The labels a class declares its slots under, which Roux looks for.",
        "#ifndef publicSlots",
        "#define publicSlots public",
        "#endif",
        "#ifndef privateSlots",
        "#define privateSlots private",
        "#endif",
        "",
        "namespace " + namespace,
        "{",
        "    /// @brief What every generated scene shares: the scene it builds, the window it sits in, and the slots that load",
        "    ///        scenes into that window and take them out",
        "    class GeneratedScene : public RetroFuturaGUI::ISceneHost",
        "    {",
        "    public:",
        "        /// @brief Whether a scene asks its window to add a scene or to take one out.",
        "        enum class SceneChange : u32",
        "        {",
        "            Load,",
        "            Unload",
        "        };",
        "",
        "        /// @brief What a scene calls to have its window add or take out the named scene once the frame is over",
        "        using SceneRequest = std::function<void(const SceneChange change, std::string_view sceneName)>;",
        "",
        "        /// @brief Whether a scene asks for a window to open or to close.",
        "        enum class WindowChange : u32",
        "        {",
        "            Open,",
        "            Close",
        "        };",
        "",
        "        /// @brief What opens and closes the app's windows once the frame is over, and finds an open one by name: the",
        "        ///        windows' frame loop (GeneratedWindow), which sets them as the first window is created",
        "        using WindowRequest = std::function<void(const WindowChange change, std::string_view windowName)>;",
        "        using WindowFinder = std::function<RetroFuturaGUI::Window*(std::string_view windowName)>;",
        "        static void SetWindowHost(WindowRequest windowRequest, WindowFinder windowFinder);",
        "",
        "        GeneratedScene(const GeneratedScene&) = delete;",
        "        GeneratedScene(GeneratedScene&&) = delete;",
        "        auto operator =(const GeneratedScene&) = delete;",
        "        auto operator =(GeneratedScene&&) = delete;",
        "        ~GeneratedScene() override;",
        "",
        "        RetroFuturaGUI::Scene* GetScene() const override;",
        "",
        "        /// @brief Constructs a scene of type T, then builds its widgets, which can only happen once T's own members exist.",
        "        template<std::derived_from<GeneratedScene> T> static std::unique_ptr<T> Create(RetroFuturaGUI::Window* parentWindow, SceneRequest sceneRequest)",
        "        {",
        "            std::unique_ptr<T> scene { std::make_unique<T>(parentWindow) };",
        "            GeneratedScene& generated { *scene };",
        "            generated._sceneRequest = std::move(sceneRequest);",
        "            generated.build();",
        "            return scene;",
        "        }",
        "",
        "    publicSlots:",
        "        /// @brief Adds the named scene to the window this scene sits in, after the scenes it shows, once the frame is over",
        "        ///        and the scene's files are loaded. Does nothing for a scene the window shows or was asked for already.",
        "        void LoadScene(std::string_view sceneName) const;",
        "",
        "        /// @brief Takes the named scene out of the window this scene sits in once the frame is over, this scene too. Does",
        "        ///        nothing for a scene the window doesn't show.",
        "        void UnloadScene(std::string_view sceneName) const;",
        "",
        "        /// @brief Opens the named window once the frame is over, beside the windows open already. Does nothing for a window",
        "        ///        that is open or asked for already.",
        "        void OpenWindow(std::string_view windowName) const;",
        "",
        "        /// @brief Closes the named window once the frame is over. Does nothing for the start window, which ends the app",
        "        ///        when it closes, or a window that isn't open.",
        "        void CloseWindow(std::string_view windowName) const;",
        "",
        "    public:",
        "        /// @brief The named window while it is open: from the frame after OpenWindow asked for it until it closes. nullptr",
        "        ///        otherwise, so look it up again each time rather than keeping it.",
        "        RetroFuturaGUI::Window* GetOpenWindow(std::string_view windowName) const;",
        "",
        "    protected:",
        "        explicit GeneratedScene(RetroFuturaGUI::Window* parentWindow);",
        "",
        "        /// @brief Calls one of the window's slots, such as Minimize. Does nothing without a window.",
        "        void callWindowSlot(void (RetroFuturaGUI::Window::*slot)()) const;",
        "",
        "        std::unique_ptr<RetroFuturaGUI::Scene> _scene { nullptr };",
        "        RetroFuturaGUI::Window* _parentWindow { nullptr };",
        "",
        "    private:",
        "        /// @brief Creates the scene and its widgets.",
        "        virtual void build() = 0;",
        "",
        "        SceneRequest _sceneRequest {};",
        "        static inline WindowRequest _windowRequest {};",
        "        static inline WindowFinder _windowFinder {};",
        "    };",
        "}",
        ""
    ];

    const source =
    [
        generatedMark + ". Generate rewrites it.",
        "#include \"GeneratedScene.hpp\"",
        "#include \"SceneLoader.hpp\"",
        "",
        namespace + "::GeneratedScene::GeneratedScene(RetroFuturaGUI::Window* parentWindow) : _parentWindow(parentWindow)",
        "{",
        "}",
        "",
        namespace + "::GeneratedScene::~GeneratedScene()",
        "{",
        "    if(!_scene)",
        "        return;",
        "",
        "    //Unregistered before the scene is freed, or the loader's registry and the window's draw order keep a pointer to it.",
        "    RetroFuturaGUI::SceneLoader::UnregisterScene(RetroFuturaGUI::SceneLoader::GetSceneID(_scene->GetName()));",
        "}",
        "",
        "RetroFuturaGUI::Scene* " + namespace + "::GeneratedScene::GetScene() const",
        "{",
        "    return _scene.get();",
        "}",
        "",
        "void " + namespace + "::GeneratedScene::LoadScene(std::string_view sceneName) const",
        "{",
        "    if(!_sceneRequest)",
        "        return;",
        "",
        "    _sceneRequest(SceneChange::Load, sceneName);",
        "}",
        "",
        "void " + namespace + "::GeneratedScene::UnloadScene(std::string_view sceneName) const",
        "{",
        "    if(!_sceneRequest)",
        "        return;",
        "",
        "    _sceneRequest(SceneChange::Unload, sceneName);",
        "}",
        "",
        "void " + namespace + "::GeneratedScene::SetWindowHost(WindowRequest windowRequest, WindowFinder windowFinder)",
        "{",
        "    _windowRequest = std::move(windowRequest);",
        "    _windowFinder = std::move(windowFinder);",
        "}",
        "",
        "void " + namespace + "::GeneratedScene::OpenWindow(std::string_view windowName) const",
        "{",
        "    if(!_windowRequest)",
        "        return;",
        "",
        "    _windowRequest(WindowChange::Open, windowName);",
        "}",
        "",
        "void " + namespace + "::GeneratedScene::CloseWindow(std::string_view windowName) const",
        "{",
        "    if(!_windowRequest)",
        "        return;",
        "",
        "    _windowRequest(WindowChange::Close, windowName);",
        "}",
        "",
        "RetroFuturaGUI::Window* " + namespace + "::GeneratedScene::GetOpenWindow(std::string_view windowName) const",
        "{",
        "    if(!_windowFinder)",
        "        return nullptr;",
        "",
        "    return _windowFinder(windowName);",
        "}",
        "",
        "void " + namespace + "::GeneratedScene::callWindowSlot(void (RetroFuturaGUI::Window::*slot)()) const",
        "{",
        "    if(!_parentWindow)",
        "        return;",
        "",
        "    (_parentWindow->*slot)();",
        "}",
        ""
    ];

    return new Map([[path.join(folderPath, "GeneratedScene.hpp"), header.join("\n")], [path.join(folderPath, "GeneratedScene.cpp"), source.join("\n")]]);
}

//A widget of the scene (or of a prefab), with what its setup needs to know
export interface WidgetNode
{
    readonly element: Element;
    readonly type: string;
    readonly schemaClass: SchemaClass;
    readonly name: string;
    readonly member: string; //_okButton.
    readonly local: string; //okButton.
    readonly parent: WidgetNode | undefined;
    readonly index: number; //Among its parent's widgets.
    readonly children: WidgetNode[];
    readonly parts: Element[]; //its parts, and its elements writing a struct to a setter of its own
    readonly prefab?: PrefabModel; //For a placed prefab: what it is, and the entries for its widgets below
    readonly prefabEntries?: PrefabEntry[]; //<@ButtonUp …> and <Button …>, in their order, those inside <@Name> of a placed prefab too
    readonly meshes?: MeshNode[]; //For a Model: the meshes of its file the markup sets, <@Reel_Left …>
    readonly isItem?: boolean; //Inside its container's <Items>. Added without a place, a GraphHolder's graph
}

//An entry of a placed prefab: <@Up …> or <Button …>, and the path of the prefab placed in it the entry is written inside.
//[] on the instance itself, ["Volume"] inside its <@Volume>, which names a prefab the placed one places
export interface PrefabEntry
{
    readonly element: Element;
    readonly scope: readonly string[];
    readonly guards: readonly (Guard | undefined)[]; //Its own, and those of the <@Name> entries it's inside
}

//A widget of a placed prefab an entry may reach, at any depth: the prefab's own, and those of the prefabs it places, each
//of which is reached too, as the Prefab it adds. Its names from the instance down (["Volume", "Up"]), and its reference
//below the instance's struct (._Volume._Up, ._Volume._Prefab)
export interface ReachedWidget
{
    readonly names: readonly string[];
    readonly child: PrefabChild;
    readonly member: string;
}

//Every widget of the prefab an entry may reach, in the prefab's order, a placed prefab's own after its Prefab
export function reachedWidgets(prefab: PrefabModel, names: readonly string[] = [], member = ""): ReachedWidget[]
{
    return [...prefab.children.values()].flatMap(child =>
    {
        const childNames = [...names, child.name];

        if (!child.prefab)
            return [{ names: childNames, child: child, member: member + "." + child.member }];

        return [{ names: childNames, child: child, member: member + "." + child.member + "._Prefab" }, ...reachedWidgets(child.prefab, childNames, member + "." + child.member)];
    });
}

//The entries reaching the widget in cascade order. By type before by name, and either the shallower first, so the most
//specific wins. <Button> reaches every Button inside the prefab it's written in, <@Up> the one Up there
export function entriesReaching(entries: readonly PrefabEntry[], reached: ReachedWidget): PrefabEntry[]
{
    const scope = reached.names.slice(0, -1);
    const inScope = (entry: PrefabEntry) => entry.scope.length <= scope.length && entry.scope.every((name, index) => name === scope[index]);
    const named = (entry: PrefabEntry) => "@" + reached.names[reached.names.length - 1] === entry.element.name && entry.scope.length === scope.length;
    const reaching = entries.filter(entry => inScope(entry) && (named(entry) || reached.child.type === entry.element.name));
    return reaching.sort((left, right) => Number(named(left)) - Number(named(right)) || left.scope.length - right.scope.length);
}

//A widget whose signals a placed prefab's entries connect. The Prefab itself, or one of its widgets (_volume._Up)
export interface SignalTarget
{
    readonly name: string; //VolumeUp: names its connect function
    readonly schemaClass: SchemaClass;
    readonly type: string; //For messages: "Button Up"
    readonly local: string;
    readonly member: string; //_volume._Up, or built._Volume._Up in a prefab
}

//One of a model's meshes the markup sets, <@Reel_Left>: reached through the getter that takes its name (Model's GetMesh)
export interface MeshNode
{
    readonly element: Element;
    readonly name: string; //as the model file names it: Reel_Left, Cube.001
    readonly member: string; //_cassetteReelLeft, a reference that empties itself
    readonly local: string; //cassetteReelLeft
    readonly setup: string; //setupCassetteReelLeft
}

//An object the scene holds beside its widgets, such as <Audio Name="Music">. A member of the scene's class
export interface SourceNode
{
    readonly element: Element;
    readonly name: string;
    readonly schemaClass: SchemaClass;
    readonly member: string; //_music
}

//<@Name …> on the scene in a branch of a condition on the app's state (@Music.IsPlaying is True). Values set while the
//app runs, again whenever the condition's result changes (.bechaml/Plan.md 2.13)
interface StateOverride
{
    readonly element: Element;
    readonly name: string;
    readonly guard: Guard;
}

//A function the scene's class gets for its conditions on the app's state. Its declaration's name and arguments, and its body
interface StateFunction
{
    readonly signature: string; //findStateBranch0() const
    readonly returnType: string;
    readonly statements: Statement[];
}

//What a console shows on its television, as RetroFuturaGUI::TelevisionOutput hands it out: false and 0 on other platforms
const televisionGetters: Record<TelevisionName, string> = { ProgressiveScan: "IsProgressiveScan", Widescreen: "IsWidescreen", RefreshRate: "GetRefreshRate" };

//Each comparison in C++, and with its sides swapped
const comparisonCode: Record<Exclude<ComparisonOperator, "between" | "outside">, readonly [string, string]> =
{
    is: ["==", "=="],
    not: ["!=", "!="],
    greater: [">", "<"],
    smaller: ["<", ">"],
    atleast: [">=", "<="],
    atmost: ["<=", ">="]
};

//What a widget's name may not be, since it also names a member, a local variable and a setup function.
const reservedNames = new Set(["Scene", "ParentWindow", "LoadScene", "UnloadScene", "OpenWindow", "CloseWindow", "GetOpenWindow", "Assets", "Build", "GetScene", "Create", "SceneRequest", "WindowRequest", "WindowFinder"]);

//The slots every scene has from GeneratedScene, each taking the name of a scene: Slots.LoadScene(Scenes.MainScene).
const sceneSlots = new Set(["LoadScene", "UnloadScene"]);

//The slots every scene has from GeneratedScene, each taking the name of a window: Slots.OpenWindow(Windows.SideWindow).
const windowSlots = new Set(["OpenWindow", "CloseWindow"]);

export class SceneGenerator extends MarkupGenerator
{
    protected readonly _scene: SceneInput;
    protected readonly _project: SceneProject;
    protected readonly _slots = new Map<string, SlotDeclaration>();
    protected readonly _widgets: WidgetNode[] = [];
    private readonly _takenByParent = new Map<WidgetNode, Set<Attribute>>(); //A child's attributes its parent's children setter took.
    private readonly _overrides = new Map<string, Element[]>(); //<@Name …> in the scene's conditions, by the widget they set
    private readonly _builtNames = new Map<WidgetNode, Set<string>>(); //What a widget's entries set that goes into building it, by name
    protected readonly _prefabSetups: { name: string; statements: Statement[] }[] = []; //A placed prefab's setup per widget its entries reach
    private readonly _meshSetups: { name: string; statements: Statement[] }[] = []; //A model's setup per mesh the markup sets
    private readonly _meshNames = new Map<string, readonly string[] | undefined>(); //A model file's mesh names, read once; undefined when they can't be read
    protected _name = "";
    protected _usesForward = false;
    private readonly _loads = new Set<string>(); //The scenes its Slots.LoadScene(Scenes.X) load.
    private readonly _sceneParts: Element[] = []; //The scene's own parts written on <Scene>, such as its <Background>
    private readonly _partsWithoutFeature = new Set<string>(); //<FishtankVR> and the like, left out for a missing feature
    private readonly _sources: SourceNode[] = []; //<Audio Name="Music"> and the like, the scene's own objects beside its widgets
    private readonly _stateOverrides: StateOverride[] = []; //<@Name …> in the branches of conditions on the app's state
    private readonly _stateFunctions: StateFunction[] = [];
    private _stateConditionCount = 0;

    constructor(scene: SceneInput, project: SceneProject)
    {
        super(scene.file, scene.text, scene.document.root, project.folder, project.schema, project.assetFolders);
        this._scene = scene;
        this._project = project;
        this._flavorNames = project.flavorNames;
        this._aestheticNames = project.aestheticNames;

        if (project.conditionPlatforms)
            this._platforms = project.conditionPlatforms;
    }

    generate(): SceneResult
    {
        const outputs = new Map<string, string>();
        const result = (name: string | undefined): SceneResult => ({ name: name, loads: [...this._loads], files: this._files, outputs: outputs, problems: this._problems });
        const root = this._scene.document.root;

        for (const diagnostic of this._scene.document.diagnostics)
            this.error(diagnostic, diagnostic.message);

        if (!root || 0 < this._problems.length)
            return result(undefined);

        if ("Scene" !== root.name)
        {
            this.error(root, "A scene file's root is <Scene>, not <" + root.name + ">.");
            return result(undefined);
        }

        const name = this.readClassName(root, "Scene");

        if (!name)
            return result(undefined);

        this._name = name;
        const rootLasagna = this.readSceneChildren(root);

        if (!rootLasagna)
            return result(name);

        const build = this.buildStatements(root, rootLasagna);
        const setups = this._widgets.filter(widget => widget !== rootLasagna).map(widget => ({ widget: widget, statements: this.setupStatements(widget) }));
        this.buildStateFunctions();

        if (this.hasErrors())
            return result(name);

        const generatedFolder = path.join(this._project.folder, ...generatedScenesFolder.split("/"));
        const sourceFile = path.join(generatedFolder, name + "_setup.cpp");
        outputs.set(path.join(generatedFolder, name + "_p.hpp"), this.headerText());
        outputs.set(sourceFile, this.sourceText(sourceFile, build, setups));

        const userFolder = path.dirname(this._scene.file);
        const constructor = "explicit " + name + "(RetroFuturaGUI::Window* parentWindow) : " + name + "_p(parentWindow) {}";
        const user = this.userFiles({ name: name, namespace: this._project.namespace, constructor: constructor, slots: [...this._slots.values()], header: this._project.userHeader, source: this._project.userSource, folder: userFolder });
        user.forEach((text, file) => outputs.set(file, text));
        return result(name);
    }

    protected override hasWidget(name: string): boolean
    {
        return this._widgets.some(widget => name === widget.name);
    }

    //The scene and its widgets

    //The <Slot>s, then the one widget the scene holds: its root Lasagna.
    private readSceneChildren(root: Element): WidgetNode | undefined
    {
        let rootLasagna: WidgetNode | undefined;

        for (const child of root.elements)
        {
            //In a condition on the app's state. Values set while the app runs, nothing built
            if (child.guard && this.hasStateGuard(child.guard))
            {
                if (!child.name.startsWith("@"))
                    this.error(child, "A condition on the app's state only sets values while the app runs, with <@Name …> on the scene; <" + child.name + "> goes outside it.");
                else if (!isStateGuard(child.guard))
                    this.error(child.guard.branch, "A condition on the platform can't sit inside one on the app's state: put it around it instead.");
                else
                    this._stateOverrides.push({ element: child, name: child.name.slice(1), guard: child.guard });

                continue;
            }

            //<@Name …> in a branch: the values a widget takes where the branch holds (.bechaml/Plan.md 2.10)
            if (child.name.startsWith("@"))
            {
                const name = child.name.slice(1);
                this._overrides.set(name, [...(this._overrides.get(name) ?? []), child]);
                continue;
            }

            const sourceClass = Object.values(this._schema.classes).find(candidate => "source" === candidate.role && child.name === candidate.element);

            if (child.guard && sourceClass)
            {
                this.error(child, "<" + child.name + "> is there on every platform: put it outside the condition.");
                continue;
            }

            if (sourceClass)
            {
                this.readSource(child, sourceClass);
                continue;
            }

            if (child.guard && ("Slot" === child.name || "Lasagna" === child.name))
            {
                this.error(child, "Slot" === child.name ? "A slot is declared on every platform: put <Slot> outside the condition." : "The root Lasagna is there on every platform: put the condition around what differs, or set its values with <@RootLasagna …> in a branch.");
                continue;
            }

            if ("Slot" === child.name)
            {
                const slot = this.readSlot(child, this._slots);

                if (slot && sceneSlots.has(slot.name))
                    this.error(child, "Every scene has the slot " + slot.name + " already: name this one differently.");
                else if (slot)
                    this._slots.set(slot.name, slot);

                continue;
            }

            if ("Layout" === child.name)
            {
                this.error(child, "<Layout> is replaced by conditions: set the widgets with <@Name …> in a branch, such as <if TargetPlatform is \"Android\">.");
                continue;
            }

            //A part only a feature of the project compiles in, such as <FishtankVR>. Checked before the schema, which a build without the feature leaves it out of
            const feature = featureSceneParts[child.name];

            if (feature && this._project.features && !this._project.features.includes(feature))
            {
                this.error(child, "<" + child.name + "> needs the project's " + feature + " feature: add \"" + feature + "\" to <Features> in Project.bechaml, on Roux's Project tab under Media and features.");
                this._partsWithoutFeature.add(child.name);
                continue;
            }

            if (feature && !this._schema.classes["Scene"]?.parts[child.name])
            {
                this.error(child, "Schema.json was read from a build without " + feature + ": configure the project again with it, then run roux schema.");
                this._partsWithoutFeature.add(child.name);
                continue;
            }

            //The scene's own parts, such as the <Background> it draws behind its widgets
            if (this._schema.classes["Scene"]?.parts[child.name])
            {
                this._sceneParts.push(child);
                continue;
            }

            if (rootLasagna)
            {
                this.error(child, "A scene holds one widget, its root Lasagna; put <" + child.name + "> inside it.");
                continue;
            }

            if ("Lasagna" !== child.name)
            {
                this.error(child, "A scene's widget is its root Lasagna, not a " + child.name + ".");
                continue;
            }

            rootLasagna = this.readWidget(child, undefined, 0);
        }

        if (!rootLasagna && !this._problems.length)
            this.error(root, "The scene has no root <Lasagna>.");

        this.checkOverrides();
        return rootLasagna;
    }

    //<Audio Name="Music" …>: an object the scene holds, named as a widget is, its values set before any widget is built
    private readSource(element: Element, schemaClass: SchemaClass): void
    {
        const name = this.readWidgetName(element, undefined);

        if (!name)
            return;

        if (this._sources.some(source => name === source.name))
        {
            this.error(element, "The scene holds " + name + " already.");
            return;
        }

        if (element.value || 0 < element.elements.length)
            this.error(element.value ?? element.elements[0] ?? element, "<" + element.name + "> holds values as attributes only.");

        this._sources.push({ element: element, name: name, schemaClass: schemaClass, member: this.memberOf(name) });
        this._headers.add(headerName(schemaClass.header));
    }

    //What a source's element sets. Its values and signals, then AutoPlay, which plays it once the scene is shown
    private sourceStatements(source: SourceNode): Statement[]
    {
        const attributes = source.element.attributes.filter(attribute => "Name" !== attribute.name && "AutoPlay" !== attribute.name);
        const statements: Statement[] = [{ text: "" }, ...this.attributeStatements(source.schemaClass, source.element.name, attributes, source.member + ".")];
        const autoPlay = source.element.attributes.find(attribute => "AutoPlay" === attribute.name);

        if (!autoPlay)
            return statements;

        const play = source.schemaClass.slots["Play"];

        if (!play || 0 < play.params.length)
        {
            this.error(autoPlay, "<" + source.element.name + "> has no Play to start with.");
            return statements;
        }

        const value = autoPlay.value ?? trueValue(autoPlay);

        if ("Bool" !== value.kind)
        {
            this.error(value, "AutoPlay takes True or False.");
            return statements;
        }

        if (value.value)
            statements.push({ text: "_scene->Connect_OnActivate([this]() { " + source.member + "." + play.call + "(); }, false); //AutoPlay: plays once the scene is shown.", line: this.lineOf(autoPlay) });

        return statements;
    }

    protected override boundValue(value: Value, name: string, valueName: string, type: string): string | undefined
    {
        const source = this._sources.find(candidate => name === candidate.name);

        if (!source)
            return undefined;

        const bound = source.schemaClass.values?.[valueName];

        if (!bound)
        {
            const names = Object.keys(source.schemaClass.values ?? {});
            throw new ConversionError(value, "<" + source.element.name + "> hands out no " + valueName + (names.length ? ": " + names.join(", ") + "." : "."));
        }

        const sameType = (left: string) => left.replace(/RetroFuturaGUI::/g, "").replace(/\s+/g, "");

        if (sameType(bound.type) !== sameType(type))
            throw new ConversionError(value, source.name + "." + valueName + " is a " + bound.type + ", but this takes a " + type + ".");

        return source.member + "." + bound.getter + "()";
    }

    //Each <@Name …> written on the scene sets a widget it has, in a condition's branch, by values and parts, not its name
    private checkOverrides(): void
    {
        for (const [name, overrides] of this._overrides)
        {
            const widget = this._widgets.find(candidate => name === candidate.name);

            for (const override of overrides)
            {
                if (!widget)
                    this.error(override, "The scene has no widget named " + name + ".");
                else if (widget.prefab)
                    this.error(override, name + " is a placed prefab: write the condition inside its <Prefab:" + widget.prefab.name + ">.");
                else if (!override.guard)
                    this.error(override, "<@" + name + "> on the scene sets the widget in a condition's branch, such as <if TargetPlatform is \"Android\">; without one, write the values on the widget itself.");
                else if (override.value)
                    this.error(override.value, "<@" + name + "> holds values as attributes and parts as elements, not a value.");

                for (const attribute of override.attributes.filter(candidate => "Name" === candidate.name))
                    this.error(attribute, "A widget's name is the same on every platform.");
            }
        }

        for (const name of [...this._overrides.keys()].filter(key => !this._widgets.some(widget => key === widget.name && !widget.prefab)))
            this._overrides.delete(name);
    }

    //The widget as a platform has it: its attributes, those its <@Name> entries holding there set written over them
    private effectiveWidget(widget: WidgetNode, target: PlatformTarget): WidgetNode
    {
        const overrides = (this._overrides.get(widget.name) ?? []).filter(override => this.holdsOn([override.guard], target));

        if (0 === overrides.length)
            return widget;

        let attributes = [...widget.element.attributes];

        for (const override of overrides)
            attributes = [...attributes.filter(attribute => !override.attributes.some(set => set.name === attribute.name)), ...override.attributes.filter(attribute => "Name" !== attribute.name)];

        return { ...widget, element: { ...widget.element, attributes: attributes } };
    }

    //What make writes from the widget's attributes, made for each platform where <@Name> entries change them. used: what
    //make took from the attributes, so the entries' values it took aren't set again as values
    private overridden(widget: WidgetNode, make: (built: WidgetNode, used: Set<Attribute>) => Statement[]): Statement[]
    {
        const overrides = this._overrides.get(widget.name);

        if (!overrides)
            return make(widget, new Set());

        if (overrides.some(override => this.dependsOnOrientation([override.guard], override)))
            return [];

        const built = this._builtNames.get(widget) ?? new Set<string>();
        this._builtNames.set(widget, built);

        return this.platformVariants(target =>
        {
            const used = new Set<Attribute>();
            const statements = make(this.effectiveWidget(widget, target), used);
            used.forEach(attribute => built.add(attribute.name));
            return statements;
        });
    }

    //What the widget's <@Name> entries set beyond what built it: their values and parts, each in its branch's #if, after
    //the widget's own so they win
    private overrideStatements(widget: WidgetNode, target: string, valueType: string | undefined): Statement[]
    {
        const statements: Statement[] = [];
        const built = this._builtNames.get(widget) ?? new Set<string>();

        for (const override of this._overrides.get(widget.name) ?? [])
        {
            const own = this.attributeStatements(widget.schemaClass, widget.type, override.attributes.filter(attribute => "Name" !== attribute.name && !built.has(attribute.name)), target, valueType);

            for (const part of override.elements.filter(child => widget.schemaClass.parts[child.name]))
                own.push(...this.guarded(part, this.partStatements(widget.schemaClass, part, target)));

            for (const child of override.elements.filter(candidate => !widget.schemaClass.parts[candidate.name] && !this.structSetterOf(widget.schemaClass, candidate.name)))
                this.error(child, child.name + " isn't a part of " + widget.type + "; a widget goes into the scene's Lasagna, in a branch of its own.");

            own.push(...this.structSetterStatements(widget.schemaClass, override.elements.filter(child => !widget.schemaClass.parts[child.name]), target));
            statements.push(...this.guarded(override, own));
        }

        return statements;
    }

    //The lines inside the #if of the platforms where the widget is there, or as they are for a widget in no condition
    private excluded(widget: WidgetNode, lines: Statement[]): Statement[]
    {
        return this.guarded(widget.element, lines);
    }

    protected readWidget(element: Element, parent: WidgetNode | undefined, index: number, isItem = false): WidgetNode | undefined
    {
        if (element.name.startsWith("Prefab:"))
            return this.readPrefabInstance(element, parent, index);

        if (element.name.startsWith("@"))
        {
            this.error(element, "<" + element.name + "> sets a named widget: in a placed prefab inside its <Prefab:…>, or on the scene in a condition's branch, beside its root Lasagna.");
            return undefined;
        }

        const schemaClass = this._schema.classes[element.name];

        if (!schemaClass || "widget" !== schemaClass.role)
        {
            this.error(element, element.name + " isn't a widget" + (parent ? " or a part of " + parent.type : "") + ".");
            return undefined;
        }

        const name = this.readWidgetName(element, parent);

        if (!name)
            return undefined;

        if (element.value)
            this.error(element.value, "A widget holds parts and widgets, not a value.");

        for (const attribute of element.attributes.filter(candidate => "ExcludeOn" === candidate.name))
            this.error(attribute, "ExcludeOn is replaced by conditions: put the widget in <if TargetPlatform not \"Android\"> … <endif>.");

        const node: WidgetNode = { element: element, type: element.name, schemaClass: schemaClass, name: name, member: this.memberOf(name), local: lowerFirst(name), parent: parent, index: index, children: [], parts: [], meshes: [], ...(isItem ? { isItem: true } : {}) };
        this._widgets.push(node);
        this._headers.add(headerName(schemaClass.header));

        for (const child of element.elements)
        {
            if (child.guard && this.hasStateGuard(child.guard))
            {
                this.error(child, "A condition on the app's state only sets values, with <@Name …> on the scene beside its root Lasagna; it can't hold <" + child.name + "> here.");
                continue;
            }

            //A mesh of the model's file, <@Reel_Left>, set through the getter that takes its name
            if (child.name.startsWith("@"))
            {
                if (schemaClass.namedPart)
                    this.readMesh(child, node);
                else
                    this.error(child, "<" + child.name + "> sets a mesh of a <Model>'s file, or inside <Prefab:…> a widget of the prefab; a " + element.name + " has neither.");

                continue;
            }

            //A part, or a setter writing a struct (<Transition Duration=150/>), both of the widget itself
            if (schemaClass.parts[child.name] || this.structSetterOf(schemaClass, child.name))
            {
                node.parts.push(child);
                continue;
            }

            //The widgets the container adds without a place, a GraphHolder's graphs.
            if ("Items" === child.name)
            {
                this.readItems(child, node);
                continue;
            }

            if (!schemaClass.container)
            {
                this.error(child, child.name + " isn't a part of " + element.name + ".");
                continue;
            }

            if (schemaClass.items && this.derivesFrom(child.name, schemaClass.items.base))
            {
                this.error(child, "A " + element.name + "'s " + schemaClass.items.base + "s go inside its <Items>: <Items><" + child.name + " …/></Items>.");
                continue;
            }

            if (schemaClass.container.widget && schemaClass.container.widget !== child.name)
            {
                this.error(child, "A " + element.name + " holds only " + schemaClass.container.widget + "s and its parts, not a " + child.name + ".");
                continue;
            }

            const widget = this.readWidget(child, node, node.children.length);

            if (!widget)
                continue;

            node.children.push(widget);
        }

        return node;
    }

    //<Items> inside a container that adds some widgets without a place (@bechaml items). Each goes through that function, and derives from the class the tag names
    private readItems(element: Element, owner: WidgetNode): void
    {
        const items = owner.schemaClass.items;

        if (!items)
        {
            this.error(element, "A " + owner.type + " holds no <Items>.");
            return;
        }

        for (const attribute of element.attributes)
            this.error(attribute, "<Items> holds widgets, not values.");

        if (element.value)
            this.error(element.value, "<Items> holds widgets, not a value.");

        for (const child of element.elements)
        {
            if (!this.derivesFrom(child.name, items.base))
            {
                this.error(child, "A " + owner.type + "'s <Items> holds " + items.base + "s, not a " + child.name + ".");
                continue;
            }

            const widget = this.readWidget(child, owner, owner.children.length, true);

            if (!widget)
                continue;

            owner.children.push(widget);
        }
    }

    //Whether the class, or a class it derives from, is base. Line3dGraph derives from I3dGraph
    private derivesFrom(type: string, base: string): boolean
    {
        const seen = new Set<string>();
        const pending = [type];

        for (let next = pending.pop(); undefined !== next; next = pending.pop())
        {
            if (base === next)
                return true;

            if (seen.has(next))
                continue;

            seen.add(next);
            pending.push(...(this._schema.classes[next]?.bases ?? []).map(name => name.replace(/<.*>$/, "").replace(/^.*::/, "")));
        }

        return false;
    }

    //<@Reel_Left> inside a Model: the mesh's name, checked against the model file where Roux can read its names, and the
    //member and setup it gets, named after the model and the mesh (_cassetteReelLeft, setupCassetteReelLeft)
    private readMesh(element: Element, model: WidgetNode): void
    {
        const named = model.schemaClass.namedPart;
        const meshClass = named ? this._schema.classes[named.type] : undefined;

        if (!named || !meshClass)
            return;

        if ("scene" !== this.kind())
        {
            this.error(element, "A model's meshes inside a prefab aren't generated yet.");
            return;
        }

        const name = (splitSegments(element.name)[0] ?? "").slice(1);

        if (!name)
        {
            this.error(element, "<@> needs the mesh's name, as the model file gives it: <@Reel_Left>, or quoted, <@\"Cube.001\">.");
            return;
        }

        if (element.value)
            this.error(element.value, "A mesh holds its parts and motions, not a value.");

        if ((model.meshes ?? []).some(mesh => name === mesh.name))
        {
            this.error(element, model.name + "'s mesh " + name + " is set once; put everything for it into one <@" + name + ">.");
            return;
        }

        const fileValue = this.fileAttributeOf(model.schemaClass, model.element);
        const names = fileValue ? this.meshNamesOf(fileValue) : undefined;

        if (names && !names.includes(name))
        {
            this.error(element, "The model's file has no mesh named " + name + (names.length ? ": " + names.join(", ") + "." : "; it names none."));
            return;
        }

        const identifier = model.name + name.split(/[^A-Za-z0-9]+/).filter(Boolean).map(upperFirst).join("");
        const member = this.memberOf(identifier);

        if (this._widgets.some(widget => member === widget.member) || this._widgets.some(widget => (widget.meshes ?? []).some(mesh => member === mesh.member)))
        {
            this.error(element, "The mesh's member " + member + " is a widget's or another mesh's name already; rename one of them.");
            return;
        }

        model.meshes?.push({ element: element, name: name, member: member, local: lowerFirst(identifier), setup: "setup" + identifier });
        this._headers.add(headerName(meshClass.header));
    }

    //The names a model file gives its meshes, where Roux can read them: an OBJ's objects and groups, a glTF's nodes.
    //Undefined for other formats, which are checked only when the scene runs
    private meshNamesOf(value: Value): readonly string[] | undefined
    {
        const file = this.sourceFileOf(value);

        if (!file)
            return undefined;

        if (!this._meshNames.has(file))
            this._meshNames.set(file, readMeshNames(file));

        return this._meshNames.get(file);
    }

    //The guards a widget is behind: its own, and those of the widgets it's inside
    protected guardsOf(element: Element, parent: WidgetNode | undefined): (Guard | undefined)[]
    {
        return parent ? [element.guard, ...this.guardsOf(parent.element, parent.parent)] : [element.guard];
    }

    //The widget's name, checked to name a C++ member and a setup function and to be the only one of the scene's, except
    //for a scene's widget of the same type and parent type in a branch that never holds where the other one's does
    protected readWidgetName(element: Element, parent: WidgetNode | undefined): string | undefined
    {
        const nameAttribute = element.attributes.find(attribute => "Name" === attribute.name);
        let name = "String" === nameAttribute?.value?.kind ? nameAttribute.value.value : undefined;

        //The root container is reached through the scene or the prefab, so it may go without a name
        if (!name && !parent && !nameAttribute)
            name = this.rootName();

        if (!name)
        {
            this.error(nameAttribute ?? element, "<" + element.name + "> needs a Name, written as a string: Name=\"Ok" + element.name.replace(/^Prefab:/, "") + "\".");
            return undefined;
        }

        if (!/^[A-Za-z_]\w*$/.test(name) || reservedNames.has(name) || cppKeywords.has(lowerFirst(name)))
        {
            this.error(nameAttribute ?? element, name + " can't name a widget: it names a C++ member and function too.");
            return undefined;
        }

        for (const other of this._widgets.filter(widget => widget.name === name))
        {
            const guards = this.guardsOf(element, parent);
            const isShared = "scene" === this.kind() && !other.prefab && !element.name.startsWith("Prefab:") && other.parent && parent;

            if (!isShared || !guards.some(guard => guard) || this.holdTogether(guards, this.guardsOf(other.element, other.parent)))
            {
                this.error(nameAttribute ?? element, "Another widget of the " + this.kind() + " is named " + name + " already" + (isShared && guards.some(guard => guard) ? ", on a platform where both are there." : "."));
                return undefined;
            }

            if (other.type !== element.name || other.parent?.schemaClass.cpp !== parent?.schemaClass.cpp)
            {
                this.error(nameAttribute ?? element, "Another platform's " + name + " is a " + other.type + " in a " + other.parent?.type + "; one name has one member and one setup, so this one has to be a " + other.type + " in a " + other.parent?.type + " too.");
                return undefined;
            }
        }

        return name;
    }

    //A placed prefab, <Prefab:StepperSlider Name="Volume" …>: a widget of the scene whose C++ member is the prefab's struct.
    //Its elements are entries for the prefab's widgets: <@ButtonUp …> for one by name, <Button …> for every one of a type
    private readPrefabInstance(element: Element, parent: WidgetNode | undefined, index: number): WidgetNode | undefined
    {
        const prefabName = element.name.slice("Prefab:".length);
        const prefab = this._project.prefabs.get(prefabName);
        const prefabClass = this._schema.classes["Prefab"];

        if (!prefab || !prefabClass)
        {
            const known = [...this._project.prefabs.keys()];
            this.error(element, "No prefab is named " + prefabName + (known.length ? ": " + known.join(", ") + "." : "; there are none."));
            return undefined;
        }

        if (!parent)
        {
            this.error(element, "A prefab is placed inside a container, such as the scene's root Lasagna.");
            return undefined;
        }

        const name = this.readWidgetName(element, parent);

        if (!name)
            return undefined;

        if (element.value)
            this.error(element.value, "A placed prefab holds entries for its widgets, not a value.");

        const entries: PrefabEntry[] = [];
        this.readPrefabEntries(prefab, element.elements, [], [], entries);
        const node: WidgetNode = { element: element, type: element.name, schemaClass: prefabClass, name: name, member: this.memberOf(name), local: lowerFirst(name), parent: parent, index: index, children: [], parts: [], prefab: prefab, prefabEntries: entries };
        this._widgets.push(node);
        this._headers.add(prefab.header);

        //There only where the prefab is placed
        const guards = this.guardsOf(element, parent);
        const placedOn = this._platforms.platforms.filter(target => this.holdsOn(guards, target)).map(target => target.platform);
        prefab.files.forEach(use => this.addFileUse({ ...use, platforms: use.platforms.filter(platform => placedOn.includes(platform)) }));
        return node;
    }

    //A placed prefab's entries. <@Name> for one of its widgets, <Button> for every one of a type at any depth. Inside <@Name> of
    //a prefab it places, the entries for that prefab's widgets, the same way
    private readPrefabEntries(prefab: PrefabModel, elements: readonly Element[], scope: readonly string[], guards: readonly (Guard | undefined)[], entries: PrefabEntry[]): void
    {
        for (const child of elements)
        {
            if (child.name.startsWith("@"))
            {
                const named = prefab.children.get(child.name.slice(1));

                if (!named)
                {
                    this.error(child, prefab.name + " has no widget named " + child.name.slice(1) + ": " + [...prefab.children.keys()].join(", ") + ".");
                    continue;
                }

                entries.push({ element: child, scope: scope, guards: [...guards, child.guard] });

                if (!named.prefab)
                    continue;

                if (child.value)
                    this.error(child.value, "A placed prefab holds entries for its widgets, not a value.");

                this.readPrefabEntries(named.prefab, child.elements, [...scope, named.name], [...guards, child.guard], entries);
                continue;
            }

            if ("widget" !== this._schema.classes[child.name]?.role)
            {
                this.error(child, "<" + child.name + "> isn't a widget of " + prefab.name + " by name (<@Name>) or by type (<Button>).");
                continue;
            }

            if (!reachedWidgets(prefab).some(reached => child.name === reached.child.type))
                this.report(child, "warning", prefab.name + " holds no " + child.name + ", so this sets nothing.");

            entries.push({ element: child, scope: scope, guards: [...guards, child.guard] });
        }
    }

    //Hooks a prefab's generator changes

    //What the generated code is: a "scene" or a "prefab"
    protected kind(): string
    {
        return "scene";
    }

    //The name of a root container written without one
    protected rootName(): string
    {
        return "RootLasagna";
    }

    //How a placed prefab's setup calls the setup of a widget its entries reach (setupVolumeUp)
    protected prefabSetupCall(name: string): string
    {
        return name + "();";
    }

    //The attributes a placed prefab's setup sets itself, on the Prefab or on a widget its entries reach. All of them. A
    //scene's widgets are all built before its signals could fire
    protected placedAttributes(_target: SignalTarget, attributes: Attribute[]): Attribute[]
    {
        return attributes;
    }

    //A widget's C++ member, as the generated code reaches it
    protected memberOf(name: string): string
    {
        return "_" + lowerFirst(name);
    }

    //How a widget's setup calls a child's
    protected setupCall(child: WidgetNode, parent: WidgetNode): string
    {
        return "setup" + child.name + "(*" + parent.local + ");";
    }

    //The attributes a widget's own setup sets. Those nothing else took
    protected ownAttributes(widget: WidgetNode, consumed: ReadonlySet<Attribute>): Attribute[]
    {
        return widget.element.attributes.filter(attribute => !consumed.has(attribute));
    }

    //build(): the scene, its root Lasagna, then each widget's setup.
    private buildStatements(root: Element, rootLasagna: WidgetNode): Statement[]
    {
        const sceneLine = this.lineOf(root);
        const lasagnaLine = this.lineOf(rootLasagna.element);
        const statements: Statement[] =
        [
            { text: "if(!_parentWindow)" },
            { text: "    return;" },
            { text: "" },
            { text: "_scene = RetroFuturaGUI::SceneLoader::CreateScene(" + JSON.stringify(this._name) + ", _parentWindow);", line: sceneLine },
            { text: "" },
            { text: "if(!_scene)" },
            { text: "    return;" },
            { text: "" },
            { text: "const RetroFuturaGUI::SceneLoader::AssetScope assets { *_scene }; //What the widgets below load counts as this scene's." }
        ];

        //The root Lasagna takes its tracks through the scene; whatever else is written on it goes to the Lasagna itself.
        const consumed = new Set<Attribute>(rootLasagna.element.attributes.filter(attribute => "Name" === attribute.name));
        const axis = this.constructorArguments(rootLasagna, consumed);

        if (undefined !== axis)
        {
            statements.push(...this.overridden(rootLasagna, (built, used) =>
            {
                const builtAxis = built === rootLasagna ? axis : this.constructorArguments(built, used);
                return undefined === builtAxis ? [] : [{ text: "_scene->SetLasagnaAxis(" + builtAxis + ", _parentWindow->GetProjection());", line: lasagnaLine }];
            }));
        }

        //The sources first, so what the widgets below are bound to has its size already
        for (const source of this._sources)
            statements.push(...this.sourceStatements(source));

        const sceneClass = this._schema.classes["Scene"];

        if (sceneClass)
        {
            const attributes = root.attributes.filter(attribute => "Name" !== attribute.name);
            const aesthetic = attributes.find(attribute => "Aesthetic" === attribute.name);

            if (aesthetic)
                statements.push(...this.aestheticStatements(aesthetic, "_scene->"));

            statements.push(...this.attributeStatements(sceneClass, "Scene", attributes.filter(attribute => attribute !== aesthetic), "_scene->"));

            for (const part of this._sceneParts)
                statements.push(...this.guarded(part, this.partStatements(sceneClass, part, "_scene->")));
        }

        statements.push(
            { text: "" },
            { text: rootLasagna.member + " = _scene->GetRootContainer<RetroFuturaGUI::Lasagna>();", line: lasagnaLine },
            { text: "RetroFuturaGUI::Lasagna* " + rootLasagna.local + " { " + rootLasagna.member + ".Get() };" },
            { text: "" },
            { text: "if(!" + rootLasagna.local + ")" },
            { text: "    return;" });

        statements.push(...this.widgetBody(rootLasagna, consumed));

        if (0 < this._stateOverrides.length)
        {
            statements.push(
                { text: "" },
                { text: "//The values the app's state picks, now and again whenever it changes" },
                { text: "followStateConditions();" },
                { text: "_scene->Connect_OnUpdate([this]() { followStateConditions(); }, false);" });
        }

        return statements;
    }

    //Whether the guard, or one it sits in, is a branch of a condition on the app's state
    private hasStateGuard(guard: Guard): boolean
    {
        for (let current: Guard | undefined = guard; current; current = current.outer)
        {
            if (isStateGuard(current))
                return true;
        }

        return false;
    }

    //For each condition on the app's state. A function finding the branch that holds, one setting its values, and one
    //checking them all once a frame, which sets a condition's branch again when it changes
    private buildStateFunctions(): void
    {
        const groups = new Map<Branch, StateOverride[]>();

        for (const override of this._stateOverrides)
        {
            const first = override.guard.earlier[0] ?? override.guard.branch;
            groups.set(first, [...(groups.get(first) ?? []), override]);
        }

        const follow: Statement[] = [];
        let index = 0;

        for (const overrides of groups.values())
        {
            const branches = overrides.map(override => [...override.guard.earlier, override.guard.branch]).reduce((longest, list) => list.length > longest.length ? list : longest, [] as Branch[]);
            const find: Statement[] = [];
            let hasElse = false;

            for (const [position, branch] of branches.entries())
            {
                if (!branch.condition)
                {
                    find.push({ text: "return " + position + ";", line: this.lineOf(branch) });
                    hasElse = true;
                    break;
                }

                const code = this.stateConditionCode(branch.condition);

                if (undefined === code)
                    return;

                find.push({ text: "if(" + code + ")", line: this.lineOf(branch) }, { text: "    return " + position + ";" }, { text: "" });
            }

            if (!hasElse)
                find.push({ text: "return " + branches.length + "; //none holds, so none sets anything." });

            const apply: Statement[] = [];

            for (const [position, branch] of branches.entries())
            {
                const own = overrides.filter(override => branch === override.guard.branch);

                if (0 === own.length)
                    continue;

                apply.push({ text: "if(" + position + " == branch)" }, { text: "{" });

                for (const override of own)
                    apply.push(...this.stateOverrideStatements(override).map(statement => ({ ...statement, text: statement.text ? "    " + statement.text : statement.text })));

                apply.push({ text: "}" }, { text: "" });
            }

            while (apply.length && "" === apply[apply.length - 1]?.text)
                apply.pop();

            this._stateFunctions.push(
                { signature: "findStateBranch" + index + "() const", returnType: "u32", statements: find },
                { signature: "applyStateBranch" + index + "(const u32 branch)", returnType: "void", statements: apply });
            follow.push(
                { text: "const u32 branch" + index + " { findStateBranch" + index + "() };" },
                { text: "" },
                { text: "if(branch" + index + " != _stateBranch" + index + ")" },
                { text: "{" },
                { text: "    _stateBranch" + index + " = branch" + index + ";" },
                { text: "    applyStateBranch" + index + "(branch" + index + ");" },
                { text: "}" });
            index++;
        }

        this._stateConditionCount = index;

        if (0 < index)
            this._stateFunctions.push({ signature: "followStateConditions()", returnType: "void", statements: follow });
    }

    //A value the widget is built from has no setter of its own name, as its struct names it. A Lasagna's Rows are set by
    //SetRowDefinition, after AxisDefinition's member _RowDefinition. Here such a value gets that setter
    private withStructSetters(schemaClass: SchemaClass, attributes: readonly Attribute[]): Attribute[]
    {
        const fields = schemaClass.constructorArgs.map(parameter => this._schema.classes[parameter.type]).filter(candidate => "struct" === candidate?.role).map(candidate => candidate?.fields ?? {});

        return attributes.map(attribute =>
        {
            if (schemaClass.setters[attribute.setter])
                return attribute;

            const member = fields.map(candidate => candidate[attribute.name]?.member).find(candidate => candidate);
            const setter = member?.replace(/^_/, "");
            return setter && schemaClass.setters[setter] ? { ...attribute, setter: setter } : attribute;
        });
    }

    //What one <@Name …> in an app-state branch sets on its widget, through its member, which may be empty
    private stateOverrideStatements(override: StateOverride): Statement[]
    {
        const widget = this._widgets.find(candidate => override.name === candidate.name);

        if (!widget)
        {
            this.error(override.element, "The scene has no widget named " + override.name + ".");
            return [];
        }

        if (override.element.value)
            this.error(override.element.value, "<@" + override.name + "> holds values as attributes and parts as elements, not a value.");

        const target = widget.member + "->";
        const valueType = this.valueTypeOf(widget.schemaClass, widget.element, new Set<Attribute>());
        const own = this.attributeStatements(widget.schemaClass, widget.type, this.withStructSetters(widget.schemaClass, override.element.attributes.filter(attribute => "Name" !== attribute.name)), target, valueType);

        for (const part of override.element.elements.filter(child => widget.schemaClass.parts[child.name]))
            own.push(...this.partStatements(widget.schemaClass, part, target));

        own.push(...this.structSetterStatements(widget.schemaClass, override.element.elements.filter(child => !widget.schemaClass.parts[child.name]), target));

        if (0 === own.length)
            return [];

        const statements: Statement[] = [{ text: "if(" + widget.member + ")" }, { text: "{" }, ...own.map(statement => ({ ...statement, text: "    " + statement.text })), { text: "}" }];
        return this.guardedBy([override.guard.outer], override.element, statements); //where the platform condition around it holds
    }

    //A condition on the app's state as C++: @Music.IsPlaying is True is _music.IsPlaying() == true
    private stateConditionCode(condition: Condition): string | undefined
    {
        switch (condition.kind)
        {
            case "Logic":
            {
                const left = this.stateConditionCode(condition.left);
                const right = this.stateConditionCode(condition.right);

                if (undefined === left || undefined === right)
                    return undefined;

                switch (condition.operator)
                {
                    case "and":
                        return "(" + left + " && " + right + ")";
                    case "or":
                        return "(" + left + " || " + right + ")";
                    case "xor":
                        return "(" + left + " != " + right + ")";
                    case "nor":
                        return "!(" + left + " || " + right + ")";
                    case "nand":
                        return "!(" + left + " && " + right + ")";
                }

                return undefined;
            }
            case "Comparison":
            {
                const left = this.stateOperandCode(condition.left);

                if (undefined === left)
                    return undefined;

                //Both ends count as inside
                if ("between" === condition.operator || "outside" === condition.operator)
                {
                    const [low = 0, high = 0] = "Literal" === condition.right.kind && Array.isArray(condition.right.value) ? condition.right.value as readonly number[] : [];
                    return "between" === condition.operator ? "(" + low + " <= " + left + " && " + high + " >= " + left + ")" : "(" + low + " > " + left + " || " + high + " < " + left + ")";
                }

                const right = this.stateOperandCode(condition.right);

                if (undefined === right)
                    return undefined;

                //The literal on the left, as the library writes comparisons: true == _music.IsPlaying(), 60 <= …GetRefreshRate()
                const [written, flipped] = comparisonCode[condition.operator];
                return "Literal" === condition.right.kind ? right + " " + flipped + " " + left : left + " " + written + " " + right;
            }
            case "Group":
            {
                const inner = this.stateConditionCode(condition.inner);
                return undefined === inner ? undefined : "(" + inner + ")";
            }
            default:
                this.error(condition, "A condition on the app's state compares a value with True or False: @Music.IsPlaying is True.");
                return undefined;
        }
    }

    //@Music.IsPlaying as _music.IsPlaying(), ProgressiveScan as TelevisionOutput's, True as true
    private stateOperandCode(operand: Operand): string | undefined
    {
        if ("Literal" === operand.kind && "boolean" === typeof operand.value)
            return operand.value ? "true" : "false";

        if ("Literal" === operand.kind && "number" === typeof operand.value)
            return String(operand.value);

        if ("Television" === operand.kind)
        {
            this._headers.add("TelevisionOutput.hpp");
            return "RetroFuturaGUI::TelevisionOutput::" + televisionGetters[operand.name] + "()";
        }

        if ("Group" === operand.kind)
            return this.stateConditionCode(operand);

        if ("State" !== operand.kind)
        {
            this.error(operand, "A condition on the app's state compares a value with True or False: @Music.IsPlaying is True.");
            return undefined;
        }

        const source = this._sources.find(candidate => operand.source === candidate.name);

        if (!source)
        {
            this.error(operand, "The scene holds nothing named " + operand.source + ".");
            return undefined;
        }

        const value = source.schemaClass.values?.[operand.value];

        if (!value || "bool" !== value.type)
        {
            const names = Object.entries(source.schemaClass.values ?? {}).filter(([, entry]) => "bool" === entry.type).map(([name]) => name);
            this.error(operand, "<" + source.element.name + "> has no " + operand.value + " to read here" + (names.length ? ": " + names.join(", ") + "." : "."));
            return undefined;
        }

        return source.member + "." + value.getter + "()";
    }

    //A widget's setup: it's added to its parent, then given its values, parts, signals and widgets.
    protected setupStatements(widget: WidgetNode): Statement[]
    {
        const parent = widget.parent as WidgetNode;
        const container = parent.schemaClass.container;
        const items = widget.isItem ? parent.schemaClass.items : undefined; //an item takes no place.
        const line = this.lineOf(widget.element);
        const consumed = new Set<Attribute>([...widget.element.attributes.filter(attribute => "Name" === attribute.name || "ExcludeOn" === attribute.name), ...(this._takenByParent.get(widget) ?? [])]);
        const placement = items ? "" : this.placementArgument(widget, consumed);

        if (widget.prefab && !items && "" === placement)
        {
            this.error(widget.element, "A prefab is built into a container that places it, such as a Lasagna, not into a " + parent.type + " yet.");
            return [];
        }

        if (widget.prefab)
            return container && undefined !== placement ? this.prefabInstanceStatements(widget, widget.prefab, placement, consumed) : [];

        //A container adding one kind of widget builds it itself, its constructor's values included: AddRadioButton(name, index)
        const buildsItself = !items && container?.widget;
        const constructor = buildsItself ? "" : this.constructorArguments(widget, consumed);
        const add = items ? items.add + "<" + widget.schemaClass.cpp + ">" : !container ? undefined : container.widget ? container.add : container.add + "<" + widget.schemaClass.cpp + ">";

        if (!add || undefined === placement || undefined === constructor)
            return [];

        const addLine = (built: WidgetNode, used: Set<Attribute>): Statement[] =>
        {
            const builtPlacement = built === widget || items ? placement : this.placementArgument(built, used);
            const builtConstructor = built === widget ? constructor : buildsItself ? "" : this.constructorArguments(built, used);

            if (undefined === builtPlacement || undefined === builtConstructor)
                return [];

            const callArguments = [JSON.stringify(widget.name), ...(builtPlacement ? [builtPlacement] : []), ...(builtConstructor ? [builtConstructor] : [])];
            return [{ text: widget.member + " = " + parent.local + "." + add + "(" + callArguments.join(", ") + ");", line: line }];
        };
        const statements: Statement[] =
        [
            ...this.overridden(widget, addLine),
            { text: widget.schemaClass.cpp + "* " + widget.local + " { " + widget.member + ".Get() };" },
            { text: "" },
            { text: "if(!" + widget.local + ")" },
            { text: "    return;" }
        ];

        statements.push(...this.widgetBody(widget, consumed));
        return statements;
    }

    //What a widget's element says beyond where it goes: its values, its parts, its signals, then the widgets inside it.
    protected widgetBody(widget: WidgetNode, consumed: Set<Attribute>): Statement[]
    {
        const target = widget.local + "->";
        const statements: Statement[] = [];
        const valueType = this.valueTypeOf(widget.schemaClass, widget.element, consumed);
        const own = this.ownAttributes(widget, consumed);
        const body = this.attributeStatements(widget.schemaClass, widget.type, own, target, valueType);

        for (const part of widget.parts.filter(candidate => widget.schemaClass.parts[candidate.name]))
            body.push(...this.guarded(part, this.partStatements(widget.schemaClass, part, target)));

        body.push(...this.structSetterStatements(widget.schemaClass, widget.parts.filter(part => !widget.schemaClass.parts[part.name]), target));
        body.push(...this.overrideStatements(widget, target, valueType));

        if (0 < body.length)
            statements.push({ text: "" }, ...body);

        //After its values, so the model shows its file before its meshes are looked up in it
        if (0 < (widget.meshes ?? []).length)
        {
            statements.push({ text: "" });

            for (const mesh of widget.meshes ?? [])
            {
                this._meshSetups.push({ name: mesh.setup, statements: this.meshSetupStatements(widget, mesh) });
                statements.push(...this.guarded(mesh.element, [{ text: mesh.setup + "();", line: this.lineOf(mesh.element) }]));
            }
        }

        const children = widget.schemaClass.container?.children;

        if (children && 0 < widget.children.length)
        {
            const flex = this.childrenStructs(widget, children.type);

            if (undefined !== flex)
            {
                const name = widget.local + "Children";
                //With a widget left out of some platform every entry ends in a comma, which C++ allows after the last
                const hasExclusions = widget.children.some(child => child.element.guard);
                statements.push({ text: "" }, { text: "std::array " + name, line: this.lineOf(widget.element) }, { text: "{" });
                flex.forEach((text, index) =>
                {
                    const child = widget.children[index] as WidgetNode;
                    statements.push(...this.excluded(child, [{ text: "    " + text + (hasExclusions || index + 1 < flex.length ? "," : ""), line: this.lineOf(child.element) }]));
                });
                statements.push({ text: "};" }, { text: "" }, { text: widget.local + "->" + children.call + "(" + name + ");", line: this.lineOf(widget.element) });
                this._headers.add("<array>");
            }
        }

        if (0 < widget.children.length)
        {
            statements.push({ text: "" });

            for (const child of widget.children)
                statements.push(...this.excluded(child, [{ text: this.setupCall(child, widget) }]));
        }

        return statements;
    }

    //A mesh's setup: the model hands it out by its name, then it's given its values, signals, parts and motions. A mesh the
    //file lacks skips only its own setup
    private meshSetupStatements(model: WidgetNode, mesh: MeshNode): Statement[]
    {
        const named = model.schemaClass.namedPart;
        const meshClass = named ? this._schema.classes[named.type] : undefined;

        if (!named || !meshClass)
            return [];

        const line = this.lineOf(mesh.element);
        const statements: Statement[] =
        [
            { text: model.schemaClass.cpp + "* " + model.local + " { " + model.member + ".Get() };" },
            { text: "" },
            { text: "if(!" + model.local + ")" },
            { text: "    return;" },
            { text: "" },
            { text: mesh.member + " = " + model.local + "->" + named.getter + "(" + JSON.stringify(mesh.name) + ");", line: line },
            { text: meshClass.cpp + "* " + mesh.local + " { " + mesh.member + ".Get() };" },
            { text: "" },
            { text: "if(!" + mesh.local + ")" },
            { text: "    return;" }
        ];

        const target = mesh.local + "->";
        const body = this.attributeStatements(meshClass, "@" + mesh.name, mesh.element.attributes, target);
        const structs: Element[] = [];

        for (const child of mesh.element.elements)
        {
            if (meshClass.parts[child.name])
                body.push(...this.guarded(child, this.partStatements(meshClass, child, target)));
            else if (this.structSetterOf(meshClass, child.name))
                structs.push(child);
            else
                this.error(child, child.name + " isn't a part or a motion of a mesh: " + [...Object.keys(meshClass.parts), "RotateX/Y/Z", "MoveX/Y/Z", "ScaleX/Y/Z"].join(", ") + ".");
        }

        body.push(...this.structSetterStatements(meshClass, structs, target));

        if (0 < body.length)
            statements.push({ text: "" }, ...body);

        return statements;
    }

    //A placed prefab's setup: the prefab's Build adds it with the prefab file's values, then its own values go to the
    //Prefab, and every widget its entries reach gets a setup of its own (setupVolumeButtonUp)
    private prefabInstanceStatements(widget: WidgetNode, prefab: PrefabModel, placement: string, consumed: Set<Attribute>): Statement[]
    {
        const parent = widget.parent as WidgetNode;
        const statements: Statement[] =
        [
            { text: widget.member + " = " + prefab.cpp + "::Build(" + parent.local + ", " + JSON.stringify(widget.name) + ", " + placement + ");", line: this.lineOf(widget.element) },
            { text: "RetroFuturaGUI::Prefab* " + widget.local + " { " + widget.member + "._Prefab.Get() };" },
            { text: "" },
            { text: "if(!" + widget.local + ")" },
            { text: "    return;" }
        ];

        const prefabTarget: SignalTarget = { name: widget.name, schemaClass: widget.schemaClass, type: widget.type, local: widget.local, member: widget.member + "._Prefab" };
        const body = this.attributeStatements(widget.schemaClass, widget.type, this.placedAttributes(prefabTarget, widget.element.attributes.filter(attribute => !consumed.has(attribute))), widget.local + "->");

        if (0 < body.length)
            statements.push({ text: "" }, ...body);

        //In the prefab's order, each widget its entries reach, inside the prefabs it places too. The type's values first, so its
        //own win (the cascade).
        const calls: Statement[] = [];

        for (const reached of reachedWidgets(prefab))
        {
            const child = reached.child;
            //A placed prefab's <@Name> holding only entries for its widgets sets nothing on its Prefab
            const entries = entriesReaching(widget.prefabEntries ?? [], reached).filter(entry => !child.prefab || 0 < entry.element.attributes.length);

            if (0 === entries.length)
                continue;

            const suffix = reached.names.join("");
            const local = widget.local + suffix;
            const member = widget.member + reached.member;
            const setupName = "setup" + widget.name + suffix;

            if (this._prefabSetups.some(setup => setupName === setup.name))
            {
                this.error(entries[0]?.element ?? widget.element, "Two widgets of " + widget.name + " would both get the setup " + setupName + "; rename one of them.");
                continue;
            }

            const childStatements: Statement[] =
            [
                { text: child.schemaClass.cpp + "* " + local + " { " + member + ".Get() };" },
                { text: "" },
                { text: "if(!" + local + ")" },
                { text: "    return;" }
            ];

            for (const entry of entries)
            {
                const element = entry.element;
                const isNamed = element.name.startsWith("@");
                const entryConsumed = new Set<Attribute>();
                const valueType = this.valueTypeOf(child.schemaClass, element, entryConsumed, child.valueType);
                const elementName = isNamed ? child.type + " " + reached.names.join(".") : child.type;
                const target: SignalTarget = { name: widget.name + suffix, schemaClass: child.schemaClass, type: elementName, local: local, member: member };
                const entryStatements = this.attributeStatements(child.schemaClass, elementName, this.placedAttributes(target, element.attributes.filter(attribute => !entryConsumed.has(attribute))), local + "->", valueType);

                //A placed prefab's <@Name> holds entries for its widgets, read as such, not parts
                for (const part of child.prefab ? [] : element.elements)
                {
                    if (!child.schemaClass.parts[part.name])
                    {
                        this.error(part, part.name + " isn't a part of " + child.type + ".");
                        continue;
                    }

                    entryStatements.push(...this.guarded(part, this.partStatements(child.schemaClass, part, local + "->")));
                }

                const guardedStatements = this.guardedBy(entry.guards, element, entryStatements);

                if (0 < guardedStatements.length)
                    childStatements.push({ text: "" }, ...guardedStatements);
            }

            this._prefabSetups.push({ name: setupName, statements: childStatements });
            calls.push({ text: this.prefabSetupCall(setupName) });
        }

        if (0 < calls.length)
            statements.push({ text: "" }, ...calls);

        return statements;
    }

    //Where the widget goes in its container: a Lasagna's CellPlacement, or a MenuBar's index. "" in a ScrollView.
    protected placementArgument(widget: WidgetNode, consumed: Set<Attribute>): string | undefined
    {
        const parent = widget.parent as WidgetNode;
        const container = parent.schemaClass.container;
        const placement = container?.placement ?? "";

        //A ScrollView stacks its widgets in the order they're written, so nothing places them in it
        if (container && "" === placement)
        {
            const placementFields = Object.keys(this._schema.classes["CellPlacement"]?.fields ?? {});

            for (const attribute of widget.element.attributes.filter(candidate => placementFields.includes(candidate.name) && !widget.schemaClass.setters[candidate.name]))
            {
                consumed.add(attribute);
                this.error(attribute, "A " + parent.type + " stacks its widgets in the order they're written: " + attribute.name + " places nothing in it.");
            }

            return "";
        }

        if (this._schema.classes[placement])
            return this.structLiteral(placement, widget.element, consumed);

        if (integerTypes.has(placement))
            return String(widget.index);

        //A Tab's page, a container, by the title its field shows. Its Name when left out
        if ("string_view" === placement)
        {
            if (!widget.schemaClass.container)
                this.error(widget.element, "A " + parent.type + "'s pages are containers, such as <Lasagna>, not a " + widget.type + ".");

            const title = widget.element.attributes.find(candidate => "Title" === candidate.name);

            if (!title)
                return JSON.stringify(widget.name);

            consumed.add(title);

            if ("String" !== title.value?.kind)
            {
                this.error(title.value ?? title, "Title takes the text the page's field shows: Title=\"Settings\".");
                return JSON.stringify(widget.name);
            }

            return JSON.stringify(title.value.value);
        }

        //A RadioButtonGroup's cell, by its Row and Column, each 0 when left out
        if ("IntVector2" === placement)
        {
            const cell = ["Row", "Column"].map(name =>
            {
                const attribute = widget.element.attributes.find(candidate => name === candidate.name);

                if (!attribute)
                    return "0";

                consumed.add(attribute);

                if ("Integer" !== attribute.value?.kind || 0 > attribute.value.value)
                {
                    this.error(attribute.value ?? attribute, name + " takes a whole number from 0 on.");
                    return "0";
                }

                return String(attribute.value.value);
            });

            return "RetroFuturaGUI::IntVector2(" + cell.join(", ") + ")";
        }

        this.error(widget.element, parent.type + " adds widgets with a " + placement + ", which Roux can't write yet.");
        return undefined;
    }

    //What the widget's constructor takes after the parent window, from its attributes: an Image's ImagePath, or a struct
    //such as a Lasagna's AxisDefinition from the struct's fields (Rows, Columns, Layers). An empty string when it takes
    //nothing; undefined after an error.
    protected constructorArguments(widget: WidgetNode, consumed: Set<Attribute>): string | undefined
    {
        const values: string[] = [];

        for (const parameter of widget.schemaClass.constructorArgs)
        {
            if ("struct" === this._schema.classes[parameter.type]?.role)
            {
                const literal = this.structLiteral(parameter.type, widget.element, consumed);

                if (undefined === literal)
                    return undefined;

                values.push(literal);
                continue;
            }

            const attributeName = upperFirst(parameter.name);
            const attribute = widget.element.attributes.find(candidate => attributeName === candidate.name);

            if (!attribute)
            {
                if (parameter.hasDefault)
                    break;

                this.error(widget.element, "<" + widget.type + "> needs " + attributeName + ".");
                return undefined;
            }

            consumed.add(attribute);
            const value = this.convertAt(attribute, parameter.type, widget.schemaClass.cpp, parameter.name);

            if (undefined === value)
                return undefined;

            values.push(value);
        }

        return values.join(", ");
    }

    //One struct per child of a widget whose children setter takes them: a MenuBar's FlexDefinitions. What each child gives
    //to it is kept, so the child's own setup leaves it out.
    protected childrenStructs(widget: WidgetNode, type: string): string[] | undefined
    {
        const literals: string[] = [];
        let isValid = true;

        for (const child of widget.children)
        {
            const consumed = new Set<Attribute>();
            this._takenByParent.set(child, consumed);
            const literal = this.structLiteral(type, child.element, consumed);

            if (undefined === literal)
                isValid = false;
            else
                literals.push(literal);
        }

        return isValid ? literals : undefined;
    }

    //Signals

    //The function a signal calls for Slots.X, Scenes.X or Window.X.
    protected connection(value: Value, argumentCount: number): { lambda: string; isAsync: boolean } | undefined
    {
        const [kind, name] = "Reference" === value.kind && 2 === value.segments.length ? value.segments : [];
        const ignoring = 0 === argumentCount ? "[this]()" : "[this](auto&&...)";

        if ("Slots" === kind && name && sceneSlots.has(name))
            return this.sceneSlotConnection(value, name);

        if ("Slots" === kind && name && windowSlots.has(name))
            return this.windowSlotConnection(value, name);

        if ("Reference" === value.kind && value.arguments)
        {
            this.error(value, "Only LoadScene, UnloadScene, OpenWindow and CloseWindow take values in parentheses: OnClick=Slots.LoadScene(Scenes.MainScene), OnClick=Slots.OpenWindow(Windows.SideWindow).");
            return undefined;
        }

        if ("Slots" === kind && name)
        {
            const slot = this._slots.get(name);

            if (!slot)
            {
                this.error(value, "The scene declares no slot " + name + ": add <Slot>void " + name + "()</Slot>.");
                return undefined;
            }

            if (0 === slot.paramCount)
                return { lambda: ignoring + " { " + name + "(); }", isAsync: slot.isAsync };

            if (slot.paramCount !== argumentCount)
            {
                this.error(value, name + " takes " + slot.paramCount + " values, but the signal hands over " + argumentCount + ".");
                return undefined;
            }

            this._usesForward = true;
            return { lambda: "[this](auto&&... arguments) { " + name + "(std::forward<decltype(arguments)>(arguments)...); }", isAsync: slot.isAsync };
        }

        if ("Scenes" === kind && name)
        {
            this.error(value, "A signal loads a scene with Slots.LoadScene(Scenes." + name + "), and takes one out with Slots.UnloadScene(Scenes." + this._name + ").");
            return undefined;
        }

        if ("Windows" === kind && name)
        {
            this.error(value, "A signal opens a window with Slots.OpenWindow(Windows." + name + "), and closes it with Slots.CloseWindow(Windows." + name + ").");
            return undefined;
        }

        if ("Window" === kind && name)
        {
            const slot = this._schema.classes["Window"]?.slots[name];

            if (!slot || 0 < slot.params.length)
            {
                const names = Object.keys(this._schema.classes["Window"]?.slots ?? {});
                this.error(value, "The window has no slot " + name + ": " + names.join(", ") + ".");
                return undefined;
            }

            return { lambda: ignoring + " { callWindowSlot(&RetroFuturaGUI::Window::" + slot.call + "); }", isAsync: false };
        }

        //@Music.Play. A function of one of the scene's sources, as of a widget
        const source = kind?.startsWith("@") && name ? this._sources.find(candidate => kind.slice(1) === candidate.name) : undefined;

        if (source && name)
        {
            const slot = source.schemaClass.slots[name];
            const callArguments = slot ? builtInArguments(slot.params) : undefined;

            if (!slot || !callArguments)
            {
                const names = Object.entries(source.schemaClass.slots).filter(([, entry]) => builtInArguments(entry.params)).map(([slotName]) => slotName);
                this.error(value, "<" + source.element.name + "> has no function " + name + (names.length ? ": " + names.join(", ") + "." : "."));
                return undefined;
            }

            return { lambda: ignoring + " { " + source.member + "." + slot.call + "(" + callArguments.join(", ") + "); }", isAsync: false };
        }

        //A part its missing feature left out was reported at its element already
        if (kind?.startsWith("@") && this._partsWithoutFeature.has(kind.slice(1)))
            return undefined;

        //@FishtankVR.OpenSettings: a function of one of the scene's own parts written on <Scene>, reached by the part's getter
        const part =kind?.startsWith("@") && name ? this._sceneParts.find(candidate => kind.slice(1) === candidate.name) : undefined;
        const partEntry = part ? this._schema.classes["Scene"]?.parts[part.name] : undefined;
        const partClass = partEntry ? this._schema.classes[partEntry.type] : undefined;

        if (part && name && partEntry && partClass)
        {
            const slot = partClass.slots[name];
            const callArguments = slot ? builtInArguments(slot.params) : undefined;

            if (!slot || !callArguments)
            {
                const names = Object.entries(partClass.slots).filter(([, entry]) => builtInArguments(entry.params)).map(([slotName]) => slotName);
                this.error(value, "<" + part.name + "> has no function " + name + (names.length ? ": " + names.join(", ") + "." : "."));
                return undefined;
            }

            return { lambda: ignoring + " { _scene->" + partEntry.getter + "()." + slot.call + "(" + callArguments.join(", ") + "); }", isAsync: false };
        }

        //@Bars.StepUp: a function of one of the scene's widgets, a library method tagged @bechaml slot.
        if (kind?.startsWith("@") && name)
        {
            const widgetName = kind.slice(1);
            const widget = this._widgets.find(node => widgetName === node.name);

            if (!widget)
            {
                this.error(value, "The scene has no widget named " + widgetName + ".");
                return undefined;
            }

            if (widget.prefab)
            {
                this.error(value, widgetName + " is a placed prefab; connect one of its widgets' signals instead, inside <Prefab:" + widget.prefab.name + "> as <@Name On…=…>.");
                return undefined;
            }

            const slot = widget.schemaClass.slots[name];
            const callArguments = slot ? builtInArguments(slot.params) : undefined;

            if (!slot || !callArguments)
            {
                const names = Object.entries(widget.schemaClass.slots).filter(([, entry]) => builtInArguments(entry.params)).map(([slotName]) => slotName);
                this.error(value, "A " + widget.type + " has no function " + name + (names.length ? ": " + names.join(", ") + "." : "; it has none to call yet."));
                return undefined;
            }

            return { lambda: ignoring + " { if(!" + widget.member + ") return; " + widget.member + "->" + slot.call + "(" + callArguments.join(", ") + "); }", isAsync: false };
        }

        //@Cassette.Reel_Left.StartMotions: a function of one of a model's meshes the markup sets, <@Reel_Left>
        const [modelReference, meshName, meshSlotName, ...extra] = "Reference" === value.kind && !value.arguments ? value.segments : [];

        if (modelReference?.startsWith("@") && meshName && meshSlotName && 0 === extra.length)
        {
            const model = this._widgets.find(node => modelReference.slice(1) === node.name);
            const mesh = model?.meshes?.find(candidate => meshName === candidate.name);
            const meshClass = model?.schemaClass.namedPart ? this._schema.classes[model.schemaClass.namedPart.type] : undefined;

            if (!model || !meshClass)
            {
                this.error(value, model ? model.name + " has no meshes to reach." : "The scene has no widget named " + modelReference.slice(1) + ".");
                return undefined;
            }

            if (!mesh)
            {
                this.error(value, model.name + "'s mesh " + meshName + " isn't set in the markup: add <@" + (/^[A-Za-z_]\w*$/.test(meshName) ? meshName : "\"" + meshName + "\"") + "/> inside <" + model.type + " Name=\"" + model.name + "\">.");
                return undefined;
            }

            const slot = meshClass.slots[meshSlotName];
            const callArguments = slot ? builtInArguments(slot.params) : undefined;

            if (!slot || !callArguments)
            {
                const names = Object.entries(meshClass.slots).filter(([, entry]) => builtInArguments(entry.params)).map(([slotName]) => slotName);
                this.error(value, "A mesh has no function " + meshSlotName + (names.length ? ": " + names.join(", ") + "." : "; it has none to call yet."));
                return undefined;
            }

            return { lambda: ignoring + " { if(!" + mesh.member + ") return; " + mesh.member + "->" + slot.call + "(" + callArguments.join(", ") + "); }", isAsync: false };
        }

        this.unknownTarget(value, "Slots.<Name>, Slots.LoadScene(Scenes.<Name>), Slots.OpenWindow(Windows.<Name>), Window.<Name>, @<Widget>.<Function> or @<Model>.<Mesh>.<Function>");
        return undefined;
    }

    //Slots.LoadScene(Scenes.MainScene) and Slots.UnloadScene(Scenes.MainScene): the scene's own slots, from GeneratedScene
    private sceneSlotConnection(value: Value, slotName: string): { lambda: string; isAsync: boolean } | undefined
    {
        const [scene, ...extra] = "Reference" === value.kind ? value.arguments ?? [] : [];
        const [kind, name, ...rest] = "Reference" === scene?.kind && !scene.arguments ? scene.segments : [];

        if ("Scenes" !== kind || !name || 0 < rest.length || 0 < extra.length)
        {
            this.error(value, slotName + " takes the scene it means: Slots." + slotName + "(Scenes.MainScene).");
            return undefined;
        }

        if (!this._project.sceneNames.has(name))
        {
            this.error(scene ?? value, "No scene is named " + name + ".");
            return undefined;
        }

        if ("LoadScene" === slotName)
            this._loads.add(name);

        return { lambda: "[this](auto&&...) { " + slotName + "(" + JSON.stringify(name) + "); }", isAsync: false };
    }

    //Slots.OpenWindow(Windows.SideWindow) and Slots.CloseWindow(Windows.SideWindow): the scene's own slots, from GeneratedScene
    private windowSlotConnection(value: Value, slotName: string): { lambda: string; isAsync: boolean } | undefined
    {
        const [window, ...extra] = "Reference" === value.kind ? value.arguments ?? [] : [];
        const [kind, name, ...rest] = "Reference" === window?.kind && !window.arguments ? window.segments : [];

        if ("Windows" !== kind || !name || 0 < rest.length || 0 < extra.length)
        {
            this.error(value, slotName + " takes the window it means: Slots." + slotName + "(Windows.SideWindow).");
            return undefined;
        }

        //Left unchecked when the generator wasn't told the windows, as for a prefab
        if (this._project.windowNames && !this._project.windowNames.has(name))
        {
            this.error(window ?? value, "No window is named " + name + ".");
            return undefined;
        }

        return { lambda: "[this](auto&&...) { " + slotName + "(" + JSON.stringify(name) + "); }", isAsync: false };
    }

    //Files

    private headerText(): string
    {
        const lines: string[] =
        [
            generatedMark + " from " + this.markupPath() + ". Generate rewrites it, so change the .bechaml instead.",
            "#pragma once",
            "#include \"GeneratedScene.hpp\"",
            "#include \"WidgetReference.hpp\"",
            ...(0 < this._stateConditionCount ? ["#include <limits>"] : []),
            ...[...this._headers].filter(header => !header.startsWith("<")).sort().map(header => "#include \"" + header + "\""),
            "",
            "namespace " + this._project.namespace,
            "{",
            "    class " + this._name + "_p : public GeneratedScene",
            "    {",
            "    public:",
            "        /// @brief Queues the files the scene's markup names with SceneLoader::AddAsset, counted as the scene's, so they",
            "        ///        load before the scene is built and its widgets find them ready.",
            "        static void QueueAssets();",
            "",
            "    protected:",
            "        explicit " + this._name + "_p(RetroFuturaGUI::Window* parentWindow);",
            "",
            "    //Widgets, empty once the scene is gone."
        ];

        //A source's member comes first. The widgets bound to it are the scene's, which goes after the members
        if (0 < this._sources.length)
        {
            lines.splice(lines.length - 1, 0, "    //The scene's own objects, which its widgets may be bound to.");

            for (const source of this._sources)
                lines.splice(lines.length - 1, 0, "        " + source.schemaClass.cpp + " " + source.member + " {};");

            lines.splice(lines.length - 1, 0, "");
        }

        //A placed prefab's member is its struct, which holds a reference to each of its widgets (_volume._ButtonUp). A name
        //used on several platforms is one member
        for (const widget of this._widgets.filter((candidate, index) => index === this._widgets.findIndex(first => first.name === candidate.name)))
            lines.push(widget.prefab ? "        " + widget.prefab.cpp + " " + widget.member + " {};" : "        RetroFuturaGUI::WidgetReference<" + widget.schemaClass.cpp + "> " + widget.member + " { nullptr };");

        //Each mesh's reference is named after its class: a ModelMesh's is a ModelMeshReference
        const meshMembers = this._widgets.flatMap(widget => (widget.meshes ?? []).map(mesh => ({ widget: widget, mesh: mesh })));

        if (0 < meshMembers.length)
        {
            lines.push("", "    //Meshes of the models, empty once a model loads another file or goes.");

            for (const { widget, mesh } of meshMembers)
                lines.push("        " + (this._schema.classes[widget.schemaClass.namedPart?.type ?? ""]?.cpp ?? "") + "Reference " + mesh.member + " { nullptr };");
        }

        if (0 < this._stateConditionCount)
        {
            lines.push("", "    //The branch of each condition on the app's state set last, none at first.");

            for (let index = 0; index < this._stateConditionCount; index++)
                lines.push("        u32 _stateBranch" + index + " { std::numeric_limits<u32>::max() };");
        }

        if (0 < this._slots.size)
        {
            lines.push("", "    //Slots, which the scene's class overrides.");

            for (const slot of this._slots.values())
                lines.push("        virtual " + slot.returnType + " " + slot.name + "(" + slot.params + ") = 0;");
        }

        lines.push("", "    private:", "        void build() override;");

        if (0 < this._stateFunctions.length)
        {
            lines.push("", "    //The conditions on the app's state: the branch that holds, the values it sets, and checking them once a frame.");

            for (const stateFunction of this._stateFunctions)
                lines.push("        " + stateFunction.returnType + " " + stateFunction.signature + ";");
        }

        const setups = this._widgets.filter((widget, index) => widget.parent && index === this._widgets.findIndex(first => first.name === widget.name));

        if (0 < setups.length)
        {
            lines.push("", "    //Setup of each widget, so a widget that can't be built skips only its own.");

            for (const widget of setups)
                lines.push("        void setup" + widget.name + "(" + (widget.parent as WidgetNode).schemaClass.cpp + "& " + (widget.parent as WidgetNode).local + ");");

            for (const setup of [...this._prefabSetups, ...this._meshSetups])
                lines.push("        void " + setup.name + "();");
        }

        lines.push("    };", "}", "");
        return lines.join("\n");
    }

    private sourceText(file: string, build: Statement[], setups: { widget: WidgetNode; statements: Statement[] }[]): string
    {
        const writer = new CppWriter(file, this._scene.file);
        const name = this._project.namespace + "::" + this._name + "_p";
        const includes = ["\"" + this._name + "_p.hpp\"", "\"SceneLoader.hpp\"", ...[...this._headers].filter(header => header.startsWith("<"))];

        if (this._usesForward)
            includes.push("<utility>");

        writer.write(generatedMark + " from " + this.markupPath() + ". Generate rewrites it, so change the .bechaml instead.");

        for (const include of [...new Set(includes)])
            writer.write("#include " + include);

        writer.write("");
        writer.write(name + "::" + this._name + "_p(RetroFuturaGUI::Window* parentWindow) : GeneratedScene(parentWindow)");
        writer.write("{");
        writer.write("}");
        writer.write("");
        writer.write("void " + name + "::QueueAssets()");
        writer.write("{");
        const queued = this.queuedFiles();

        if (0 < queued.length)
            writer.write("    const u32 sceneID { RetroFuturaGUI::SceneLoader::GetSceneID(" + JSON.stringify(this._name) + ") };");

        for (const { file, kind, platforms } of queued)
        {
            const condition = platformsCondition(platforms, this._platforms);

            if (condition)
                writer.write("#if " + condition);

            writer.write("    RetroFuturaGUI::SceneLoader::AddAsset(sceneID, " + JSON.stringify(file) + ", RetroFuturaGUI::AssetKind::" + kind + ");");

            if (condition)
                writer.write("#endif");
        }

        writer.write("}");
        writer.write("");
        writer.write("void " + name + "::build()");
        writer.write("{");
        writer.writeAll(build, "    ");
        writer.write("}");

        for (const { widget, statements } of setups)
        {
            const parent = widget.parent as WidgetNode;
            //A setup is there only where its widget is, so a platform needn't have the widgets it never shows. A name used on
            //several platforms has a setup for each
            const condition = this.guardsCondition(this.guardsOf(widget.element, parent));
            writer.write("");

            if (condition)
                writer.write(condition);

            writer.write("void " + name + "::setup" + widget.name + "(" + parent.schemaClass.cpp + "& " + parent.local + ")");
            writer.write("{");
            writer.writeAll(statements, "    ");
            writer.write("}");

            if (condition)
                writer.write("#endif");
        }

        for (const setup of [...this._prefabSetups, ...this._meshSetups])
        {
            writer.write("");
            writer.write("void " + name + "::" + setup.name + "()");
            writer.write("{");
            writer.writeAll(setup.statements, "    ");
            writer.write("}");
        }

        for (const stateFunction of this._stateFunctions)
        {
            writer.write("");
            writer.write(stateFunction.returnType + " " + name + "::" + stateFunction.signature);
            writer.write("{");
            writer.writeAll(stateFunction.statements, "    ");
            writer.write("}");
        }

        return writer.text();
    }
}
