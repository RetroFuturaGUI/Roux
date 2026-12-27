import path from "node:path";
import type { Document, Element, Value } from "../bechaml/Syntax.js";
import type { Schema } from "../schema/Schema.js";
import type { GenerateProblem } from "./Generator.js";
import { CppWriter, generatedMark, MarkupGenerator, type FileUse, type Statement } from "./MarkupGenerator.js";
import { libraryStylesHeader } from "./StylesGenerator.js";
import { platformDefine, type ConditionPlatforms } from "./ConditionCode.js";

//Generate's windows and start (Roux plan, 6.2.1). A <Window> file lists the scenes it shows, those marked Start shown from
//the beginning, and becomes the window's base class (<Name>_p.hpp and _setup.cpp in source/generated/impl/Windows/), the
//project's start window becomes the start function main.cpp calls (source/generated/impl/Start.cpp).

export const generatedWindowsFolder = "source/generated/impl/Windows";
export const generatedStartFolder = "source/generated/impl";

export interface WindowInput
{
    readonly file: string; //Absolute.
    readonly text: string;
    readonly document: Document;
}

export interface WindowProject
{
    readonly folder: string;
    readonly namespace: string;
    readonly schema: Schema;
    readonly scenes: ReadonlyMap<string, readonly string[]>; //Every scene by name, with the scenes it loads.
    readonly assetFolders: readonly string[]; //The project's, relative to it, as Project.bechaml lists them
    readonly userHeader: string | undefined;
    readonly userSource: string | undefined;
    readonly aestheticNames?: ReadonlySet<string>; //Every Aesthetic the project's files define, for Aesthetic=; left out, none are checked.
    readonly flavorNames?: ReadonlySet<string>; //Every flavor the project's Flavors files define, for Flavors.X. left out, none are checked
    readonly conditionPlatforms?: ConditionPlatforms; //What its conditions are worked out against; left out, every platform
}

export interface WindowResult
{
    readonly name: string | undefined;
    readonly scenes: readonly { name: string; element: Element }[]; //The scenes it lists, so no other window lists them too.
    readonly files: readonly FileUse[]; //What its markup names
    readonly outputs: Map<string, string>;
    readonly problems: GenerateProblem[];
}

export function generateWindow(window: WindowInput, project: WindowProject): WindowResult
{
    return new WindowGenerator(window, project).generate();
}

//GeneratedWindow.hpp and .cpp: what every generated window derives from, with the frame loop.
//windowNames. Every window file's window, which a scene may open by name (OpenWindow). the .cpp builds each by its name
export function generatedWindowBase(folder: string, namespace: string, windowNames: readonly string[] = []): Map<string, string>
{
    const folderPath = path.join(folder, ...generatedWindowsFolder.split("/"));
    const header =
    [
        generatedMark + ". Generate rewrites it.",
        "#pragma once",
        "#include \"GeneratedScene.hpp\"",
        "#include \"Window.hpp\"",
        "#include <concepts>",
        "#include <memory>",
        "#include <string>",
        "#include <string_view>",
        "#include <vector>",
        "",
        "namespace " + namespace,
        "{",
        "    /// @brief What every generated window shares: the native window, the scenes it shows, and the scenes its scenes load",
        "    ///        into it or take out of it once the frame is over",
        "    class GeneratedWindow",
        "    {",
        "    public:",
        "        GeneratedWindow(const GeneratedWindow&) = delete;",
        "        GeneratedWindow(GeneratedWindow&&) = delete;",
        "        auto operator =(const GeneratedWindow&) = delete;",
        "        auto operator =(GeneratedWindow&&) = delete;",
        "        virtual ~GeneratedWindow();",
        "",
        "        /// @brief Constructs a window of type T, then builds it with the scenes it starts with, which can only happen once",
        "        ///        T's own members exist.",
        "        template<std::derived_from<GeneratedWindow> T> static std::unique_ptr<T> Create()",
        "        {",
        "            installWindowHost();",
        "            std::unique_ptr<T> window { std::make_unique<T>() };",
        "            GeneratedWindow& generated { *window };",
        "            generated.build();",
        "            _openWindows.push_back(&generated);",
        "            return window;",
        "        }",
        "",
        "        /// @brief Runs frames until the first window closes, 60 a second at most (RunFrame, one after another).",
        "        static void RunFrames(std::vector<std::unique_ptr<GeneratedWindow>>& windows);",
        "",
        "        /// @brief Runs one frame, and waits out the rest of its 60th of a second. Every window takes the input, then does its",
        "        ///        per-frame work, then draws; then the scenes asked for are loaded and taken out, the windows the scenes asked",
        "        ///        for open and close (GeneratedScene::OpenWindow), and any other window that was asked to close goes. For a host",
        "        ///        that runs the frames itself, between which it does its own work",
        "        /// @return false, running no frame, once the first window closed",
        "        static bool RunFrame(std::vector<std::unique_ptr<GeneratedWindow>>& windows);",
        "",
        "        RetroFuturaGUI::Window* GetWindow() const;",
        "",
        "        /// @brief Whether the window was asked to close. True when there is no window.",
        "        bool WindowShouldClose();",
        "",
        "        void Interact();",
        "        void Update();",
        "        void Draw();",
        "",
        "        /// @brief Takes out the scenes asked to go, and adds the scenes asked for after the ones shown once their files are",
        "        ///        loaded until then they wait for a later frame. Call it after every window drew and SceneLoader::DrainPending",
        "        ///        ran, so no widget of a scene that goes is still running",
        "        void ApplySceneRequests();",
        "",
        "    protected:",
        "        GeneratedWindow() = default;",
        "",
        "        /// @brief Builds the named scene and shows it after the ones shown already. Its files are queued first and finished",
        "        ///        as its widgets ask for them.",
        "        void showScene(std::string_view sceneName);",
        "",
        "        /// @brief What the window's scenes call to load a scene into it or take one out.",
        "        GeneratedScene::SceneRequest sceneRequest();",
        "",
        "        std::unique_ptr<RetroFuturaGUI::Window> _window { nullptr }; //Declared before the scenes, so it outlives them.",
        "",
        "    private:",
        "        struct PendingScene",
        "        {",
        "            GeneratedScene::SceneChange _Change { GeneratedScene::SceneChange::Load };",
        "            std::string _SceneName {};",
        "        };",
        "",
        "        struct PendingWindow",
        "        {",
        "            GeneratedScene::WindowChange _Change { GeneratedScene::WindowChange::Open };",
        "            std::string _WindowName {};",
        "        };",
        "",
        "        /// @brief Gives the scenes what opens and closes windows and finds an open one (GeneratedScene::SetWindowHost).",
        "        static void installWindowHost();",
        "",
        "        /// @brief Builds the window of that name, one of the project's window files; nullptr for a name none has.",
        "        static std::unique_ptr<GeneratedWindow> createWindow(std::string_view windowName);",
        "",
        "        /// @brief The open window of that name, or nullptr.",
        "        static GeneratedWindow* findOpenWindow(std::string_view windowName);",
        "",
        "        /// @brief Opens and closes the windows asked for since the last frame. The start window, the first, never closes here.",
        "        static void applyWindowRequests(std::vector<std::unique_ptr<GeneratedWindow>>& windows);",
        "",
        "        /// @brief Creates the native window and shows the scenes it starts with.",
        "        virtual void build() = 0;",
        "",
        "        /// @brief Builds one of the scenes the window lists; nullptr for a name it doesn't list.",
        "        virtual std::unique_ptr<GeneratedScene> createScene(std::string_view sceneName) = 0;",
        "",
        "        /// @brief Queues the files one of the scenes the window lists names, so they load before it is built.",
        "        virtual void queueAssets(std::string_view sceneName) = 0;",
        "",
        "        /// @brief Whether the window lists the scene.",
        "        virtual bool hasScene(std::string_view sceneName) const = 0;",
        "",
        "        /// @brief Keeps a request until the frame is over, and queues the files of a scene to load. A scene shown or asked",
        "        ///        for already isn't loaded twice; taking one out drops its load still waiting.",
        "        void requestScene(const GeneratedScene::SceneChange change, std::string_view sceneName);",
        "",
        "        /// @brief The shown scene of that name, or the end of the scenes.",
        "        std::vector<std::unique_ptr<GeneratedScene>>::iterator findScene(std::string_view sceneName);",
        "",
        "        /// @brief Whether every file queued for the scene is loaded, or failed to load. True for a scene with none.",
        "        static bool areAssetsLoaded(std::string_view sceneName);",
        "",
        "        std::vector<std::unique_ptr<GeneratedScene>> _scenes {}; //In the window's draw order.",
        "        std::vector<PendingScene> _pendingScenes {};",
        "        static inline std::vector<GeneratedWindow*> _openWindows {}; //Every window built and not yet freed",
        "        static inline std::vector<PendingWindow> _pendingWindows {};",
        "    };",
        "}",
        ""
    ];

    const source =
    [
        generatedMark + ". Generate rewrites it.",
        "#include \"GeneratedWindow.hpp\"",
        ...[...windowNames].sort().map(window => "#include \"" + window + ".hpp\""),
        "#include \"SceneLoader.hpp\"",
        "#include \"PlatformBridge.hpp\"",
        "#include <algorithm>",
        "#include <chrono>",
        "#include <iterator>",
        "#include <print>",
        "#include <thread>",
        "#include <utility>",
        "",
        namespace + "::GeneratedWindow::~GeneratedWindow()",
        "{",
        "    std::erase(_openWindows, this);",
        "",
        "    if(!_window)",
        "        return;",
        "",
        "    //The scenes' widgets go with this window's GL context current, while the window still exists.",
        "    RetroFuturaGUI::Surface::MakeCurrent(_window->GetSurface());",
        "    _scenes.clear();",
        "}",
        "",
        "void " + namespace + "::GeneratedWindow::RunFrames(std::vector<std::unique_ptr<GeneratedWindow>>& windows)",
        "{",
        "    while(RunFrame(windows))",
        "    {",
        "    }",
        "}",
        "",
        "bool " + namespace + "::GeneratedWindow::RunFrame(std::vector<std::unique_ptr<GeneratedWindow>>& windows)",
        "{",
        "    constexpr std::chrono::duration<f64> frameTime { 1.0 / 60.0 };",
        "    std::erase(windows, nullptr);",
        "",
        "    if(windows.empty() || windows.front()->WindowShouldClose())",
        "        return false;",
        "",
        "    const std::chrono::steady_clock::time_point frameStart { std::chrono::steady_clock::now() };",
        "",
        "    //Once per frame, before any window: the typed text, the wheel and the key strokes since the last frame.",
        "    PlatformBridge::Input::NewFrame();",
        "",
        "    //Every window takes the frame's input before any draws, so what one window's input changes in another shows in",
        "    //this frame.",
        "    for(const std::unique_ptr<GeneratedWindow>& window : windows)",
        "        window->Interact();",
        "",
        "    for(const std::unique_ptr<GeneratedWindow>& window : windows)",
        "        window->Update();",
        "",
        "    for(const std::unique_ptr<GeneratedWindow>& window : windows)",
        "        window->Draw();",
        "",
        "    //Every window has drawn: on Android the screen shows its frame now, with the popups over it.",
        "    RetroFuturaGUI::Surface::EndFrame();",
        "",
        "    //After the frame, never during: a scene closed from a widget's slot would otherwise free a widget that is still running.",
        "    RetroFuturaGUI::SceneLoader::DrainPending();",
        "",
        "    for(const std::unique_ptr<GeneratedWindow>& window : windows)",
        "        window->ApplySceneRequests();",
        "",
        "    applyWindowRequests(windows);",
        "",
        "    //Any other window goes once it was asked to close; the first one ends the frames.",
        "    windows.erase(std::remove_if(std::next(windows.begin()), windows.end(), [](const std::unique_ptr<GeneratedWindow>& window) { return window->WindowShouldClose(); }), windows.end());",
        "",
        "    const std::chrono::steady_clock::duration elapsed { std::chrono::steady_clock::now() - frameStart };",
        "",
        "    if(frameTime > elapsed)",
        "        std::this_thread::sleep_for(frameTime - elapsed);",
        "",
        "    return true;",
        "}",
        "",
        "RetroFuturaGUI::Window* " + namespace + "::GeneratedWindow::GetWindow() const",
        "{",
        "    return _window.get();",
        "}",
        "",
        "bool " + namespace + "::GeneratedWindow::WindowShouldClose()",
        "{",
        "    if(!_window)",
        "        return true;",
        "",
        "    return _window->WindowShouldClose();",
        "}",
        "",
        "void " + namespace + "::GeneratedWindow::Interact()",
        "{",
        "    if(!_window)",
        "        return;",
        "",
        "    _window->Interact();",
        "}",
        "",
        "void " + namespace + "::GeneratedWindow::Update()",
        "{",
        "    if(!_window)",
        "        return;",
        "",
        "    _window->Update();",
        "}",
        "",
        "void " + namespace + "::GeneratedWindow::Draw()",
        "{",
        "    if(!_window)",
        "        return;",
        "",
        "    _window->Draw();",
        "}",
        "",
        "void " + namespace + "::GeneratedWindow::ApplySceneRequests()",
        "{",
        "    if(!_window)",
        "        return;",
        "",
        "    if(_pendingScenes.empty())",
        "        return;",
        "",
        "    //The scenes' widgets are made and freed with this window's GL context current.",
        "    RetroFuturaGUI::Surface::MakeCurrent(_window->GetSurface());",
        "",
        "    for(PendingScene& pending : std::exchange(_pendingScenes, {}))",
        "    {",
        "        //Freeing the scene takes it out of the window and lets go of the assets no other scene uses.",
        "        if(GeneratedScene::SceneChange::Unload == pending._Change)",
        "        {",
        "            const std::vector<std::unique_ptr<GeneratedScene>>::iterator found { findScene(pending._SceneName) };",
        "",
        "            if(found != _scenes.end())",
        "                _scenes.erase(found);",
        "",
        "            continue;",
        "        }",
        "",
        "        //A scene is built once its files are loaded, so its widgets find them ready.",
        "        if(!areAssetsLoaded(pending._SceneName))",
        "        {",
        "            _pendingScenes.push_back(std::move(pending));",
        "            continue;",
        "        }",
        "",
        "        std::unique_ptr<GeneratedScene> scene { createScene(pending._SceneName) };",
        "",
        "        if(!scene || !scene->GetScene())",
        "            continue;",
        "",
        "        _window->AddScene(scene->GetScene());",
        "        _scenes.push_back(std::move(scene));",
        "    }",
        "}",
        "",
        "void " + namespace + "::GeneratedWindow::showScene(std::string_view sceneName)",
        "{",
        "    if(!_window)",
        "        return;",
        "",
        "    queueAssets(sceneName);",
        "    std::unique_ptr<GeneratedScene> scene { createScene(sceneName) };",
        "",
        "    if(!scene)",
        "        return;",
        "",
        "    _window->AddScene(scene->GetScene());",
        "    _scenes.push_back(std::move(scene));",
        "}",
        "",
        namespace + "::GeneratedScene::SceneRequest " + namespace + "::GeneratedWindow::sceneRequest()",
        "{",
        "    return [this](const GeneratedScene::SceneChange change, std::string_view sceneName) { requestScene(change, sceneName); };",
        "}",
        "",
        "void " + namespace + "::GeneratedWindow::requestScene(const GeneratedScene::SceneChange change, std::string_view sceneName)",
        "{",
        "    if(!hasScene(sceneName))",
        "    {",
        "        std::println(\"ERROR::GENERATEDWINDOW::SCENE_NOT_LISTED::{}\", sceneName);",
        "        return;",
        "    }",
        "",
        "    const auto isLoadOf = [sceneName](const PendingScene& pending) { return GeneratedScene::SceneChange::Load == pending._Change && sceneName == pending._SceneName; };",
        "",
        "    if(GeneratedScene::SceneChange::Unload == change)",
        "    {",
        "        std::erase_if(_pendingScenes, isLoadOf);",
        "        _pendingScenes.push_back(PendingScene { ._Change = change, ._SceneName = std::string(sceneName) });",
        "        return;",
        "    }",
        "",
        "    //A scene asked to go in the same frame may come back.",
        "    const bool isLeaving { std::ranges::any_of(_pendingScenes, [sceneName](const PendingScene& pending) { return GeneratedScene::SceneChange::Unload == pending._Change && sceneName == pending._SceneName; }) };",
        "",
        "    if((findScene(sceneName) != _scenes.end() && !isLeaving) || std::ranges::any_of(_pendingScenes, isLoadOf))",
        "        return;",
        "",
        "    _pendingScenes.push_back(PendingScene { ._Change = change, ._SceneName = std::string(sceneName) });",
        "    queueAssets(sceneName);",
        "}",
        "",
        "void " + namespace + "::GeneratedWindow::installWindowHost()",
        "{",
        "    GeneratedScene::SetWindowHost([](const GeneratedScene::WindowChange change, std::string_view windowName)",
        "    {",
        "        _pendingWindows.push_back(PendingWindow { ._Change = change, ._WindowName = std::string(windowName) });",
        "    }, [](std::string_view windowName) -> RetroFuturaGUI::Window*",
        "    {",
        "        GeneratedWindow* window { findOpenWindow(windowName) };",
        "",
        "        if(!window)",
        "            return nullptr;",
        "",
        "        return window->GetWindow();",
        "    });",
        "}",
        "",
        "std::unique_ptr<" + namespace + "::GeneratedWindow> " + namespace + "::GeneratedWindow::createWindow(std::string_view windowName)",
        "{",
        ...[...windowNames].sort().flatMap(window =>
        [
            "    if(" + JSON.stringify(window) + " == windowName)",
            "        return Create<" + window + ">();",
            ""
        ]),
        "    std::println(\"ERROR::GENERATEDWINDOW::NO_WINDOW_NAMED::{}\", windowName);",
        "    return nullptr;",
        "}",
        "",
        namespace + "::GeneratedWindow* " + namespace + "::GeneratedWindow::findOpenWindow(std::string_view windowName)",
        "{",
        "    const auto found { std::ranges::find_if(_openWindows, [windowName](const GeneratedWindow* window) { return window && window->GetWindow() && windowName == window->GetWindow()->GetName(); }) };",
        "    return found == _openWindows.end() ? nullptr : *found;",
        "}",
        "",
        "void " + namespace + "::GeneratedWindow::applyWindowRequests(std::vector<std::unique_ptr<GeneratedWindow>>& windows)",
        "{",
        "    for(PendingWindow& pending : std::exchange(_pendingWindows, {}))",
        "    {",
        "        const auto isNamed = [&pending](const std::unique_ptr<GeneratedWindow>& window) { return window && window->GetWindow() && pending._WindowName == window->GetWindow()->GetName(); };",
        "",
        "        //The start window stays: closing it ends the app, which is its own close button's to do",
        "        if(GeneratedScene::WindowChange::Close == pending._Change)",
        "        {",
        "            if(windows.size() > 1)",
        "                windows.erase(std::remove_if(std::next(windows.begin()), windows.end(), isNamed), windows.end());",
        "",
        "            continue;",
        "        }",
        "",
        "        if(std::ranges::any_of(windows, isNamed))",
        "            continue;",
        "",
        "        std::unique_ptr<GeneratedWindow> window { createWindow(pending._WindowName) };",
        "",
        "        if(window)",
        "            windows.push_back(std::move(window));",
        "    }",
        "}",
        "",
        "std::vector<std::unique_ptr<" + namespace + "::GeneratedScene>>::iterator " + namespace + "::GeneratedWindow::findScene(std::string_view sceneName)",
        "{",
        "    return std::find_if(_scenes.begin(), _scenes.end(), [sceneName](const std::unique_ptr<GeneratedScene>& scene) { return scene && scene->GetScene() && sceneName == scene->GetScene()->GetName(); });",
        "}",
        "",
        "bool " + namespace + "::GeneratedWindow::areAssetsLoaded(std::string_view sceneName)",
        "{",
        "    //NaN for a scene with no files queued, which waits for nothing.",
        "    const f32 progress { RetroFuturaGUI::SceneLoader::SceneLoadingProgress(RetroFuturaGUI::SceneLoader::GetSceneID(sceneName)) };",
        "    return !(1.0f > progress);",
        "}",
        ""
    ];

    return new Map([[path.join(folderPath, "GeneratedWindow.hpp"), header.join("\n")], [path.join(folderPath, "GeneratedWindow.cpp"), source.join("\n")]]);
}

//Start.hpp and Start.cpp: the function main.cpp calls, which opens the start window and runs the frames until it closes.
//platformStartWindows: The platforms with a start window of their own, such as a one-screen window on Android.
//hasLibraryStyles: RetroFuturaGUI has flavors or Aesthetics of its own, which its RegisterStyles writes before the project's
//bitmapFonts: Per bitmap platform. The glyph tables of the baked fonts its text can name, by their paths at run time
export function startFiles(folder: string, namespace: string, startWindow: string, platformStartWindows: ReadonlyMap<string, string>, projectFile: string, hasLibraryStyles: boolean, bitmapFonts: ReadonlyMap<string, readonly string[]> = new Map()): Map<string, string>
{
    const startWindows = [...new Set([startWindow, ...platformStartWindows.values()])];
    const createStart = (window: string) => "        windows.push_back(GeneratedWindow::Create<" + window + ">());";
    //The start window per platform: each one with its own first, the project's for the rest
    const createLines = 0 === platformStartWindows.size ? [createStart(startWindow)] :
    [
        ...[...platformStartWindows].flatMap(([platform, window], index) => [(0 === index ? "#if" : "#elif") + " defined(" + platformDefine(platform) + ")", createStart(window)]),
        "#else",
        createStart(startWindow),
        "#endif"
    ];

    //A bitmap platform has no font files, so its fonts are added before anything looks for one
    const fontLines = [...bitmapFonts].filter(([, tables]) => 0 < tables.length).flatMap(([platform, tables]) =>
    [
        "#if defined(" + platformDefine(platform) + ")",
        ...tables.map(table => "    RetroFuturaGUI::FontManager::AddFontFile(" + JSON.stringify(table) + ");"),
        "#endif"
    ]);

    const folderPath = path.join(folder, ...generatedStartFolder.split("/"));
    const header =
    [
        generatedMark + " from " + projectFile + ". Generate rewrites it.",
        "#pragma once",
        "#include \"IncludeHelper.hpp\"",
        "",
        "namespace " + namespace,
        "{",
        "    /// @brief Opens the start window and runs the app until it closes. main calls it, and returns what it returns.",
        "    i32 Start();",
        "}",
        ""
    ];

    const source =
    [
        generatedMark + " from " + projectFile + ". Generate rewrites it.",
        "#include \"Start.hpp\"",
        "#include \"Styles.hpp\"",
        ...(hasLibraryStyles ? ["#include \"" + libraryStylesHeader + "\""] : []),
        ...startWindows.map(window => "#include \"" + window + ".hpp\""),
        "#include \"FontManager.hpp\"",
        "#include \"PlatformBridge.hpp\"",
        "#include \"RetroFuturaGuiInit.hpp\"",
        "#include <memory>",
        "#include <string>",
        "#include <vector>",
        "",
        "i32 " + namespace + "::Start()",
        "{",
        "    PlatformBridge::RefreshPlatformBridge();",
        "",
        "    //The app's resources are found next to the program, wherever it was started from.",
        "    std::string programFolder { PlatformBridge::Paths::GetExecutablePath() };",
        "    programFolder = programFolder.substr(0, programFolder.find_last_of(R\"(\\/)\"));",
        "    PlatformBridge::Paths::SetWorkingDir(programFolder.c_str());",
        "",
        "    RetroFuturaGUI::PlatformInit();",
        "    RetroFuturaGUI::FontManager::Init();",
        ...fontLines,
        ...(hasLibraryStyles ? ["    RetroFuturaGUI::RegisterStyles(); //the library's own flavors and Aesthetics, before the project's"] : []),
        "    RegisterStyles(); //every flavor, before any widget looks for one",
        "",
        "    {",
        "        std::vector<std::unique_ptr<GeneratedWindow>> windows {};",
        ...createLines,
        "        GeneratedWindow::RunFrames(windows);",
        "",
        "        //The other windows go first, the start window last.",
        "        while(!windows.empty())",
        "            windows.pop_back();",
        "    }",
        "",
        "    PlatformBridge::Input::Stop();",
        "    RetroFuturaGUI::PlatformTerminate();",
        "    return 0;",
        "}",
        "",
        "#if defined(TARGET_PLATFORM_ANDROID)",
        "#include \"AndroidHost.hpp\"",
        "",
        "//Android starts the app in RetroFuturaGUI's android_main, which calls this once it has the app's files ready. A binding's",
        "//app hands over to its host's code the APK holds, which runs the app through the C interface as on the desktop",
        "extern \"C\" void RetroFuturaGUI_AppMain()",
        "{",
        "#if defined(ROUX_BINDING_PYTHON)",
        "    RetroFuturaGUI::AndroidHost::RunPython(\"Python/main.py\");",
        "#elif defined(ROUX_BINDING_RUST) || defined(ROUX_BINDING_CSHARP) || defined(ROUX_BINDING_GOOSE)",
        "    RetroFuturaGUI::AndroidHost::RunLibrary(\"" + namespace + "Host\", \"RetroFuturaGUI_HostMain\");",
        "#else",
        "    " + namespace + "::Start();",
        "#endif",
        "}",
        "#endif",
        ""
    ];

    return new Map([[path.join(folderPath, "Start.hpp"), header.join("\n")], [path.join(folderPath, "Start.cpp"), source.join("\n")]]);
}

class WindowGenerator extends MarkupGenerator
{
    private readonly _window: WindowInput;
    private readonly _project: WindowProject;
    private readonly _scenes: { name: string; element: Element; isStart: boolean }[] = [];
    private _name = "";

    constructor(window: WindowInput, project: WindowProject)
    {
        super(window.file, window.text, window.document.root, project.folder, project.schema, project.assetFolders);
        this._window = window;
        this._project = project;
        this._flavorNames = project.flavorNames;
        this._aestheticNames = project.aestheticNames;

        if (project.conditionPlatforms)
            this._platforms = project.conditionPlatforms;
    }

    generate(): WindowResult
    {
        const outputs = new Map<string, string>();
        const result = (name: string | undefined): WindowResult => ({ name: name, scenes: this._scenes, files: this._files, outputs: outputs, problems: this._problems });
        const root = this._window.document.root;

        for (const diagnostic of this._window.document.diagnostics)
            this.error(diagnostic, diagnostic.message);

        if (!root || 0 < this._problems.length)
            return result(undefined);

        const name = this.readClassName(root, "Window");
        const windowClass = this._schema.classes["Window"];

        if (!name || !windowClass)
            return result(undefined);

        this._name = name;
        const build = this.buildStatements(root);
        this.checkSceneLoads();

        if (this.hasErrors())
            return result(name);

        const generatedFolder = path.join(this._project.folder, ...generatedWindowsFolder.split("/"));
        const sourceFile = path.join(generatedFolder, name + "_setup.cpp");
        outputs.set(path.join(generatedFolder, name + "_p.hpp"), this.headerText());
        outputs.set(sourceFile, this.sourceText(sourceFile, build));

        const user = this.userFiles({ name: name, namespace: this._project.namespace, constructor: name + "() = default;", slots: [], header: this._project.userHeader, source: this._project.userSource, folder: path.dirname(this._window.file) });
        user.forEach((text, file) => outputs.set(file, text));
        return result(name);
    }

    //build(): the native window, its values and parts, then the scenes it starts with.
    private buildStatements(root: Element): Statement[]
    {
        const windowClass = this._schema.classes["Window"];

        if (!windowClass)
            return [];

        const size = (attributeName: string) =>
        {
            const attribute = root.attributes.find(candidate => attributeName === candidate.name);

            if (!attribute)
            {
                this.error(root, "<Window> needs " + attributeName + ", its size at the first start.");
                return "0";
            }

            if ("Integer" !== attribute.value?.kind || 0 >= attribute.value.value)
            {
                this.error(attribute.value ?? attribute, attributeName + " takes a whole number of pixels.");
                return "0";
            }

            return String(attribute.value.value);
        };

        //Width and Height only hold for a first start: RetroFuturaGUI.ini gives the window's size after that.
        const statements: Statement[] = [{ text: "_window = std::make_unique<RetroFuturaGUI::Window>(" + JSON.stringify(this._name) + ", " + size("Width") + ", " + size("Height") + ");", line: this.lineOf(root) }];
        const attributes = root.attributes.filter(attribute => !["Name", "Width", "Height"].includes(attribute.name));
        const aesthetic = attributes.find(attribute => "Aesthetic" === attribute.name);

        if (aesthetic)
            statements.push(...this.aestheticStatements(aesthetic, "_window->"));

        statements.push(...this.attributeStatements(windowClass, "Window", attributes.filter(attribute => attribute !== aesthetic), "_window->"));

        for (const child of root.elements)
        {
            if ("Scene" === child.name)
            {
                this.readSceneEntry(child);
                continue;
            }

            if (windowClass.parts[child.name])
            {
                statements.push(...this.guarded(child, this.partStatements(windowClass, child, "_window->")));
                continue;
            }

            this.error(child, child.name + " is neither a part of Window nor a <Scene>.");
        }

        const shown = this._scenes.filter(scene => scene.isStart);

        if (0 < shown.length)
            statements.push({ text: "" });

        //In the order they're listed, which is also the order docked scenes take their strips in.
        for (const scene of shown)
            statements.push(...this.excluded(scene, [{ text: "showScene(" + JSON.stringify(scene.name) + ");", line: this.lineOf(scene.element) }]));

        return statements;
    }

    //<Scene Name="MainMenuScene" Start/>: a scene the window can show, shown from the start when marked Start.
    private readSceneEntry(element: Element): void
    {
        let name: string | undefined;
        let isStart = false;

        for (const attribute of element.attributes)
        {
            if ("Name" === attribute.name && "String" === attribute.value?.kind)
                name = attribute.value.value;
            else if ("Start" === attribute.name && (!attribute.value || "Bool" === attribute.value.kind))
                isStart = !attribute.value || ("Bool" === attribute.value.kind && attribute.value.value);
            else if ("ExcludeOn" === attribute.name)
                this.error(attribute, "ExcludeOn is replaced by conditions: put the <Scene> in <if TargetPlatform not \"Android\"> … <endif>.");
            else
                this.error(attribute, "A window's <Scene> takes Name=\"…\" and Start.");
        }

        if (!name)
        {
            this.error(element, "<Scene> names the scene: <Scene Name=\"MainScene\"/>.");
            return;
        }

        if (!this._project.scenes.has(name))
        {
            this.error(element, "No scene is named " + name + ".");
            return;
        }

        //Once per platform, so a scene may be shown from the start on one of them only
        if (this._scenes.some(scene => scene.name === name && this.holdTogether([scene.element.guard], [element.guard])))
        {
            this.error(element, "The window lists " + name + " twice" + (element.guard ? ", on a platform where both branches hold." : "."));
            return;
        }

        this._scenes.push({ name: name, element: element, isStart: isStart });
    }

    //The lines inside the #if of the platforms where the scene is listed, or as they are for one in no condition
    private excluded(scene: { element: Element }, lines: Statement[]): Statement[]
    {
        return this.guarded(scene.element, lines);
    }

    //A scene the window shows may only load scenes the window lists, since the window builds them.
    private checkSceneLoads(): void
    {
        const listed = new Set(this._scenes.map(scene => scene.name));

        for (const scene of this._scenes)
        {
            for (const loaded of this._project.scenes.get(scene.name) ?? [])
            {
                if (!listed.has(loaded))
                    this.error(scene.element, scene.name + " loads " + loaded + ", which " + this._name + " doesn't list.");
            }
        }
    }

    //A window's own signals wait for its slots, which come later.
    protected connection(value: Value): { lambda: string; isAsync: boolean } | undefined
    {
        this.error(value, "A window's signals aren't generated yet.");
        return undefined;
    }

    private headerText(): string
    {
        return [
            generatedMark + " from " + this.markupPath() + ". Generate rewrites it, so change the .bechaml instead.",
            "#pragma once",
            "#include \"GeneratedWindow.hpp\"",
            "",
            "namespace " + this._project.namespace,
            "{",
            "    class " + this._name + "_p : public GeneratedWindow",
            "    {",
            "    protected:",
            "        " + this._name + "_p() = default;",
            "",
            "    private:",
            "        void build() override;",
            "        std::unique_ptr<GeneratedScene> createScene(std::string_view sceneName) override;",
            "        void queueAssets(std::string_view sceneName) override;",
            "        bool hasScene(std::string_view sceneName) const override;",
            "    };",
            "}",
            ""
        ].join("\n");
    }

    private sourceText(file: string, build: Statement[]): string
    {
        const writer = new CppWriter(file, this._window.file);
        const name = this._project.namespace + "::" + this._name + "_p";
        const includes =
        [
            "\"" + this._name + "_p.hpp\"",
            ...[...this._headers].filter(header => !header.startsWith("<")).sort().map(header => "\"" + header + "\""),
            ...[...this._headers].filter(header => header.startsWith("<"))
        ];

        writer.write(generatedMark + " from " + this.markupPath() + ". Generate rewrites it, so change the .bechaml instead.");

        for (const include of [...new Set(includes)])
            writer.write("#include " + include);

        //A scene isn't compiled for a platform where no window shows it, so its header isn't included there either.
        //Neighbours on the same platforms share one #if
        const included: { scene: { element: Element }; condition: string | undefined; lines: Statement[] }[] = [];

        for (const scene of this._scenes)
        {
            const condition = this.guardsCondition([scene.element.guard]);
            const last = included.at(-1);
            const line = { text: "#include \"" + scene.name + ".hpp\"" };

            if (last && condition === last.condition)
                last.lines.push(line);
            else
                included.push({ scene: scene, condition: condition, lines: [line] });
        }

        for (const group of included)
            writer.writeAll(this.excluded(group.scene, group.lines), "");

        writer.write("");
        writer.write("void " + name + "::build()");
        writer.write("{");
        writer.writeAll(build, "    ");
        writer.write("}");
        writer.write("");
        //A window that lists no scene doesn't name the parameter, which it wouldn't use.
        const parameter = 0 < this._scenes.length ? "std::string_view sceneName" : "std::string_view";
        writer.write("std::unique_ptr<" + this._project.namespace + "::GeneratedScene> " + name + "::createScene(" + parameter + ")");
        writer.write("{");

        //A scene left out of a platform isn't named there, so the name is marked used for a window that leaves out every one
        if (this._scenes.some(scene => scene.element.guard))
            writer.write("    static_cast<void>(sceneName);");

        for (const scene of this._scenes)
        {
            writer.writeAll(this.excluded(scene,
            [
                { text: "if(" + JSON.stringify(scene.name) + " == sceneName)", line: this.lineOf(scene.element) },
                { text: "    return GeneratedScene::Create<" + scene.name + ">(_window.get(), sceneRequest());", line: this.lineOf(scene.element) }
            ]), "    ");
            writer.write("");
        }

        writer.write("    return nullptr;");
        writer.write("}");
        writer.write("");
        writer.write("void " + name + "::queueAssets(" + parameter + ")");
        writer.write("{");

        //One chain, unless a scene is left out of a platform. Then each scene on its own, so its #if can go around it
        const hasExclusions = this._scenes.some(scene => scene.element.guard);

        if (hasExclusions)
            writer.write("    static_cast<void>(sceneName);");

        for (const [index, scene] of this._scenes.entries())
        {
            writer.writeAll(this.excluded(scene,
            [
                { text: (0 === index || hasExclusions ? "" : "else ") + "if(" + JSON.stringify(scene.name) + " == sceneName)", line: this.lineOf(scene.element) },
                { text: "    " + scene.name + "::QueueAssets();", line: this.lineOf(scene.element) }
            ]), "    ");
        }

        writer.write("}");
        writer.write("");
        writer.write("bool " + name + "::hasScene(" + parameter + ") const");
        writer.write("{");

        if (0 === this._scenes.length)
            writer.write("    return false;");
        else if (this._scenes.every(scene => !scene.element.guard))
            writer.write("    return " + this._scenes.map(scene => JSON.stringify(scene.name) + " == sceneName").join(" || ") + ";");
        else
        {
            //Each scene on its own, so one left out of a platform goes inside its #if
            writer.write("    static_cast<void>(sceneName);");

            for (const scene of this._scenes)
                writer.writeAll(this.excluded(scene, [{ text: "if(" + JSON.stringify(scene.name) + " == sceneName)" }, { text: "    return true;" }]), "    ");

            writer.write("    return false;");
        }

        writer.write("}");
        return writer.text();
    }
}