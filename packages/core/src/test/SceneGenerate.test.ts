import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { generateNeed, generateProject } from "../generate/Generator.js";
import { newProjectText } from "../project/ProjectFile.js";
import { schemaVersion, type Schema, type SchemaClass } from "../schema/Schema.js";
import { headersHash } from "../schema/SchemaFile.js";
import { standInConverter } from "./StandInConverter.js";
import { testPng } from "./TestPng.js";

const signal = { connect: "Connect_OnClick", slot: "typename Signal<>::Slot" };

function schemaClass(cpp: string, header: string, role: SchemaClass["role"], rest: Partial<SchemaClass> = {}): SchemaClass
{
    return { cpp: "RetroFuturaGUI::" + cpp, header: header, role: role, bases: [], parts: {}, setters: {}, signals: {}, slots: {}, fields: {}, constructorArgs: [], ...rest };
}

//The library as far as the scenes below use it, in Schema.json's form
async function testSchema(libraryFolder: string): Promise<Schema>
{
    const colors = { call: "SetColors", params: [{ name: "colors", type: "std::span<const Vector4>" }, { name: "state", type: "ColorState", isState: true }] };
    const glyphJitter = { call: "SetGlyphJitter", params: [{ name: "jitter", type: "GlyphJitter" }, { name: "state", type: "ColorState", isState: true }] };

    return {
        schemaVersion: schemaVersion,
        headersHash: await headersHash(path.join(libraryFolder, "source")),
        enums:
        {
            ColorState: { cpp: "RetroFuturaGUI::ColorState", header: "OpenGlHelpers/IncludeHelper.hpp", values: ["Enabled", "Hover", "Clicked", "Selected"] },
            Axis: { cpp: "RetroFuturaGUI::Axis", header: "OpenGlHelpers/IncludeHelper.hpp", values: ["X", "Y"], isMask: true },
            JitterModes: { cpp: "RetroFuturaGUI::JitterModes", header: "OpenGlHelpers/IncludeHelper.hpp", values: ["None", "Move", "Scale", "Rotate"], isMask: true },
            TransitionProperty: { cpp: "RetroFuturaGUI::TransitionProperty", header: "Animation/Transition.hpp", values: ["Colors", "CornerRadii", "Size"], isMask: true },
            Easing: { cpp: "RetroFuturaGUI::Easing", header: "Animation/Transition.hpp", values: ["Linear", "EaseOut", "EaseInOut"] },
            LookAtKind: { cpp: "RetroFuturaGUI::LookAtKind", header: "Animation/Motion.hpp", values: ["Widget", "Camera"] },
            LookAtInversionMask: { cpp: "RetroFuturaGUI::LookAtInversionMask", header: "Animation/Motion.hpp", values: ["None", "X", "Y", "Z"], isMask: true },
            BorderEdge: { cpp: "RetroFuturaGUI::BorderEdge", header: "Rectangles/Frame.hpp", values: ["Top", "Bottom"] },
            WidgetTypeID: { cpp: "RetroFuturaGUI::WidgetTypeID", header: "OpenGlHelpers/IncludeHelper.hpp", values: ["None", "Lasagna", "Button", "Slider"] },
            StyleScope: { cpp: "RetroFuturaGUI::StyleScope", header: "Styling/StylingManager.hpp", values: ["None", "Popup", "File"] },
            FontSizeUnit: { cpp: "RetroFuturaGUI::FontSizeUnit", header: "Text/FontManager.hpp", values: ["Pixels", "Points"] },
            SizingMode: { cpp: "RetroFuturaGUI::SizingMode", header: "OpenGlHelpers/IncludeHelper.hpp", values: ["FIXED", "FILL"] },
            "MenuBar::FlexSizing": { cpp: "RetroFuturaGUI::MenuBar::FlexSizing", header: "Widgets/Containers/MenuBar.hpp", values: ["Star", "Fixed", "Square"] }
        },
        classes:
        {
            Window: schemaClass("Window", "Widgets/Window/Window.hpp", "window",
            {
                parts: { Background: { getter: "GetBackground", type: "Background" } },
                setters: { Title: [{ call: "SetWindowTitle", params: [{ name: "title", type: "std::string_view" }] }] },
                slots: { Maximize: { call: "ToggleMaximize", params: [] } }
            }),
            Scene: schemaClass("Scene", "Scenes/Scene.hpp", "scene", { parts: { Background: { getter: "GetBackground", type: "Background" }, FishtankVR: { getter: "GetFishtankVR", type: "FishtankVR" } }, signals: { OnUpdate: { connect: "Connect_OnUpdate", slot: "typename Signal<>::Slot" } } }),
            Lasagna: schemaClass("Lasagna", "Widgets/Containers/Lasagna.hpp", "widget", { constructorArgs: [{ name: "axisDefinition", type: "AxisDefinition" }], container: { add: "AddWidget", placement: "CellPlacement" }, setters: { RowDefinition: [{ call: "SetRowDefinition", params: [{ name: "rowDefinition", type: "std::vector<f32>" }] }], ColumnDefinition: [{ call: "SetColumnDefinition", params: [{ name: "columnDefinition", type: "std::vector<f32>" }] }] } }),
            MenuBar: schemaClass("MenuBar", "Widgets/Containers/MenuBar.hpp", "widget", { container: { add: "AddWidget", placement: "uSize", children: { call: "SetFlexDefinition", type: "MenuBar::FlexDefinition" } } }),
            Tab: schemaClass("Tab", "Widgets/Containers/Tab.hpp", "widget", { container: { add: "AddPage", placement: "string_view" } }),
            ScrollView: schemaClass("ScrollView", "Widgets/Containers/ScrollView.hpp", "widget", { container: { add: "AddWidget", placement: "" } }),
            Button: schemaClass("Button", "Widgets/Button.hpp", "widget",
            {
                parts: { Text: { getter: "GetText", type: "WidgetText" }, Background: { getter: "GetBackground", type: "Background" } },
                setters:
                {
                    Enabled: [{ call: "SetEnabled", params: [{ name: "enable", type: "bool" }, { name: "emitSignal", type: "bool" }] }],
                    Transition: [{ call: "SetTransition", params: [{ name: "properties", type: "TransitionProperty" }, { name: "transition", type: "Transition" }] }],
                    RotateZ: [{ call: "RotateZ", params: [{ name: "run", type: "MotionRun" }] }, { call: "RotateZ", params: [{ name: "run", type: "MotionRun" }, { name: "state", type: "ColorState", isState: true }] }],
                    MoveZ: [{ call: "MoveZ", params: [{ name: "run", type: "MotionRun" }] }],
                    Follow: [{ call: "Follow", params: [{ name: "follow", type: "WidgetFollow" }] }],
                    LookAt: [{ call: "LookAt", params: [{ name: "target", type: "LookAtTarget" }, { name: "inversion", type: "LookAtInversionMask", hasDefault: true }] }],
                    Rotation: [{ call: "SetRotation", params: [{ name: "rotation", type: "Vector3" }] }]
                },
                signals: { OnClick: signal, OnFilesDropped: { connect: "Connect_OnFilesDropped", slot: "typename Signal<std::vector<std::string>, Vector2>::Slot" } },
                slots: { Press: { call: "Press", params: [] }, StopMotions: { call: "StopMotions", params: [] } }
            }),
            Prefab: schemaClass("Prefab", "Widgets/Containers/Prefab.hpp", "widget"),
            FileExplorer: schemaClass("FileExplorer", "Widgets/Window/Dialog/FileExplorer/FileExplorer.hpp", "popup", { popupScopes: ["File"] }),
            RadioButtonGroup: schemaClass("RadioButtonGroup", "Widgets/Containers/RadioButtonGroup.hpp", "widget",
            {
                setters: { Rows: [{ call: "SetAxisDefinitions", params: [{ name: "rowDefinitions", type: "std::span<const f32>" }, { name: "columnDefinitions", type: "std::span<const f32>" }], group: ["Rows", "Columns"], defaults: { columnDefinitions: "1" } }] },
                container: { add: "AddRadioButton", placement: "IntVector2", widget: "RadioButton" }
            }),
            RadioButton: schemaClass("RadioButton", "Widgets/RadioButton.hpp", "widget",
            {
                parts: { Label: { getter: "GetLabel", type: "Label" } },
                setters: { Value: [{ call: "SetValue", params: [{ name: "value", type: "bool" }, { name: "emitSignal", type: "bool" }] }] },
                constructorArgs: [{ name: "parentGroup", type: "RadioButtonGroup *" }]
            }),
            Label: schemaClass("Label", "Widgets/Label.hpp", "widget", { parts: { Text: { getter: "GetText", type: "WidgetText" } } }),
            GraphHolder: schemaClass("GraphHolder", "Widgets/Containers/GraphHolder.hpp", "widget",
            {
                parts: { BoxFaces: { getter: "GetBoxFaces", type: "Background" } },
                container: { add: "AddWidget", placement: "CellPlacement" },
                items: { add: "AddWidget", base: "I3dGraph" }
            }),
            Line3dGraph: schemaClass("Line3dGraph", "Widgets/Line3dGraph.hpp", "widget", { bases: ["I3dGraph"], parts: { LineLabels: { getter: "GetLineLabels", type: "LineLabels" } } }),
            LineLabels: schemaClass("LineLabels", "Widgets/Parts/LineLabels.hpp", "part",
            {
                parts: { Text: { getter: "GetText", type: "WidgetText" } },
                setters: { LineColor: [{ call: "EnableLineColor", params: [{ name: "enable", type: "bool" }] }] }
            }),
            Model: schemaClass("Model", "Widgets/Model.hpp", "widget",
            {
                parts: { Wireframe: { getter: "GetWireframe", type: "Wireframe" } },
                setters: { ModelPath: [{ call: "LoadModel", params: [{ name: "path", type: "std::string_view" }] }] },
                namedPart: { getter: "GetMesh", type: "ModelMesh" }
            }),
            ModelMesh: schemaClass("ModelMesh", "Widgets/Parts/ModelMesh.hpp", "named",
            {
                parts: { Wireframe: { getter: "GetWireframe", type: "Glow" } },
                setters:
                {
                    Shown: [{ call: "Show", params: [{ name: "show", type: "bool" }] }],
                    Position: [{ call: "SetPosition", params: [{ name: "position", type: "Vector3" }] }],
                    MotionsStopped: [{ call: "SetMotionsStopped", params: [{ name: "stopped", type: "bool" }] }],
                    RotateZ: [{ call: "RotateZ", params: [{ name: "run", type: "MotionRun" }] }, { call: "RotateZ", params: [{ name: "run", type: "MotionRun" }, { name: "state", type: "ColorState", isState: true }] }]
                },
                signals: { OnClick: signal },
                slots: { StartMotions: { call: "StartMotions", params: [] }, StopMotions: { call: "StopMotions", params: [] } }
            }),
            Wireframe: schemaClass("Wireframe", "Widgets/Parts/Wireframe.hpp", "part", { setters: { Shown: [{ call: "Show", params: [{ name: "show", type: "bool" }] }] } }),
            ComboBox: schemaClass("ComboBox", "Widgets/ComboBox.hpp", "widget",
            {
                setters:
                {
                    Items: [{ call: "SetItems", params: [{ name: "items", type: "std::span<const std::string_view>" }, { name: "emitSignal", type: "bool" }] }],
                    Modes: [{ call: "SetModes", params: [{ name: "modes", type: "std::span<const SizingMode>" }] }],
                    Names: [{ call: "SetNames", params: [{ name: "names", type: "std::vector<std::string>" }] }],
                    Tracks: [{ call: "SetTracks", params: [{ name: "tracks", type: "std::span<f32>" }] }]
                }
            }),
            AudioPlayback: schemaClass("AudioPlayback", "MediaPlayback/AudioPlayback.hpp", "source",
            {
                element: "Audio",
                setters:
                {
                    File: [{ call: "OpenAudioFile", params: [{ name: "filePath", type: "std::string_view" }] }],
                    Looping: [{ call: "SetLooping", params: [{ name: "isLooping", type: "bool" }] }],
                    Bands: [{ call: "SetFrequencyBandCount", params: [{ name: "bandCount", type: "uSize" }] }]
                },
                signals: { OnPlayingChanged: { connect: "Connect_OnPlayingChanged", slot: "typename Signal<bool>::Slot" } },
                slots: { Play: { call: "StartPlaying", params: [] }, Close: { call: "CloseAudioFile", params: [] } },
                values: { FrequencyBands: { getter: "GetFrequencyBands", type: "std::span<const f32>" }, FrequencyHistory: { getter: "GetFrequencyHistory", type: "ValueGrid" }, IsPlaying: { getter: "IsPlaying", type: "bool" } }
            }),
            FormulaGrid: schemaClass("FormulaGrid", "Misc/FormulaGrid.hpp", "source",
            {
                element: "FormulaGrid",
                setters:
                {
                    Rows: [{ call: "SetRowCount", params: [{ name: "rowCount", type: "uSize" }] }],
                    Values: [{ call: "SetValues", params: [{ name: "formula", type: "std::function<f32 (const FormulaGridVariables &)>" }] }]
                },
                values: { Values: { getter: "GetValues", type: "ValueGrid" } }
            }),
            FormulaGridVariables: schemaClass("FormulaGridVariables", "Misc/FormulaGrid.hpp", "struct", { fields: { Column: { member: "_Column", type: "f32", default: "0.0" }, Row: { member: "_Row", type: "f32", default: "0.0" } } }),
            Surface3dGraph: schemaClass("Surface3dGraph", "Widgets/Surface3dGraph.hpp", "widget",
            {
                setters: { Data: [{ call: "SetData", params: [{ name: "grid", type: "ValueGrid" }] }] }
            }),
            Histogram: schemaClass("Histogram", "Widgets/Histogram.hpp", "widget",
            {
                setters: { Data: [{ call: "SetData", params: [{ name: "data", type: "std::span<const T>" }, { name: "emitSignal", type: "bool" }], template: ["T"] }] }
            }),
            Slider: schemaClass("Slider", "Widgets/Slider.hpp", "widget",
            {
                setters:
                {
                    MinValue: [{ call: "SetMinValue", params: [{ name: "value", type: "T" }], template: ["T"] }],
                    Value: [{ call: "SetValue", params: [{ name: "value", type: "T" }, { name: "emitSignal", type: "bool" }], template: ["T"] }]
                },
                slots: { StepUp: { call: "StepUp", params: [{ name: "emitSignal", type: "bool" }] } }
            }),
            WidgetText: schemaClass("WidgetText", "Widgets/Parts/WidgetText.hpp", "part",
            {
                parts: { Glow: { getter: "GetGlow", type: "Glow" } },
                setters:
                {
                    String: [{ call: "SetString", params: [{ name: "string", type: "std::string_view" }, { name: "emitSignal", type: "bool" }] }],
                    FontSize: [{ call: "SetFontSize", params: [{ name: "size", type: "f32" }, { name: "sizeUnit", type: "FontSizeUnit" }], group: ["FontSize", "FontUnit"], defaults: { sizeUnit: "Pixels" } }],
                    Colors: [colors],
                    Image: [{ call: "SetImage", params: [{ name: "path", type: "std::string_view" }] }],
                    ImageFit: [{ call: "SetImageFit", params: [{ name: "fit", type: "std::string_view" }] }],
                    GlyphJitter: [glyphJitter]
                }
            }),
            Background: schemaClass("Background", "Widgets/Parts/Background.hpp", "part", { parts: { Glow: { getter: "GetGlow", type: "Glow" } }, setters: { GlassNoise: [{ call: "SetGlassNoise", params: [{ name: "noise", type: "GlassNoise" }] }], Gaps: [{ call: "SetGaps", params: [{ name: "gaps", type: "std::span<const BorderGap>" }] }], PathFill: [{ call: "SetImagePathFill", params: [{ name: "name", type: "std::string_view" }, { name: "fill", type: "SvgPathFill" }] }], Colors: [colors], CornerRadii: [{ call: "SetCornerRadii", params: [{ name: "radii", type: "Vector4" }] }], Image: [{ call: "SetImage", params: [{ name: "imagePath", type: "std::string_view" }] }] } }),
            FishtankVR: schemaClass("FishtankVR", "FishtankVR/FishtankVR.hpp", "part", { setters: { EyeLimit: [{ call: "SetEyeLimit", params: [{ name: "limit", type: "f32" }] }] } }),
            Flavor: schemaClass("Flavor", "Styling/Flavor.hpp", "flavor",
            {
                parts: { Background: { getter: "GetBackground", type: "FlavorPart" }, Text: { getter: "GetText", type: "FlavorPart" } },
                setters:
                {
                    Size: [{ call: "SetSize", params: [{ name: "size", type: "Vector3" }] }],
                    Transition: [{ call: "SetTransition", params: [{ name: "properties", type: "TransitionProperty" }, { name: "transition", type: "Transition" }] }]
                }
            }),
            FlavorPart: schemaClass("FlavorPart", "Styling/Flavor.hpp", "part", { parts: { Glow: { getter: "GetGlow", type: "FlavorEffect" } }, setters: { Colors: [colors], CornerRadii: [{ call: "SetCornerRadii", params: [{ name: "radii", type: "Vector4" }] }], GlyphJitter: [glyphJitter] } }),
            GlyphJitter: schemaClass("GlyphJitter", "Fonts/GlyphJitter.hpp", "struct",
            {
                fields:
                {
                    Modes: { member: "_Modes", type: "JitterModes", default: "\"None\"" },
                    AxisMovement: { member: "_AxisMovement", type: "Axis", default: "{ \"X\", \"Y\" }" },
                    AxisScale: { member: "_AxisScale", type: "Axis", default: "{ \"X\", \"Y\" }" },
                    ScaleXYIndividually: { member: "_ScaleXYIndividually", type: "bool", default: "False" },
                    MoveRange: { member: "_MoveRange", type: "f32", default: "2.0" },
                    ScaleRange: { member: "_ScaleRange", type: "f32", default: "0.05" },
                    RotateRange: { member: "_RotateRange", type: "f32", default: "4.0" },
                    Interval: { member: "_Interval", type: "std::chrono::milliseconds", default: "166" },
                    Smooth: { member: "_IsSmooth", type: "bool", default: "False" },
                    Easing: { member: "_Easing", type: "Easing", default: "\"EaseInOut\"" }
                }
            }),
            FlavorEffect: schemaClass("FlavorEffect", "Styling/Flavor.hpp", "part", { parts: { Flash: { getter: "GetFlash", type: "Flash" } }, setters: { Width: [{ call: "SetWidth", params: [{ name: "value", type: "f32" }] }] } }),
            MotionRun: schemaClass("MotionRun", "Animation/Motion.hpp", "struct", { fields: { From: { member: "_From", type: "f32", default: "0.0" }, To: { member: "_To", type: "f32", default: "0.0" }, Speed: { member: "_Speed", type: "f32", default: "0.0" }, Repeat: { member: "_RepeatCount", type: "uSize", default: "0" }, Easing: { member: "_Easing", type: "Easing", default: "\"Linear\"" }, Alternate: { member: "_Alternate", type: "bool", default: "False" } } }),
            WidgetFollow: schemaClass("WidgetFollow", "Animation/Motion.hpp", "struct", { fields: { Widget: { member: "_Widget", type: "std::string", default: "{ }" }, Offset: { member: "_Offset", type: "Vector3", default: "0.0" } } }),
            LookAtTarget: schemaClass("LookAtTarget", "Animation/Motion.hpp", "struct", { fields: { Kind: { member: "_Kind", type: "LookAtKind", default: "\"Widget\"" }, Widget: { member: "_Widget", type: "std::string", default: "{ }" } } }),
            Transition: schemaClass("Transition", "Animation/Transition.hpp", "struct", { fields: { Duration: { member: "_Duration", type: "std::chrono::milliseconds" }, Easing: { member: "_Easing", type: "Easing", default: "\"EaseInOut\"" } } }),
            GlassNoise: schemaClass("GlassNoise", "Shaders/Noise.hpp", "struct", { fields: { CellSize: { member: "_CellSize", type: "f32", default: "128.0" }, Distortion: { member: "_Distortion", type: "f32", default: "12.0" } } }),
            BorderGap: schemaClass("BorderGap", "Rectangles/Frame.hpp", "struct", { fields: { Edge: { member: "_Edge", type: "BorderEdge", default: "\"Top\"" }, Length: { member: "_Length", type: "f32", default: "0.0" }, Repeat: { member: "_Repeat", type: "i32", default: "1" }, CutsBackground: { member: "_CutsBackground", type: "bool", default: "False" } } }),
            SvgPathFill: schemaClass("SvgPathFill", "OpenGlHelpers/SvgPathFill.hpp", "struct", { fields: { Colors: { member: "_Colors", type: "std::vector<Vector4>" } } }),
            Glow: schemaClass("Glow", "Shaders/Glow.hpp", "part", { parts: { Flash: { getter: "GetFlash", type: "Flash" } }, setters: { Colors: [colors] } }),
            Flash: schemaClass("Flash", "Shaders/Flash.hpp", "part",
            {
                setters:
                {
                    On: [{ call: "SetOn", params: [{ name: "state", type: "ColorState" }] }],
                    Opacities: [{ call: "SetOpacities", params: [{ name: "opacities", type: "std::span<const f32>" }] }],
                    Widths: [{ call: "SetWidths", params: [{ name: "widths", type: "std::span<const f32>" }] }],
                    Loop: [{ call: "SetLoop", params: [{ name: "firstStep", type: "uSize" }, { name: "lastStep", type: "uSize" }] }],
                    Repeat: [{ call: "SetRepeat", params: [{ name: "repeatCount", type: "uSize" }] }],
                    StartTime: [{ call: "SetStartTime", params: [{ name: "time", type: "std::chrono::milliseconds" }] }],
                    LoopTime: [{ call: "SetLoopTime", params: [{ name: "time", type: "std::chrono::milliseconds" }] }],
                    EndTime: [{ call: "SetEndTime", params: [{ name: "time", type: "std::chrono::milliseconds" }] }]
                }
            }),
            CellPlacement: schemaClass("CellPlacement", "Widgets/Containers/Lasagna.hpp", "placement", { fields: { Row: { member: "_Row", type: "u32", default: "0" }, Column: { member: "_Column", type: "u32", default: "0" }, SizingMode: { member: "_SizingMode", type: "SizingMode", default: "\"FILL\"" } } }),
            AxisDefinition: schemaClass("AxisDefinition", "Widgets/Containers/Lasagna.hpp", "struct", { fields: { Rows: { member: "_RowDefinition", type: "std::vector<f32>", default: "{ }" }, Columns: { member: "_ColumnDefinition", type: "std::vector<f32>", default: "{ }" } } }),
            "MenuBar::FlexDefinition": schemaClass("MenuBar::FlexDefinition", "Widgets/Containers/MenuBar.hpp", "struct", { fields: { FlexSizing: { member: "_FlexSizing", type: "FlexSizing", default: "\"Fixed\"" }, Width: { member: "_Width", type: "f32", default: "1.0" } } })
        }
    };
}

const menuScene = [
    "<Scene Name=\"MenuScene\" OnUpdate=Slots.Tick>",
    "    <Slot>void Tick()</Slot>",
    "    <Slot Async>void Save()</Slot>",
    "    <Lasagna Name=\"RootLasagna\" Rows=2 Columns={ 0.25, 0.75 }>",
    "        <Button Name=\"OkButton\" Row=1 Column=1 OnClick={ Slots.Save, Slots.LoadScene(Scenes.OtherScene), Slots.UnloadScene(Scenes.MenuScene) }>",
    "            <Text String=\"OK\" FontSize=20.0 Colors:Hover=#FF000080/>",
    "            <Background Colors={ 1.0, 0.5, 0.0 } CornerRadii={ 4.0, 4.0, 4.0, 4.0 }/>",
    "        </Button>",
    "        <MenuBar Name=\"Bar\" Row=0 Column=0>",
    "            <Button Name=\"Grow\" FlexSizing=\"Star\" Width=2.0 OnClick=Window.Maximize RotateY=-12.0 RotateZ=2.0/>",
    "            <Button Name=\"Fixed\" Enabled=False/>",
    "        </MenuBar>",
    "    </Lasagna>",
    "</Scene>",
    ""].join("\n");

const otherScene = "<Scene Name=\"OtherScene\">\n    <Lasagna Rows=1 Columns=1/>\n</Scene>\n";

async function sceneProject(): Promise<string>
{
    const folder = mkdtempSync(path.join(os.tmpdir(), "roux-scenes-"));
    writeFileSync(path.join(folder, "Project.bechaml"), newProjectText("App", "Windows"));
    mkdirSync(path.join(folder, "RetroFuturaGUI"));
    writeFileSync(path.join(folder, "RetroFuturaGUI", "Schema.json"), JSON.stringify(await testSchema(path.join(folder, "RetroFuturaGUI"))));
    mkdirSync(path.join(folder, "source", "code", "Scenes"), { recursive: true });
    writeFileSync(path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml"), menuScene);
    writeFileSync(path.join(folder, "source", "code", "Scenes", "OtherScene.bechaml"), otherScene);
    return folder;
}

const read = (folder: string, relative: string) => readFileSync(path.join(folder, ...relative.split("/")), "utf8");

test("generates a scene's base class, its setup with #line back to the markup, and the user's class with slot stubs", async () =>
{
    const folder = await sceneProject();

    try
    {
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const written = result.written.map(file => path.relative(folder, file).split(path.sep).join("/")).sort();
        assert.deepEqual(written,
        [
            "CMakeLists.txt",
            "source/code/Scenes/MenuScene.cpp",
            "source/code/Scenes/MenuScene.hpp",
            "source/code/Scenes/OtherScene.cpp",
            "source/code/Scenes/OtherScene.hpp",
            "source/generated/Project.cmake",
            "source/generated/impl/Scenes/GeneratedScene.cpp",
            "source/generated/impl/Scenes/GeneratedScene.hpp",
            "source/generated/impl/Scenes/MenuScene_p.hpp",
            "source/generated/impl/Scenes/MenuScene_setup.cpp",
            "source/generated/impl/Scenes/OtherScene_p.hpp",
            "source/generated/impl/Scenes/OtherScene_setup.cpp"
        ]);

        assert.ok(read(folder, "source/generated/Project.cmake").includes("\"${PROJECT_SOURCE_DIR}/source/generated/impl/Scenes/MenuScene_setup.cpp\""), "what Generate writes is listed in the same run");

        const header = read(folder, "source/generated/impl/Scenes/MenuScene_p.hpp");
        assert.ok(header.startsWith("//Generated by Roux from source/code/Scenes/MenuScene.bechaml."));
        assert.ok(header.includes("    class MenuScene_p : public GeneratedScene\n"));
        assert.ok(header.includes("        RetroFuturaGUI::WidgetReference<RetroFuturaGUI::Button> _okButton { nullptr };\n"));
        assert.ok(header.includes("        virtual void Tick() = 0;\n        virtual void Save() = 0;\n"));
        assert.ok(!header.includes("LoadOtherScene"), "loading a scene needs no slot of the scene's own");
        assert.ok(header.includes("        void setupGrow(RetroFuturaGUI::MenuBar& bar);\n"));

        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml").split(path.sep).join("/");
        const lines = setup.split("\n");
        const statement = (text: string) => lines.findIndex(line => line.includes(text));
        const directiveBefore = (text: string) => lines.slice(0, statement(text)).reverse().find(line => line.startsWith("#line"));

        assert.ok(setup.includes("_scene->SetLasagnaAxis(RetroFuturaGUI::AxisDefinition { ._RowDefinition = { 0.5f, 0.5f }, ._ColumnDefinition = { 0.25f, 0.75f } }, _parentWindow->GetProjection());"), "Rows=2 is two tracks, each half the size");
        assert.ok(setup.includes("_scene->Connect_OnUpdate([this]() { Tick(); }, false);"));
        assert.ok(setup.includes("_okButton = rootLasagna.AddWidget<RetroFuturaGUI::Button>(\"OkButton\", RetroFuturaGUI::CellPlacement { ._Row = 1, ._Column = 1, ._SizingMode = RetroFuturaGUI::SizingMode::FILL });"));
        assert.ok(setup.includes("okButton->Connect_OnClick([this]() { Save(); }, true);"), "an Async slot runs on its own thread");
        assert.ok(setup.includes("okButton->Connect_OnClick([this](auto&&...) { LoadScene(\"OtherScene\"); }, false);"));
        assert.ok(setup.includes("okButton->Connect_OnClick([this](auto&&...) { UnloadScene(\"MenuScene\"); }, false);"));
        assert.ok(setup.includes("okButton->GetText().SetString(\"OK\", false);"), "markup never fires a signal");
        assert.ok(setup.includes("okButton->GetText().SetFontSize(20.0f, RetroFuturaGUI::FontSizeUnit::Pixels);"), "a group's default fills what's left out");
        assert.ok(setup.includes("okButton->GetText().SetColors(std::array { RetroFuturaGUI::Vector4(1.0f, 0.0f, 0.0f, 0.501961f) }, RetroFuturaGUI::ColorState::Hover);"));
        assert.ok(setup.includes("okButton->GetBackground().SetColors(std::array { RetroFuturaGUI::Vector4(1.0f, 0.5f, 0.0f, 1.0f) }, RetroFuturaGUI::ColorState::Enabled);"), "a list with a decimal point is 0 to 1, three numbers are opaque");
        assert.ok(setup.includes("okButton->GetBackground().SetCornerRadii(RetroFuturaGUI::Vector4(4.0f, 4.0f, 4.0f, 4.0f));"));
        assert.ok(setup.includes("        RetroFuturaGUI::MenuBar::FlexDefinition { ._FlexSizing = RetroFuturaGUI::MenuBar::FlexSizing::Star, ._Width = 2.0f },\n"));
        assert.ok(setup.includes("        RetroFuturaGUI::MenuBar::FlexDefinition { ._FlexSizing = RetroFuturaGUI::MenuBar::FlexSizing::Fixed, ._Width = 1.0f }\n"), "a field left out takes its default");
        assert.ok(setup.includes("bar->SetFlexDefinition(barChildren);"));
        assert.ok(setup.includes("_grow = bar.AddWidget<RetroFuturaGUI::Button>(\"Grow\", 0);"), "a MenuBar's child goes by its index");
        assert.ok(setup.includes("grow->Connect_OnClick([this]() { callWindowSlot(&RetroFuturaGUI::Window::ToggleMaximize); }, false);"));
        assert.ok(setup.includes("grow->SetRotation(RetroFuturaGUI::Vector3(0.0f, -12.0f, 2.0f));"), "RotateY and RotateZ are one rotation, the axis left out 0");
        assert.ok(setup.includes("fixed->SetEnabled(false, false);"));
        assert.equal(directiveBefore("okButton->GetText().SetString"), "#line 6 \"" + markup + "\"");

        //A line that comes from no markup counts as the generated file's own line again.
        const back = lines.findIndex(line => line.startsWith("#line") && line.endsWith("MenuScene_setup.cpp\""));
        assert.equal(Number(lines[back]?.split(" ")[1]), back + 2);

        assert.equal(read(folder, "source/code/Scenes/MenuScene.hpp"), [
            "#pragma once",
            "#include \"MenuScene_p.hpp\"",
            "",
            "namespace App",
            "{",
            "    class MenuScene final : public MenuScene_p",
            "    {",
            "    public:",
            "        explicit MenuScene(RetroFuturaGUI::Window* parentWindow) : MenuScene_p(parentWindow) {}",
            "",
            "    privateSlots:",
            "        void Tick() override;",
            "        void Save() override;",
            "    };",
            "}",
            ""].join("\n"));

        assert.ok(!read(folder, "source/code/Scenes/MenuScene.cpp").includes("LoadOtherScene"), "the user's class gets no stub for loading a scene");
        assert.deepEqual((await generateProject(folder)).written, [], "nothing changed, so nothing is written");
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("gives the user's class only the slots it lacks, keeps its bodies, and regenerates after a markup change", async () =>
{
    const folder = await sceneProject();

    try
    {
        await generateProject(folder);
        const userSource = path.join(folder, "source", "code", "Scenes", "MenuScene.cpp");
        const userHeader = path.join(folder, "source", "code", "Scenes", "MenuScene.hpp");
        writeFileSync(userSource, readFileSync(userSource, "utf8").replace("void App::MenuScene::Tick()\n{\n}", "void App::MenuScene::Tick()\n{\n    ++_ticks;\n}"));
        assert.equal(await generateNeed(folder), "changed", "the user's class is read too");
        await generateProject(folder);
        assert.equal(await generateNeed(folder), "unchanged");

        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        writeFileSync(markup, menuScene.replace("    <Slot Async>void Save()</Slot>", "    <Slot Async>void Save()</Slot>\n    <Slot>int Count(int start)</Slot>"));
        assert.equal(await generateNeed(folder), "changed");
        assert.deepEqual((await generateProject(folder)).problems, []);

        const header = readFileSync(userHeader, "utf8");
        assert.ok(header.includes("    privateSlots:\n        int Count(int start) override;\n        void Tick() override;\n"));
        assert.equal(header.match(/Tick\(\)/g)?.length, 1, "a slot that's declared stays as it is");

        const source = readFileSync(userSource, "utf8");
        assert.ok(source.includes("void App::MenuScene::Tick()\n{\n    ++_ticks;\n}"), "a body stays");
        assert.ok(source.endsWith("\nint App::MenuScene::Count(int start)\n{\n    return {};\n}\n"));
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("connects a signal to a function of a named widget with @, and reports an unknown prefab and a stray @ element", async () =>
{
    const folder = await sceneProject();

    try
    {
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        writeFileSync(markup, menuScene.replace("<Button Name=\"Fixed\" Enabled=False/>", "<Button Name=\"Fixed\" Enabled=False OnClick=@OkButton.Press/>"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);
        assert.match(read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp"), /Connect_OnClick\(\[this\]\(\) \{ if\(!_okButton\) return; _okButton->Press\(\); \}, false\);/);

        writeFileSync(markup, menuScene
            .replace("OnClick={ Slots.Save, Slots.LoadScene(Scenes.OtherScene), Slots.UnloadScene(Scenes.MenuScene) }", "OnClick={ @Nobody.Press, @Grow.Fly }")
            .replace("<Button Name=\"Fixed\" Enabled=False/>", "<Prefab:Stepper Name=\"Volume\"/>\n            <@Grow Width=1.0/>"));
        const messages = (await generateProject(folder)).problems.map(problem => path.basename(problem.file) + ":" + problem.line + ":" + problem.column + " " + problem.message);
        assert.deepEqual(messages,
        [
            "MenuScene.bechaml:11:13 No prefab is named Stepper; there are none.",
            "MenuScene.bechaml:12:13 <@Grow> sets a mesh of a <Model>'s file, or inside <Prefab:…> a widget of the prefab; a MenuBar has neither.",
            "MenuScene.bechaml:5:58 The scene has no widget named Nobody.",
            "MenuScene.bechaml:5:73 A Button has no function Fly: Press, StopMotions."
        ]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

const stepperPrefab = [
    "<Prefab Name=\"Stepper\">",
    "    <Lasagna Rows=1 Columns=2>",
    "        <Button Name=\"Up\" Row=0 Column=0 OnClick=@Level.StepUp>",
    "            <Text String=\"+\"/>",
    "        </Button>",
    "        <Slider Name=\"Level\" Row=0 Column=1 Type=\"F32\" MinValue=0.0 Value=0.5/>",
    "    </Lasagna>",
    "</Prefab>",
    ""].join("\n");

const stepperInstance = [
    "        <Prefab:Stepper Name=\"Volume\" Row=0 Column=1>",
    "            <@Level Type=\"I32\" MinValue=0 Value=5/>",
    "            <@Up OnClick=Slots.Tick/>",
    "            <Button>",
    "                <Text String=\"Up\"/>",
    "            </Button>",
    "        </Prefab:Stepper>",
    ""].join("\n");

test("generates a prefab once and places it in a scene, its entries in cascade order and its Slider's type changed", async () =>
{
    const folder = await sceneProject();

    try
    {
        mkdirSync(path.join(folder, "source", "code", "Prefabs"), { recursive: true });
        writeFileSync(path.join(folder, "source", "code", "Prefabs", "Stepper.bechaml"), stepperPrefab);
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        writeFileSync(markup, menuScene.replace("        </MenuBar>\n", "        </MenuBar>\n" + stepperInstance));

        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        //Prefab: its own values with its own type, and its wiring connected once every widget is there
        const prefab = read(folder, "source/generated/Prefabs/Stepper_prefab.cpp");
        assert.match(read(folder, "source/generated/Prefabs/Stepper_prefab.hpp"), /struct Stepper\n[\s\S]*WidgetReference<RetroFuturaGUI::Slider> _Level \{ nullptr \};[\s\S]*static Stepper Build\(Container& container/);
        assert.match(prefab, /built\._Root = prefab->SetRootContainer<RetroFuturaGUI::Lasagna>\("Root", /);
        assert.match(prefab, /level->SetMinValue<f32>\(0\.0f\);/);
        assert.match(prefab, /level->SetValue<f32>\(0\.5f, false\);/);
        assert.match(prefab, /setupLevel\(built, \*root\);\n\n    connectUp\(built\);/);
        assert.match(prefab, /up->Connect_OnClick\(\[levelTarget = built\._Level\]\(\) \{ if\(!levelTarget\) return; levelTarget->StepUp\(true\); \}, false\);/);
        assert.match(read(folder, "source/generated/Project.cmake"), /source\/generated\/Prefabs\/Stepper_prefab\.cpp/);

        //Scene: the struct as its member, Build, then each reached widget's own setup
        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.match(read(folder, "source/generated/impl/Scenes/MenuScene_p.hpp"), /App::Prefabs::Stepper _volume \{\};[\s\S]*void setupVolumeUp\(\);\n        void setupVolumeLevel\(\);/);
        assert.match(setup, /_volume = App::Prefabs::Stepper::Build\(rootLasagna, "Volume", RetroFuturaGUI::CellPlacement \{ \._Row = 0, \._Column = 1/);
        assert.match(setup, /volumeLevel->SetMinValue<i32>\(0\);[\s\S]*volumeLevel->SetValue<i32>\(5, false\);/);
        assert.match(setup, /void App::MenuScene_p::setupVolumeUp\(\)[\s\S]*volumeUp->GetText\(\)\.SetString\("Up", false\);[\s\S]*volumeUp->Connect_OnClick\(\[this\]\(\) \{ Tick\(\); \}, false\);/);

        writeFileSync(markup, menuScene
            .replace("        </MenuBar>\n", "        </MenuBar>\n" + stepperInstance.replace("<@Level Type=\"I32\" MinValue=0 Value=5/>", "<@Nope/>"))
            .replace("<Button Name=\"Fixed\" Enabled=False/>", "<Button Name=\"Fixed\" Enabled=False/>\n            <Slider Name=\"Loose\" MinValue=1/>"));
        const messages = (await generateProject(folder)).problems.map(problem => path.basename(problem.file) + ":" + problem.line + ":" + problem.column + " " + problem.message);
        assert.ok(messages.includes("MenuScene.bechaml:15:13 Stepper has no widget named Nope: Root, Up, Level."), messages.join("\n"));
        assert.ok(messages.some(message => message.endsWith("Slider's MinValue needs the value type first: Type=\"F32\" or another of I8, I16, I32, I64, U8, U16, U32, U64, F32, F64.")), messages.join("\n"));
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

//Placed before Stepper's file is read, so Stepper is generated first because Mixer places it. Up's signals reach Mute, built after it, and a slot of Mixer's code
const mixerPrefab = [
    "<Prefab Name=\"Mixer\">",
    "    <Slot>void Changed()</Slot>",
    "    <Lasagna Rows=1 Columns=2>",
    "        <Prefab:Stepper Name=\"Volume\" Row=0 Column=0>",
    "            <@Level Type=\"I32\" MinValue=0/>",
    "            <@Up OnClick={ @Mute.Press, Slots.Changed }/>",
    "            <Button>",
    "                <Text String=\"Louder\"/>",
    "            </Button>",
    "        </Prefab:Stepper>",
    "        <Button Name=\"Mute\" Row=0 Column=1/>",
    "    </Lasagna>",
    "</Prefab>",
    ""].join("\n");

test("generates a prefab placed in another first, as the other's struct member, its entries' setups and signals connected once every widget is there", async () =>
{
    const folder = await sceneProject();

    try
    {
        const prefabs = path.join(folder, "source", "code", "Prefabs");
        mkdirSync(prefabs, { recursive: true });
        writeFileSync(path.join(prefabs, "Stepper.bechaml"), stepperPrefab);
        writeFileSync(path.join(prefabs, "Mixer.bechaml"), mixerPrefab);
        writeFileSync(path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml"), menuScene.replace("        </MenuBar>\n", "        </MenuBar>\n        <Prefab:Mixer Name=\"Sound\" Row=0 Column=1/>\n"));

        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);
        //The placed prefab's struct is a member, its entries' setups and its signals functions of their own
        const header = read(folder, "source/generated/Prefabs/Mixer_prefab.hpp");
        assert.match(header, /#include "Stepper_prefab\.hpp"/);
        assert.match(header, /App::Prefabs::Stepper _Volume \{\};/);
        assert.match(header, /static void setupVolumeUp\(Mixer& built\);\n        static void setupVolumeLevel\(Mixer& built\);/);
        assert.match(header, /static void connectVolumeUp\(Mixer& built, MixerCode_p\* code\);/);

        //Build, then the entries: the type's first, then the name's, in the placed prefab's order
        const source = read(folder, "source/generated/Prefabs/Mixer_prefab.cpp").split("\n").filter(line => !line.startsWith("#line")).join("\n");
        assert.match(source, /built\._Volume = App::Prefabs::Stepper::Build\(root, "Volume", RetroFuturaGUI::CellPlacement \{ \._Row = 0, \._Column = 0/);
        assert.match(source, /setupVolumeUp\(built\);\n    setupVolumeLevel\(built\);/);
        assert.match(source, /RetroFuturaGUI::Button\* volumeUp \{ built\._Volume\._Up\.Get\(\) \};[\s\S]*volumeUp->GetText\(\)\.SetString\("Louder", false\);/);
        assert.match(source, /volumeLevel->SetMinValue<i32>\(0\);/);

        //Up's signals reach Mute, built after it, and the code, so they're connected with Mixer's own, once both are there
        assert.match(source, /prefab->AdoptCode\(std::move\(ownCode\)\);\n\n    connectVolumeUp\(built, code\);/);
        assert.match(source, /volumeUp->Connect_OnClick\(\[muteTarget = built\._Mute\]\(\) \{ if\(!muteTarget\) return; muteTarget->Press\(\); \}, false\);\n    volumeUp->Connect_OnClick\(\[code\]\(\) \{ code->Changed\(\); \}, false\);/);
        assert.ok(!/void App::Prefabs::Mixer::setupVolumeUp[^}]*Connect_OnClick/.test(source), "no signal is connected in a setup");

        //A scene places the prefab that places another
        assert.match(read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp"), /_sound = App::Prefabs::Mixer::Build\(rootLasagna, "Sound"/);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

//Reaches into Mixer's Volume by name, and every Button at any depth by type
const mixerInstance = [
    "        <Prefab:Mixer Name=\"Sound\" Row=0 Column=1>",
    "            <Button>",
    "                <Text String=\"All\"/>",
    "            </Button>",
    "            <@Volume>",
    "                <@Level Value=7/>",
    "                <@Up OnClick=Slots.Tick/>",
    "            </@Volume>",
    "        </Prefab:Mixer>",
    ""].join("\n");

test("reaches a placed prefab's own placed prefab from a scene, by name inside <@Name> and by type at any depth, with the type the outer prefab gave", async () =>
{
    const folder = await sceneProject();

    try
    {
        const prefabs = path.join(folder, "source", "code", "Prefabs");
        mkdirSync(prefabs, { recursive: true });
        writeFileSync(path.join(prefabs, "Stepper.bechaml"), stepperPrefab);
        writeFileSync(path.join(prefabs, "Mixer.bechaml"), mixerPrefab);
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        writeFileSync(markup, menuScene.replace("        </MenuBar>\n", "        </MenuBar>\n" + mixerInstance));

        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);
        //A setup per widget reached, in Mixer's order, Volume's own where Volume is; none for Volume's Prefab, given nothing
        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp").split("\n").filter(line => !line.startsWith("#line")).join("\n");
        assert.match(setup, /if\(!sound\)\n        return;\n\n    setupSoundVolumeUp\(\);\n    setupSoundVolumeLevel\(\);\n    setupSoundMute\(\);\n\}/);
        assert.ok(!setup.includes("setupSoundVolume()"), "no setup for a <@Volume> holding only entries");
        assert.match(read(folder, "source/generated/impl/Scenes/MenuScene_p.hpp"), /void setupSoundVolumeUp\(\);\n        void setupSoundVolumeLevel\(\);\n        void setupSoundMute\(\);/);

        //The type entry reaches Volume's Up as well as Mixer's own Mute, before the name entry
        assert.match(setup, /RetroFuturaGUI::Button\* soundVolumeUp \{ _sound\._Volume\._Up\.Get\(\) \};[\s\S]*soundVolumeUp->GetText\(\)\.SetString\("All", false\);\n\n    soundVolumeUp->Connect_OnClick\(\[this\]\(\) \{ Tick\(\); \}, false\);/);
        assert.match(setup, /soundMute->GetText\(\)\.SetString\("All", false\);/);

        //Mixer made Volume's Level an I32, so the scene's value is one too
        assert.match(setup, /soundVolumeLevel->SetValue<i32>\(7, false\);/);

        //A widget Volume lacks is reported with Volume's own
        writeFileSync(markup, menuScene.replace("        </MenuBar>\n", "        </MenuBar>\n" + mixerInstance.replace("<@Level Value=7/>", "<@Nope/>")));
        const messages = (await generateProject(folder)).problems.map(problem => path.basename(problem.file) + ":" + problem.line + ":" + problem.column + " " + problem.message);
        assert.deepEqual(messages, ["MenuScene.bechaml:18:17 Stepper has no widget named Nope: Root, Up, Level."]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("reports prefabs placing each other, or themselves, where they do", async () =>
{
    const folder = await sceneProject();

    try
    {
        const prefabs = path.join(folder, "source", "code", "Prefabs");
        const prefab = (name: string, placed: string) => "<Prefab Name=\"" + name + "\">\n    <Lasagna Rows=1 Columns=1>\n        " + placed + "\n    </Lasagna>\n</Prefab>\n";
        mkdirSync(prefabs, { recursive: true });
        writeFileSync(path.join(prefabs, "Stepper.bechaml"), stepperPrefab);
        writeFileSync(path.join(prefabs, "Ping.bechaml"), prefab("Ping", "<Prefab:Pong Name=\"Back\" Row=0 Column=0/>"));
        writeFileSync(path.join(prefabs, "Pong.bechaml"), prefab("Pong", "<Prefab:Ping Name=\"Forth\" Row=0 Column=0/>"));
        writeFileSync(path.join(prefabs, "Mirror.bechaml"), prefab("Mirror", "<Prefab:Mirror Name=\"Again\" Row=0 Column=0/>"));
        writeFileSync(path.join(prefabs, "Holder.bechaml"), prefab("Holder", "<Prefab:Stepper Name=\"Held\" Row=0 Column=0/>"));

        const result = await generateProject(folder);
        const messages = result.problems.map(problem => path.basename(problem.file) + ":" + problem.line + ":" + problem.column + " " + problem.message).sort();
        assert.deepEqual(messages,
        [
            "Mirror.bechaml:3:9 Mirror places itself; a prefab can't hold itself.",
            "Ping.bechaml:3:9 Ping places Pong, which places Ping again, directly or through another prefab; a prefab can't hold itself.",
            "Pong.bechaml:3:9 Pong places Ping, which places Pong again, directly or through another prefab; a prefab can't hold itself."
        ]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("generates RetroFuturaGUI's prefabs into the project, and reports a code class of the library that lacks a slot instead of writing it", async () =>
{
    const folder = await sceneProject();
    const library = path.join(folder, "RetroFuturaGUI");
    const prefabFolder = path.join(library, "source", "Prefabs", "Stepper");
    const libraryFiles = () => readdirSync(library, { recursive: true }).map(file => String(file).split(path.sep).join("/")).sort();

    try
    {
        mkdirSync(path.join(prefabFolder, "code"), { recursive: true });
        writeFileSync(path.join(prefabFolder, "Stepper.bechaml"), stepperPrefab.replace("<Prefab Name=\"Stepper\">", "<Prefab Name=\"Stepper\">\n    <Slot>void Moved()</Slot>").replace("OnClick=@Level.StepUp", "OnClick=Slots.Moved"));
        const codeHeader = "#pragma once\n#include \"StepperCode_p.hpp\"\n\nnamespace RetroFuturaGUI::Prefabs\n{\n    class StepperCode final : public StepperCode_p\n    {\n    public:\n        explicit StepperCode(const Stepper& widgets) : StepperCode_p(widgets) {}\n\n    privateSlots:\n        void Moved() override;\n    };\n}\n";
        writeFileSync(path.join(prefabFolder, "code", "StepperCode.hpp"), codeHeader);
        writeFileSync(path.join(prefabFolder, "code", "StepperCode.cpp"), "#include \"StepperCode.hpp\"\n\nvoid RetroFuturaGUI::Prefabs::StepperCode::Moved()\n{\n}\n");
        const before = libraryFiles();

        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);
        assert.deepEqual(libraryFiles(), before, "nothing is written into RetroFuturaGUI");
        assert.deepEqual(result.written.map(file => path.relative(folder, file).split(path.sep).join("/")).filter(file => file.startsWith("source/generated/RetroFuturaGUI/")).sort(),
        [
            "source/generated/RetroFuturaGUI/Prefabs/StepperCode_p.hpp",
            "source/generated/RetroFuturaGUI/Prefabs/Stepper_prefab.cpp",
            "source/generated/RetroFuturaGUI/Prefabs/Stepper_prefab.hpp"
        ]);
        assert.ok(!read(folder, "source/generated/Project.cmake").includes("Stepper_prefab"), "the library compiles its prefabs, not the project");

        //OnUpdate calls a slot of the code once a frame, through the Prefab
        writeFileSync(path.join(prefabFolder, "Stepper.bechaml"), readFileSync(path.join(prefabFolder, "Stepper.bechaml"), "utf8").replace("<Prefab Name=\"Stepper\">", "<Prefab Name=\"Stepper\" OnUpdate=Slots.Moved>"));
        const updating = await generateProject(folder);
        assert.deepEqual(updating.problems, []);
        assert.ok(read(folder, "source/generated/RetroFuturaGUI/Prefabs/Stepper_prefab.cpp").includes("prefab->Connect_OnUpdate([code]() { code->Moved(); }, false);"));

        //A slot the code class lacks is the library's to add: Roux reports it and writes nothing
        writeFileSync(path.join(prefabFolder, "Stepper.bechaml"), readFileSync(path.join(prefabFolder, "Stepper.bechaml"), "utf8").replace("    <Slot>void Moved()</Slot>", "    <Slot>void Moved()</Slot>\n    <Slot>void Pressed()</Slot>").replace("OnClick=Slots.Moved", "OnClick=Slots.Pressed"));
        const lacking = await generateProject(folder);
        assert.deepEqual(lacking.problems.map(problem => path.basename(problem.file) + ": " + problem.message), ["StepperCode.hpp: The prefab's slots need this file of its code class changed, and Roux doesn't write into RetroFuturaGUI: add the slots there yourself.", "StepperCode.cpp: The prefab's slots need this file of its code class changed, and Roux doesn't write into RetroFuturaGUI: add the slots there yourself."]);
        assert.deepEqual(lacking.written, []);
        assert.equal(readFileSync(path.join(prefabFolder, "code", "StepperCode.hpp"), "utf8"), codeHeader);
        assert.deepEqual(libraryFiles(), before, "nothing is written into RetroFuturaGUI");
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("reports a scene's mistakes where they are, and leaves a file it didn't write alone", async () =>
{
    const folder = await sceneProject();

    try
    {
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        writeFileSync(markup, menuScene
            .replace("OnClick={ Slots.Save, Slots.LoadScene(Scenes.OtherScene), Slots.UnloadScene(Scenes.MenuScene) }", "OnClick={ Slots.Missing, Slots.LoadScene(Scenes.Nowhere) } Sparkle=True")
            .replace("FontSize=20.0", "FontUnit=\"Points\"")
            .replace("Width=2.0", "Width=\"wide\"")
            .replace("Enabled=False", "Enabled=False OnFilesDropped=Slots.Tick"));

        const messages = (await generateProject(folder)).problems.map(problem => path.basename(problem.file) + ":" + problem.line + ":" + problem.column + " " + problem.message);
        //OnFilesDropped=Slots.Tick is fine: a slot without parameters ignores what the signal hands over.
        assert.deepEqual(messages,
        [
            "MenuScene.bechaml:5:58 The scene declares no slot Missing: add <Slot>void Missing()</Slot>.",
            "MenuScene.bechaml:5:89 No scene is named Nowhere.",
            "MenuScene.bechaml:5:107 Button has no Sparkle.",
            "MenuScene.bechaml:6:31 FontUnit goes with FontSize.",
            "MenuScene.bechaml:10:57 This takes a number."
        ]);
        assert.ok(!exists(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp"), "nothing is written while a scene has an error");

        writeFileSync(markup, menuScene);
        mkdirSync(path.join(folder, "source", "generated", "impl", "Scenes"), { recursive: true });
        writeFileSync(path.join(folder, "source", "generated", "impl", "Scenes", "OtherScene_p.hpp"), "//Written by hand.\n");
        const refused = await generateProject(folder);
        assert.deepEqual(refused.problems.map(problem => path.basename(problem.file) + " " + problem.message), ["OtherScene_p.hpp Roux didn't write this file, so it doesn't overwrite it: move it away, or rename the scene."]);
        assert.equal(read(folder, "source/generated/impl/Scenes/OtherScene_p.hpp"), "//Written by hand.\n");
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("generates a glow's flash, and checks its steps, loop and times and that only a Border's and a Background's glows grow", async () =>
{
    const folder = await sceneProject();
    const background = "<Background Colors={ 1.0, 0.5, 0.0 } CornerRadii={ 4.0, 4.0, 4.0, 4.0 }/>";
    const text = "<Text String=\"OK\" FontSize=20.0 Colors:Hover=#FF000080/>";

    try
    {
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        writeFileSync(markup, menuScene.replace(background, "<Background><Glow><Flash On=\"Clicked\" Opacities={ 1.0, 0.6, 1.0, 0.0 } Widths={ 8.0, 3.0, 8.0, 0.0 } Loop={ 1, 2 } Repeat=3 StartTime=60 LoopTime=300 EndTime=400/></Glow></Background>"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.match(setup, /GetBackground\(\)\.GetGlow\(\)\.GetFlash\(\)\.SetOn\(RetroFuturaGUI::ColorState::Clicked\);/);
        assert.match(setup, /GetFlash\(\)\.SetOpacities\(std::array \{ 1\.0f, 0\.6f, 1\.0f, 0\.0f \}\);/);
        assert.match(setup, /GetFlash\(\)\.SetLoop\(1, 2\);/);
        assert.match(setup, /GetFlash\(\)\.SetLoopTime\(std::chrono::milliseconds\(300\)\);/);

        writeFileSync(markup, menuScene
            .replace(text, "<Text String=\"OK\"><Glow><Flash Opacities={ 1.0, 0.0 } Widths={ 4.0, 0.0 } StartTime=60/></Glow></Text>")
            .replace(background, "<Background><Glow><Flash Opacities={ 1.0, 0.6, 0.0 } Widths={ 8.0, 0.0 } Loop={ 1, 3 }/></Glow></Background>"));
        const messages = (await generateProject(folder)).problems.map(problem => problem.message);
        assert.deepEqual(messages,
        [
            "Only the glows of a Border and a Background grow, so this <Flash> takes no Widths.",
            "This <Flash> has an ending, so it needs EndTime in milliseconds.",
            "Widths gives 2 steps, but Opacities 3: give every step both.",
            "Loop takes its first and its last step among the 3, the first not after the last: Loop={ 1, 2 }."
        ]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("hands a setter a list of whatever it takes several of, and refuses a list it would change", async () =>
{
    const folder = await sceneProject();

    try
    {
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        const comboBox = (attributes: string) => menuScene.replace("    </Lasagna>", "        <ComboBox Name=\"Pick\" Row=0 Column=1 " + attributes + "/>\n    </Lasagna>");
        writeFileSync(markup, comboBox("Items={ \"Chrome\", \"Liquid metal\" } Modes={ \"FIXED\", \"FILL\" } Names={ \"A\" }"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.ok(setup.includes("pick->SetItems(std::array<std::string_view, 2> { \"Chrome\", \"Liquid metal\" }, false);"), "strings are named as the setter's type, and markup never fires a signal");
        assert.ok(setup.includes("pick->SetModes(std::array<RetroFuturaGUI::SizingMode, 2> { RetroFuturaGUI::SizingMode::FIXED, RetroFuturaGUI::SizingMode::FILL });"), "enum values are read as the enum");
        assert.ok(setup.includes("pick->SetNames({ \"A\" });"));

        writeFileSync(markup, comboBox("Items=\"Chrome\" Modes={ \"Sideways\" } Tracks={ 1.0 }"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.message),
        [
            "This takes a list: { … }.",
            "This takes one of \"FIXED\", \"FILL\".",
            "This takes a list the setter changes (std::span<f32>), which markup can't hand over."
        ]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("writes a widget's motions, those of a state too, and the widget it follows, named by @Name, and calls StopMotions from a signal", async () =>
{
    const folder = await sceneProject();
    const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
    const background = "<Background Colors={ 1.0, 0.5, 0.0 } CornerRadii={ 4.0, 4.0, 4.0, 4.0 }/>";
    const fixed = "<Button Name=\"Fixed\" Enabled=False/>";

    try
    {
        writeFileSync(markup, menuScene
            .replace(background, background + "\n            <RotateZ From=0.0 To=360.0 Speed=20.0/>\n            <RotateZ:Hover From=0.0 To=-8.0 Speed=40.0 Alternate/>\n            <MoveZ From=0.19 To=0.29 Speed=0.025 Easing=\"EaseInOut\" Alternate/>")
            .replace(background, background + "\n            <LookAt Kind=\"Camera\" Inversion={ \"X\", \"Y\" }/>")
            .replace(fixed, "<Button Name=\"Fixed\" Enabled=False OnClick=@OkButton.StopMotions>\n                <Follow Widget=@OkButton Offset={ 0.0, 0.0, 0.01 }/>\n                <LookAt Widget=@OkButton/>\n            </Button>"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.ok(setup.includes("okButton->RotateZ(RetroFuturaGUI::MotionRun { ._From = 0.0f, ._To = 360.0f, ._Speed = 20.0f, ._RepeatCount = 0, ._Easing = RetroFuturaGUI::Easing::Linear, ._Alternate = false });"), "Repeat 0 runs for ever, Linear by default");
        assert.ok(setup.includes("okButton->RotateZ(RetroFuturaGUI::MotionRun { ._From = 0.0f, ._To = -8.0f, ._Speed = 40.0f, ._RepeatCount = 0, ._Easing = RetroFuturaGUI::Easing::Linear, ._Alternate = true }, RetroFuturaGUI::ColorState::Hover);"), "a color state after the colon picks the overload taking one");
        assert.ok(setup.includes("okButton->MoveZ(RetroFuturaGUI::MotionRun { ._From = 0.19f, ._To = 0.29f, ._Speed = 0.025f, ._RepeatCount = 0, ._Easing = RetroFuturaGUI::Easing::EaseInOut, ._Alternate = true });"));
        assert.ok(setup.includes("fixed->Follow(RetroFuturaGUI::WidgetFollow { ._Widget = \"OkButton\", ._Offset = RetroFuturaGUI::Vector3(0.0f, 0.0f, 0.01f) });"), "@OkButton is the widget's name");
        assert.ok(setup.includes("if(!_okButton) return; _okButton->StopMotions();"), "a signal pauses another widget's motions");
        assert.ok(setup.includes("okButton->LookAt(RetroFuturaGUI::LookAtTarget { ._Kind = RetroFuturaGUI::LookAtKind::Camera, ._Widget = { } }, RetroFuturaGUI::LookAtInversionMask::X | RetroFuturaGUI::LookAtInversionMask::Y);"), "the inversion is the call's own value beside the target's fields");
        assert.ok(setup.includes("fixed->LookAt(RetroFuturaGUI::LookAtTarget { ._Kind = RetroFuturaGUI::LookAtKind::Widget, ._Widget = \"OkButton\" });"), "a widget target by default, the inversion left to its default");

        writeFileSync(markup, menuScene.replace(fixed, "<Button Name=\"Fixed\" Enabled=False>\n                <Follow Widget=@Nobody/>\n            </Button>"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.message), ["No widget is named Nobody."]);

        writeFileSync(markup, menuScene.replace(background, background + "\n            <RotateZ:Pressed From=0.0 To=8.0 Speed=40.0/>\n            <Follow:Hover Widget=@Fixed/>"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.message), ["Pressed isn't a color state: Enabled, Hover, Clicked, Selected.", "Follow has no color states."]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("registers an Aesthetic's entries by widget type, AnyWidget and popup type, and gives a scene the Aesthetic it names", async () =>
{
    const folder = await sceneProject();
    const aesthetic = path.join(folder, "source", "code", "Aesthetics", "Sleek.bechaml");
    const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
    const sleek = [
        "<Aesthetic Name=\"Sleek\">",
        "    <AnyWidget>",
        "        <Background CornerRadii={ 2.0, 2.0, 2.0, 2.0 }/>",
        "    </AnyWidget>",
        "    <Button Size={ 40.0, 20.0, 0.01 }>",
        "        <Background Colors:Hover=#FF0000/>",
        "    </Button>",
        "    <FileExplorer>",
        "        <Button>",
        "            <Background Colors=#00FF00/>",
        "        </Button>",
        "        <Title>",
        "            <Background Colors=#0000FF/>",
        "        </Title>",
        "    </FileExplorer>",
        "    <Popup>",
        "        <AnyWidget>",
        "            <Background CornerRadii={ 6.0, 6.0, 6.0, 6.0 }/>",
        "        </AnyWidget>",
        "    </Popup>",
        "</Aesthetic>",
        ""].join("\n");

    try
    {
        mkdirSync(path.dirname(aesthetic), { recursive: true });
        writeFileSync(aesthetic, sleek);
        writeFileSync(markup, menuScene.replace("<Scene Name=\"MenuScene\" OnUpdate=Slots.Tick>", "<Scene Name=\"MenuScene\" Aesthetic=Aesthetics.Sleek OnUpdate=Slots.Tick>"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const source = read(folder, "source/generated/impl/Styles/Sleek_aesthetic.cpp");
        assert.ok(source.includes("void App::RegisterAestheticSleek()\n"));
        assert.ok(source.includes("RetroFuturaGUI::Flavor& flavor { RetroFuturaGUI::StylingManager::GetAesthetic(\"Sleek\").GetAnyWidget() };\n        flavor.GetBackground().SetCornerRadii(RetroFuturaGUI::Vector4(2.0f, 2.0f, 2.0f, 2.0f));"));
        assert.ok(source.includes("RetroFuturaGUI::Flavor& flavor { RetroFuturaGUI::StylingManager::GetAesthetic(\"Sleek\").GetEntry(RetroFuturaGUI::WidgetTypeID::Button) };\n"));
        assert.ok(source.includes("        flavor.SetSize(RetroFuturaGUI::Vector3(40.0f, 20.0f, 0.01f));\n"));
        assert.ok(source.includes("RetroFuturaGUI::Flavor& flavor { RetroFuturaGUI::StylingManager::GetAesthetic(\"Sleek\", RetroFuturaGUI::StyleScope::File).GetEntry(RetroFuturaGUI::WidgetTypeID::Button) };"), "a popup type's entries are its scope's");
        assert.ok(source.includes("RetroFuturaGUI::Flavor& flavor { RetroFuturaGUI::StylingManager::GetAesthetic(\"Sleek\", RetroFuturaGUI::StyleScope::File).GetTitle() };"));
        assert.ok(source.includes("RetroFuturaGUI::Flavor& flavor { RetroFuturaGUI::StylingManager::GetAesthetic(\"Sleek\", RetroFuturaGUI::StyleScope::Popup).GetAnyWidget() };"), "<Popup> is every popup's");
        assert.ok(read(folder, "source/generated/impl/Styles/Styles.cpp").includes("    RegisterAestheticSleek();\n"));
        assert.ok(read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp").includes("_scene->SetAesthetic(\"Sleek\");"));

        writeFileSync(aesthetic, sleek.replace("Name=\"Sleek\"", "Name=\"Shiny\"").replace("    <Button Size", "    <Wheel/>\n    <Title/>\n    <Button Size"));
        writeFileSync(markup, menuScene.replace("<Scene Name=\"MenuScene\" OnUpdate=Slots.Tick>", "<Scene Name=\"MenuScene\" Aesthetic=Aesthetics.Sleek OnUpdate=Slots.Tick>"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.message).sort(),
        [
            "<Title> isn't a widget type, <AnyWidget>, <Window> or a popup type.",
            "<Wheel> isn't a widget type, <AnyWidget>, <Window> or a popup type.",
            "No Aesthetic is named Sleek: Shiny.",
            "The Aesthetic is named Shiny, but its file Sleek.bechaml: the two have to match."
        ].sort());
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("generates a text's glyph jitter per state, and checks its states, ranges, switches and where a flavor sets it", async () =>
{
    const folder = await sceneProject();
    const text = "<Text String=\"OK\" FontSize=20.0 Colors:Hover=#FF000080/>";
    const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
    const flavors = path.join(folder, "source", "code", "Flavors", "Looks.bechaml");

    try
    {
        writeFileSync(markup, menuScene.replace(text, [
            "<Text String=\"OK\">",
            "                <GlyphJitter Modes={ \"Move\", \"Rotate\" } AxisMovement={ \"Y\" } MoveRange=3.0/>",
            "                <GlyphJitter:Hover Modes={ } Interval=100 Smooth Easing=\"EaseOut\"/>",
            "            </Text>"].join("\n")));
        assert.deepEqual((await generateProject(folder)).problems, []);

        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.ok(setup.includes("GetText().SetGlyphJitter(RetroFuturaGUI::GlyphJitter { ._Modes = RetroFuturaGUI::JitterModes::Move | RetroFuturaGUI::JitterModes::Rotate, ._AxisMovement = RetroFuturaGUI::Axis::Y, "
            + "._AxisScale = RetroFuturaGUI::Axis::X | RetroFuturaGUI::Axis::Y, ._ScaleXYIndividually = false, ._MoveRange = 3.0f, ._ScaleRange = 0.05f, ._RotateRange = 4.0f, "
            + "._Interval = std::chrono::milliseconds(166), ._IsSmooth = false, ._Easing = RetroFuturaGUI::Easing::EaseInOut }, RetroFuturaGUI::ColorState::Enabled);"), "the defaults fill what the element leaves out");
        assert.ok(setup.includes("._Modes = RetroFuturaGUI::JitterModes::None,"), "no modes is none");
        assert.ok(setup.includes("._Interval = std::chrono::milliseconds(100), ._IsSmooth = true, ._Easing = RetroFuturaGUI::Easing::EaseOut }, RetroFuturaGUI::ColorState::Hover);"));

        writeFileSync(markup, menuScene.replace(text, [
            "<Text String=\"OK\">",
            "                <GlyphJitter:Selected Modes={ \"Move\" }/>",
            "                <GlyphJitter MoveRange=-1.0 Interval=0 Easing=\"Linear\" ScaleXYIndividually AxisScale={ \"X\" }/>",
            "            </Text>"].join("\n")));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.severity + ": " + problem.message).sort(),
        [
            "error: A glyph jitter has the states Enabled, Disabled, Hover, Clicked; Selected shows Enabled's.",
            "error: Interval takes the milliseconds from one pose to the next, above 0.",
            "error: MoveRange reaches either way, so it takes no negative number.",
            "warning: Easing shapes a smooth glide only: add Smooth, or leave Easing out.",
            "warning: ScaleXYIndividually matters with both scale axes only: AxisScale={ \"X\", \"Y\" }.",
            "warning: Without Modes the glyphs don't jitter: Modes={ \"Move\", \"Scale\", \"Rotate\" }."
        ]);

        writeFileSync(markup, menuScene);
        mkdirSync(path.dirname(flavors), { recursive: true });
        writeFileSync(flavors, [
            "<Flavors>",
            "    <Flavor Name=\"Boil\">",
            "        <Text><GlyphJitter:Hover Modes={ \"Scale\" }/></Text>",
            "        <Background><GlyphJitter Modes={ \"Move\" }/></Background>",
            "    </Flavor>",
            "</Flavors>",
            ""].join("\n"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems.map(problem => problem.message), ["Only a text's glyphs jitter: <GlyphJitter> goes in a flavor's Text, Title, RangeNumbers, Placeholder, Preview, not its Background."]);

        writeFileSync(flavors, [
            "<Flavors>",
            "    <Flavor Name=\"Boil\">",
            "        <Text><GlyphJitter:Hover Modes={ \"Scale\" }/></Text>",
            "    </Flavor>",
            "</Flavors>",
            ""].join("\n"));
        assert.deepEqual((await generateProject(folder)).problems, []);
        assert.ok(read(folder, "source/generated/impl/Styles/Looks_flavors.cpp").includes("flavor.GetText().SetGlyphJitter(RetroFuturaGUI::GlyphJitter { ._Modes = RetroFuturaGUI::JitterModes::Scale,"));
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("registers a Flavors file's flavors in RegisterStyles, and gives a widget the flavors it names", async () =>
{
    const folder = await sceneProject();
    const flavors = path.join(folder, "source", "code", "Flavors", "Looks.bechaml");
    const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
    const looks = [
        "<Flavors>",
        "    <Flavor Name=\"Metal\" Size={ 32.0, 32.0, 0.05 }>",
        "        <Transition Properties=\"Colors\" Duration=150/>",
        "        <Background Colors:Hover=#FF0000 CornerRadii={ 4.0, 4.0, 4.0, 4.0 }>",
        "            <Glow Width=6.0>",
        "                <Flash Opacities={ 1.0, 0.0 } Widths={ 4.0, 0.0 } StartTime=60 EndTime=400/>",
        "            </Glow>",
        "        </Background>",
        "    </Flavor>",
        "    <Flavor Name=\"Default\">",
        "        <Background CornerRadii={ 2.0, 2.0, 2.0, 2.0 }/>",
        "    </Flavor>",
        "</Flavors>",
        ""].join("\n");

    try
    {
        mkdirSync(path.dirname(flavors), { recursive: true });
        writeFileSync(flavors, looks);
        writeFileSync(markup, menuScene.replace("<Button Name=\"OkButton\" Row=1 Column=1", "<Button Name=\"OkButton\" Row=1 Column=1 Flavors={ Flavors.Metal }"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const source = read(folder, "source/generated/impl/Styles/Looks_flavors.cpp");
        assert.ok(source.includes("void App::RegisterFlavorsLooks()\n"));
        assert.ok(source.includes("        RetroFuturaGUI::Flavor& flavor { RetroFuturaGUI::StylingManager::GetFlavor(\"Metal\") };\n"));
        assert.ok(source.includes("        flavor.SetSize(RetroFuturaGUI::Vector3(32.0f, 32.0f, 0.05f));\n"));
        assert.ok(source.includes("        flavor.GetBackground().SetColors(std::array { RetroFuturaGUI::Vector4(1.0f, 0.0f, 0.0f, 1.0f) }, RetroFuturaGUI::ColorState::Hover);\n"));
        assert.ok(source.includes("        flavor.GetBackground().GetGlow().GetFlash().SetOpacities(std::array { 1.0f, 0.0f });\n"), "a flavor's glow may flash, and grow");
        assert.ok(source.includes("        flavor.SetTransition(RetroFuturaGUI::TransitionProperty::Colors, RetroFuturaGUI::Transition { ._Duration = std::chrono::milliseconds(150), ._Easing = RetroFuturaGUI::Easing::EaseInOut });\n"));
        assert.ok(source.includes("        RetroFuturaGUI::Flavor& flavor { RetroFuturaGUI::StylingManager::GetDefaultFlavor() };\n"), "Default is the flavor every widget falls back to");
        assert.ok(read(folder, "source/generated/impl/Styles/Styles.cpp").includes("void App::RegisterStyles()\n{\n    RegisterFlavorsLooks();\n}\n"));
        assert.ok(read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp").includes("okButton->AddFlavor(\"Metal\");"));

        writeFileSync(path.join(path.dirname(flavors), "More.bechaml"), "<Flavors>\n    <Flavor Name=\"Metal\"/>\n    <Flavor>\n        <Wheel/>\n    </Flavor>\n</Flavors>\n");
        writeFileSync(markup, menuScene
            .replace("<Button Name=\"OkButton\" Row=1 Column=1", "<Button Name=\"OkButton\" Row=1 Column=1 Flavors={ Flavors.Nope, Flavors.Default }")
            .replace("<Text String=\"OK\" FontSize=20.0 Colors:Hover=#FF000080/>", "<Text String=\"OK\" Flavors=Flavors.Metal/>"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.message).sort(),
        [
            "A flavor is named by a string that is a name: <Flavor Name=\"Primary\">.",
            "Another Flavors file names a flavor Metal already: " + path.join("source", "code", "Flavors", "Looks.bechaml") + ".",
            "Every widget has Flavors.Default already, after its own flavors.",
            "Flavors go on a widget or a model's mesh, and reach its parts from there.",
            "No flavor is named Nope: Metal."
        ].sort());
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("writes a struct setter from a child element of its fields, a list setter's items into one call, and a mask from a list", async () =>
{
    const folder = await sceneProject();
    const background = "<Background Colors={ 1.0, 0.5, 0.0 } CornerRadii={ 4.0, 4.0, 4.0, 4.0 }/>";

    try
    {
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        writeFileSync(markup, menuScene.replace(background,
            "<Transition Properties={ \"Colors\", \"CornerRadii\" } Duration=150 Easing=\"EaseOut\"/>\n" +
            "            <Transition Properties=\"Size\" Duration=300/>\n" +
            "            <Background>\n" +
            "                <GlassNoise CellSize=96.0/>\n" +
            "                <Gap Edge=\"Top\" Length=80.0 CutsBackground/>\n" +
            "                <PathFill Name=\"hexagon\" Colors=#99EBFF/>\n" +
            "                <Gap Edge=\"Bottom\" Length=10.0 Repeat=-1/>\n" +
            "            </Background>"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.ok(setup.includes("okButton->SetTransition(RetroFuturaGUI::TransitionProperty::Colors | RetroFuturaGUI::TransitionProperty::CornerRadii, RetroFuturaGUI::Transition { ._Duration = std::chrono::milliseconds(150), ._Easing = RetroFuturaGUI::Easing::EaseOut });"), "a mask's names are joined, the struct's fields named");
        assert.ok(setup.includes("okButton->SetTransition(RetroFuturaGUI::TransitionProperty::Size, RetroFuturaGUI::Transition { ._Duration = std::chrono::milliseconds(300), ._Easing = RetroFuturaGUI::Easing::EaseInOut });"), "a setter may be called again, a field left out taking its default");
        assert.ok(setup.includes("okButton->GetBackground().SetGlassNoise(RetroFuturaGUI::GlassNoise { ._CellSize = 96.0f, ._Distortion = 12.0f });"));
        assert.ok(setup.includes("okButton->GetBackground().SetImagePathFill(\"hexagon\", RetroFuturaGUI::SvgPathFill { ._Colors = { RetroFuturaGUI::Vector4(0.6f, 0.921569f, 1.0f, 1.0f) } });"), "the setter's other values come from attributes named after them");
        assert.ok(setup.includes("okButton->GetBackground().SetGaps(std::array { RetroFuturaGUI::BorderGap { ._Edge = RetroFuturaGUI::BorderEdge::Top, ._Length = 80.0f, ._Repeat = 1, ._CutsBackground = true }, RetroFuturaGUI::BorderGap { ._Edge = RetroFuturaGUI::BorderEdge::Bottom, ._Length = 10.0f, ._Repeat = -1, ._CutsBackground = false } });"), "a list setter's items, wherever they are, make one call");

        writeFileSync(markup, menuScene.replace(background,
            "<Transition Duration=150 Speed=2.0/>\n" +
            "            <Background GlassNoise=1.0>\n" +
            "                <PathFill Name=\"ring\"/>\n" +
            "            </Background>"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.message),
        [
            "A GlassNoise is written as a child element named after its setter, its fields as attributes.",
            "<PathFill> needs Colors, which SvgPathFill has no default for.",
            "<Transition> needs Properties."
        ]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("adds a RadioButtonGroup's buttons to its cells, styles their labels as parts, and reads its tracks as a Lasagna's", async () =>
{
    const folder = await sceneProject();

    try
    {
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        const group = (inside: string, attributes = "Rows=2") => menuScene.replace("    </Lasagna>", "        <RadioButtonGroup Name=\"Mode\" Row=0 Column=1 " + attributes + ">\n" + inside + "        </RadioButtonGroup>\n    </Lasagna>");
        writeFileSync(markup, group(
            "            <RadioButton Name=\"First\" Value>\n" +
            "                <Label>\n                    <Text String=\"First mode\"/>\n                </Label>\n" +
            "            </RadioButton>\n" +
            "            <RadioButton Name=\"Second\" Row=1/>\n"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.ok(setup.includes("mode->SetAxisDefinitions(std::array { 0.5f, 0.5f }, std::array { 1.0f });"), "Rows=2 is two tracks, and Columns left out is one");
        assert.ok(setup.includes("_first = mode.AddRadioButton(\"First\", RetroFuturaGUI::IntVector2(0, 0));"), "the group builds its button itself, Row and Column 0 when left out");
        assert.ok(setup.includes("_second = mode.AddRadioButton(\"Second\", RetroFuturaGUI::IntVector2(1, 0));"));
        assert.ok(setup.includes("first->SetValue(true, false);"));
        assert.ok(setup.includes("first->GetLabel().GetText().SetString(\"First mode\", false);"), "the label is a part of its button");
        assert.ok(read(folder, "source/generated/impl/Scenes/MenuScene_p.hpp").includes("RetroFuturaGUI::WidgetReference<RetroFuturaGUI::RadioButton> _first { nullptr };"));

        writeFileSync(markup, group("            <Button Name=\"Stray\"/>\n            <RadioButton Name=\"Third\" Row=-1/>\n", "Rows=1 Columns={ 0.5, 0.25 }"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.severity + ": " + problem.message),
        [
            "error: A RadioButtonGroup holds only RadioButtons and its parts, not a Button.",
            "warning: The tracks add up to 0.75: each is a share of the size, so together they usually make 1.0.",
            "error: Row takes a whole number from 0 on."
        ]);

        writeFileSync(markup, group("", "Rows=0"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.message), ["This takes at least one track."]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("stacks a ScrollView's widgets in order without a place, and points out a place written on one", async () =>
{
    const folder = await sceneProject();

    try
    {
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        const list = (inside: string) => menuScene.replace("    </Lasagna>", "        <ScrollView Name=\"List\" Row=0 Column=1>\n" + inside + "        </ScrollView>\n    </Lasagna>");
        writeFileSync(markup, list(
            "            <Button Name=\"First\" OnClick={ Slots.LoadScene(Scenes.OtherScene), Slots.UnloadScene(Scenes.MenuScene) }>\n" +
            "                <Text String=\"First\"/>\n" +
            "            </Button>\n" +
            "            <if TargetPlatform not \"Android\">\n" +
            "                <Button Name=\"Second\"/>\n" +
            "            <endif>\n" +
            "            <Label Name=\"Third\"/>\n"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        const first = setup.indexOf("_first = list.AddWidget<RetroFuturaGUI::Button>(\"First\");");
        const second = setup.indexOf("_second = list.AddWidget<RetroFuturaGUI::Button>(\"Second\");");
        const third = setup.indexOf("_third = list.AddWidget<RetroFuturaGUI::Label>(\"Third\");");
        assert.ok(0 <= first && 0 <= second && 0 <= third, "each takes no place");
        assert.ok(first < second && second < third, "in the order they're written, a condition's widget included");
        assert.ok(setup.includes("_list = rootLasagna.AddWidget<RetroFuturaGUI::ScrollView>(\"List\", RetroFuturaGUI::CellPlacement { ._Row = 0, ._Column = 1"), "the ScrollView itself is placed");
        assert.ok(setup.includes("first->GetText().SetString(\"First\", false);"));

        writeFileSync(markup, list("            <Button Name=\"Placed\" Row=1 SizingMode=\"FIXED\"/>\n"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.message),
        [
            "A ScrollView stacks its widgets in the order they're written: Row places nothing in it.",
            "A ScrollView stacks its widgets in the order they're written: SizingMode places nothing in it."
        ]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("adds a GraphHolder's graphs from its <Items> without a place, and its other widgets placed", async () =>
{
    const folder = await sceneProject();

    try
    {
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        const holder = (inside: string) => menuScene.replace("    </Lasagna>", "        <GraphHolder Name=\"Box\" Row=0 Column=1>\n" + inside + "        </GraphHolder>\n    </Lasagna>");
        writeFileSync(markup, holder(
            "            <BoxFaces Colors=#FFFFFF0A/>\n" +
            "            <Items>\n" +
            "                <Line3dGraph Name=\"Curves\">\n" +
            "                    <LineLabels LineColor=False>\n                        <Text Colors=#FFFFFF/>\n                    </LineLabels>\n" +
            "                </Line3dGraph>\n" +
            "            </Items>\n" +
            "            <Button Name=\"Marker\" Row=1/>\n"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.ok(setup.includes("_curves = box.AddWidget<RetroFuturaGUI::Line3dGraph>(\"Curves\");"), "a graph takes no place");
        assert.ok(setup.includes("_marker = box.AddWidget<RetroFuturaGUI::Button>(\"Marker\", RetroFuturaGUI::CellPlacement { ._Row = 1"), "any other widget is placed");
        assert.ok(setup.includes("box->GetBoxFaces().SetColors("));
        assert.ok(setup.includes("curves->GetLineLabels().EnableLineColor(false);"));
        assert.ok(setup.includes("curves->GetLineLabels().GetText().SetColors("));
        assert.ok(read(folder, "source/generated/impl/Scenes/MenuScene_p.hpp").includes("RetroFuturaGUI::WidgetReference<RetroFuturaGUI::Line3dGraph> _curves { nullptr };"));

        writeFileSync(markup, holder("            <Line3dGraph Name=\"Stray\"/>\n            <Items Shown>\n                <Button Name=\"Wrong\"/>\n            </Items>\n"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.severity + ": " + problem.message),
        [
            "error: A GraphHolder's I3dGraphs go inside its <Items>: <Items><Line3dGraph …/></Items>.",
            "error: <Items> holds widgets, not values.",
            "error: A GraphHolder's <Items> holds I3dGraphs, not a Button."
        ]);

        writeFileSync(markup, menuScene.replace("    </Lasagna>", "        <Items/>\n    </Lasagna>"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.message), ["A Lasagna holds no <Items>."]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("holds an <Audio> as a member set up before the widgets, binds widgets to what it hands out, and calls its functions", async () =>
{
    const folder = await sceneProject();

    try
    {
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        const scene = (audio: string, widgets: string) => menuScene
            .replace("    <Slot Async>void Save()</Slot>\n", "    <Slot Async>void Save()</Slot>\n    <Slot>void ShowPlaying(bool isPlaying)</Slot>\n" + audio)
            .replace("    </Lasagna>", widgets + "    </Lasagna>");
        writeFileSync(markup, scene(
            "    <Audio Name=\"Music\" Looping Bands=48 AutoPlay OnPlayingChanged=Slots.ShowPlaying/>\n",
            "        <Button Name=\"PlayButton\" Row=0 Column=1 OnClick=@Music.Play/>\n        <Histogram Name=\"Bars\" Row=1 Column=0 Type=\"F32\" Data=@Music.FrequencyBands/>\n"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const header = read(folder, "source/generated/impl/Scenes/MenuScene_p.hpp");
        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.ok(header.includes("RetroFuturaGUI::AudioPlayback _music {};"), header);
        assert.ok(header.includes("#include \"AudioPlayback.hpp\""));
        assert.ok(setup.includes("_music.SetLooping(true);"));
        assert.ok(setup.includes("_music.SetFrequencyBandCount(48);"));
        assert.ok(setup.includes("_music.Connect_OnPlayingChanged("), "a source's signals connect as a widget's");
        assert.ok(setup.includes("_scene->Connect_OnActivate([this]() { _music.StartPlaying(); }, false);"), "AutoPlay plays once the scene is shown");
        assert.ok(setup.indexOf("_music.SetFrequencyBandCount(48);") < setup.indexOf("GetRootContainer"), "the source is set up before the widgets bound to it");
        assert.ok(setup.includes("playButton->Connect_OnClick([this]() { _music.StartPlaying(); }, false);"));
        assert.ok(setup.includes("bars->SetData<f32>(_music.GetFrequencyBands(), false);"), "a template's T is the element's Type inside the parameter's type too");

        writeFileSync(markup, scene(
            "    <Audio Name=\"Music\"/>\n",
            "        <Button Name=\"PlayButton\" Row=0 Column=1 OnClick=@Music.Fly/>\n        <Histogram Name=\"Bars\" Row=1 Column=0 Type=\"F32\" Data=@Music.FrequencyHistory/>\n        <Histogram Name=\"Other\" Row=1 Column=1 Type=\"F32\" Data=@Music.Nothing/>\n"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.message),
        [
            "<Audio> has no function Fly: Play, Close.",
            "Music.FrequencyHistory is a ValueGrid, but this takes a std::span<const f32>.",
            "<Audio> hands out no Nothing: FrequencyBands, FrequencyHistory, IsPlaying."
        ]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("writes a FormulaGrid's formula as a lambda, and sets values by a condition on the app's state while the app runs", async () =>
{
    const folder = await sceneProject();

    try
    {
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        const scene = (objects: string, widgets: string) => menuScene
            .replace("    <Slot Async>void Save()</Slot>\n", "    <Slot Async>void Save()</Slot>\n" + objects)
            .replace("    </Lasagna>", widgets + "    </Lasagna>");
        writeFileSync(markup, scene(
            "    <Audio Name=\"Music\"/>\n" +
            "    <FormulaGrid Name=\"Idle\" Rows=4 Values=\"0.5 + 0.35 * Math.Sine(720 * Column + Math.CurrentTime() * 0.1)\"/>\n" +
            "    <if @Music.IsPlaying is True>\n        <@Floor Data=@Music.FrequencyHistory/>\n    <else>\n        <@Floor Data=@Idle.Values/>\n    <endif>\n",
            "        <Surface3dGraph Name=\"Floor\" Row=1 Column=0/>\n"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const header = read(folder, "source/generated/impl/Scenes/MenuScene_p.hpp");
        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.ok(setup.includes("_idle.SetValues([](const RetroFuturaGUI::FormulaGridVariables& variables) -> f32 { return static_cast<f32>(0.5 + 0.35 * RetroFuturaGUI::Math::Sine(720.0 * variables._Column + RetroFuturaGUI::Math::CurrentTime() * 0.1)); });"), setup);
        assert.ok(header.includes("#include \"Math.hpp\""), "the formula calls RetroFuturaGUI::Math");
        assert.ok(header.includes("u32 _stateBranch0 { std::numeric_limits<u32>::max() };"));
        assert.ok(header.includes("void followStateConditions();"));
        assert.ok(setup.indexOf("followStateConditions();") > setup.indexOf("setupFloor("), "the state's values are set once the widgets are built");
        assert.ok(setup.includes("_scene->Connect_OnUpdate([this]() { followStateConditions(); }, false);"));
        assert.ok(setup.includes("if(true == _music.IsPlaying())"), "the literal on the left");
        assert.ok(setup.includes("_floor->SetData(_music.GetFrequencyHistory());"));
        assert.ok(setup.includes("_floor->SetData(_idle.GetValues());"));

        writeFileSync(markup, scene(
            "    <Audio Name=\"Music\"/>\n" +
            "    <FormulaGrid Name=\"Idle\" Values=\"Math.Sin(Column)\"/>\n" +
            "    <if @Music.FrequencyBands is True>\n        <@Floor Data=@Idle.Values/>\n    <endif>\n" +
            "    <if @Music.IsPlaying is True>\n        <Slot>void Late()</Slot>\n    <endif>\n",
            "        <Surface3dGraph Name=\"Floor\" Row=1 Column=0/>\n"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.message),
        [
            "A condition on the app's state only sets values while the app runs, with <@Name …> on the scene; <Slot> goes outside it.",
            "Math has no Sin: Sine, Cosine, Tangent, Cotangent, ArcSine, ArcCosine, ArcTangent, Absolute, Minimum, Maximum, Clamp, Interpolate, Floor, FractionalPart, SquareRoot, Power, Exponential, Logarithm, CurrentTime, Pi, Tau, Euler, GoldenRatio.",
            "<Audio> has no FrequencyBands to read here: IsPlaying."
        ]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("sets values by what the television shows, asked of TelevisionOutput while the app runs", async () =>
{
    const folder = await sceneProject();

    try
    {
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        writeFileSync(markup, menuScene.replace("    <Slot Async>void Save()</Slot>\n", "    <Slot Async>void Save()</Slot>\n" +
            "    <if ProgressiveScan is True and RefreshRate atleast 60>\n        <@Floor Data=@Idle.Values/>\n" +
            "    <elseif Widescreen not True or RefreshRate between { 50, 60 }>\n        <@Floor Data=@Idle.Values/>\n    <endif>\n" +
            "    <FormulaGrid Name=\"Idle\" Values=\"Column\"/>\n")
            .replace("    </Lasagna>", "        <Surface3dGraph Name=\"Floor\" Row=1 Column=0/>\n    </Lasagna>"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        const output = "RetroFuturaGUI::TelevisionOutput::";
        assert.ok(read(folder, "source/generated/impl/Scenes/MenuScene_p.hpp").includes("#include \"TelevisionOutput.hpp\""));
        assert.ok(setup.includes("if((true == " + output + "IsProgressiveScan() && 60 <= " + output + "GetRefreshRate()))"), setup);
        assert.ok(setup.includes("if((true != " + output + "IsWidescreen() || (50 <= " + output + "GetRefreshRate() && 60 >= " + output + "GetRefreshRate())))"), setup);
        assert.ok(setup.includes("_scene->Connect_OnUpdate([this]() { followStateConditions(); }, false);"));
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("gives a Lasagna other tracks by the app's state, through the setters of the struct it is built from", async () =>
{
    const folder = await sceneProject();

    try
    {
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        const withTracks = (tracks: string) => menuScene.replace("    <Slot Async>void Save()</Slot>\n", "    <Slot Async>void Save()</Slot>\n" +
            "    <if TargetPlatform is \"Windows\">\n        <if Widescreen is True>\n            <@RootLasagna " + tracks + "/>\n        <else>\n            <@RootLasagna Rows={ 0.4, 0.6 }/>\n        <endif>\n    <endif>\n");
        writeFileSync(markup, withTracks("Rows=2 Columns={ 0.1, 0.9 }"));
        assert.deepEqual((await generateProject(folder)).problems, []);

        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.match(setup, /if\(0 == branch\)[\s\S]*_rootLasagna->SetRowDefinition\(\{ 0\.5f, 0\.5f \}\);[\s\S]*_rootLasagna->SetColumnDefinition\(\{ 0\.1f, 0\.9f \}\);[\s\S]*if\(1 == branch\)[\s\S]*_rootLasagna->SetRowDefinition\(\{ 0\.4f, 0\.6f \}\);/);

        writeFileSync(markup, withTracks("Tracks=2"));
        assert.ok((await generateProject(folder)).problems.some(problem => /Lasagna has no Tracks/.test(problem.message)));
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("lists a scene once per platform, shown from the start on one of them only", async () =>
{
    const branches = (condition: string) => appWindow.replace("<Scene Name=\"MenuScene\" Start/>", "<if TargetPlatform is \"Wii\">\n        <Scene Name=\"MenuScene\"/>\n    <endif>\n    <if " + condition + ">\n        <Scene Name=\"MenuScene\" Start/>\n    <endif>");

    for (const [condition, messages] of [["TargetPlatform not \"Wii\"", []], ["TargetPlatform is \"Nintendo\"", ["The window lists MenuScene twice, on a platform where both branches hold."]]] as const)
    {
        const folder = await windowProject(branches(condition));
        withPlatforms(folder, ["Windows", "Wii"]);

        try
        {
            const result = await generateProject(folder);
            assert.deepEqual(result.problems.map(problem => problem.message), messages);

            if (0 === messages.length)
                assert.ok(readCode(folder, "source/generated/impl/Windows/AppWindow_setup.cpp").includes("#if defined(TARGET_PLATFORM_WINDOWS)\n    showScene(\"MenuScene\");\n    #endif\n"));
        }
        finally
        {
            rmSync(folder, { recursive: true, force: true });
        }
    }
});

test("loads and unloads scenes only through LoadScene and UnloadScene, each given a scene", async () =>
{
    const folder = await sceneProject();
    const click = "OnClick={ Slots.Save, Slots.LoadScene(Scenes.OtherScene), Slots.UnloadScene(Scenes.MenuScene) }";

    try
    {
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        writeFileSync(markup, menuScene.replace("FontSize=20.0", "FontSize=Dictionary.Sizes.Big(2)"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.message),
        [
            "Values in parentheses only go with the slot a signal calls, as in OnClick=Slots.LoadScene(Scenes.MainScene)."
        ]);

        writeFileSync(markup, menuScene
            .replace("    <Slot>void Tick()</Slot>", "    <Slot>void Tick()</Slot>\n    <Slot>void UnloadScene()</Slot>")
            .replace(click, "OnClick={ Slots.Save(Scenes.OtherScene), Slots.LoadScene(\"OtherScene\"), Scenes.OtherScene }"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.message),
        [
            "Every scene has the slot UnloadScene already: name this one differently.",
            "Only LoadScene, UnloadScene, OpenWindow and CloseWindow take values in parentheses: OnClick=Slots.LoadScene(Scenes.MainScene), OnClick=Slots.OpenWindow(Windows.SideWindow).",
            "LoadScene takes the scene it means: Slots.LoadScene(Scenes.MainScene).",
            "A signal loads a scene with Slots.LoadScene(Scenes.OtherScene), and takes one out with Slots.UnloadScene(Scenes.MenuScene)."
        ]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("removes what it generated for a scene that's gone, and nothing it didn't write", async () =>
{
    const folder = await sceneProject();

    try
    {
        await generateProject(folder);
        const handWritten = path.join(folder, "source", "generated", "impl", "Scenes", "Model.cpp");
        writeFileSync(handWritten, "//Written by hand.\n");

        rmSync(path.join(folder, "source", "code", "Scenes", "OtherScene.bechaml"));
        const menu = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        writeFileSync(menu, menuScene.replace("{ Slots.Save, Slots.LoadScene(Scenes.OtherScene), Slots.UnloadScene(Scenes.MenuScene) }", "Slots.Save"));

        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);
        assert.deepEqual(result.removed.map(file => path.basename(file)).sort(), ["OtherScene_p.hpp", "OtherScene_setup.cpp"]);
        assert.ok(!exists(folder, "source/generated/impl/Scenes/OtherScene_setup.cpp"));
        assert.ok(!read(folder, "source/generated/Project.cmake").includes("OtherScene_setup.cpp"), "what goes isn't compiled");
        assert.ok(read(folder, "source/generated/Project.cmake").includes("Model.cpp"), "a file Roux didn't write stays, and is still compiled");
        assert.ok(exists(folder, "source/code/Scenes/OtherScene.hpp"), "the user's class is the user's to remove");
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

const appWindow = [
    "<Window Name=\"AppWindow\" Title=\"App\" Width=1280 Height=720>",
    "    <Background Colors=#102030/>",
    "    <Scene Name=\"MenuScene\" Start/>",
    "    <Scene Name=\"OtherScene\"/>",
    "</Window>",
    ""].join("\n");

//The sceneProject with a window file, named by Project.bechaml as the start window.
async function windowProject(window: string): Promise<string>
{
    const folder = await sceneProject();
    mkdirSync(path.join(folder, "source", "code", "Windows"));
    writeFileSync(path.join(folder, "source", "code", "Windows", "AppWindow.bechaml"), window);
    const project = path.join(folder, "Project.bechaml");
    writeFileSync(project, readFileSync(project, "utf8").replace("<StartWindow>\"\"</StartWindow>", "<StartWindow>\"source/code/Windows/AppWindow.bechaml\"</StartWindow>"));
    return folder;
}

//The project builds for more platforms than Windows, so conditions have some to tell apart
function withPlatforms(folder: string, platforms: readonly string[]): void
{
    const project = path.join(folder, "Project.bechaml");
    writeFileSync(project, readFileSync(project, "utf8").replace(/<Platforms>[^<]*<\/Platforms>/, "<Platforms>{ " + platforms.map(platform => JSON.stringify(platform)).join(", ") + " }</Platforms>"));
}

//The generated file without its #line lines
function readCode(folder: string, relative: string): string
{
    return read(folder, relative).split("\n").filter(line => !line.startsWith("#line")).join("\n");
}

test("gives one name used in branches that never hold together one member and a setup per platform", async () =>
{
    const scene = (androidButton: string) => [
        "<Scene Name=\"MenuScene\">",
        "    <Lasagna Name=\"RootLasagna\" Rows=2 Columns=1>",
        "        <if TargetPlatform not \"Android\">",
        "            <Lasagna Name=\"Controls\" Row=0 Column=0 Rows=1 Columns=1>",
        "                <Button Name=\"OpenButton\" Row=0 Column=0/>",
        "            </Lasagna>",
        "        <else>",
        "            " + androidButton,
        "        <endif>",
        "    </Lasagna>",
        "</Scene>",
        ""].join("\n");

    const folder = await sceneProject();
    withPlatforms(folder, ["Windows", "Android"]);
    const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");

    try
    {
        writeFileSync(markup, scene("<Lasagna Name=\"Footer\" Row=1 Column=0 Rows=1 Columns=1>\n                <Button Name=\"OpenButton\" Row=0 Column=0/>\n            </Lasagna>"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const header = read(folder, "source/generated/impl/Scenes/MenuScene_p.hpp");
        assert.equal(header.split("WidgetReference<RetroFuturaGUI::Button> _openButton").length, 2, "one member");
        assert.equal(header.split("void setupOpenButton(").length, 2, "one setup declared");

        const setup = readCode(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.ok(setup.includes("#if defined(TARGET_PLATFORM_WINDOWS)\nvoid App::MenuScene_p::setupOpenButton(RetroFuturaGUI::Lasagna& controls)\n"), setup);
        assert.ok(setup.includes("#if defined(TARGET_PLATFORM_ANDROID)\nvoid App::MenuScene_p::setupOpenButton(RetroFuturaGUI::Lasagna& footer)\n"), setup);

        writeFileSync(markup, scene("<Label Name=\"OpenButton\" Row=1 Column=0/>"));
        assert.match((await generateProject(folder)).problems[0]?.message ?? "", /Another platform's OpenButton is a Button in a Lasagna/);

        writeFileSync(markup, scene("<Button Name=\"OpenButton\" Row=1 Column=0/>").replace("<else>", "<endif>\n        <if TargetPlatform is Desktop>"));
        assert.match((await generateProject(folder)).problems[0]?.message ?? "", /named OpenButton already, on a platform where both are there/);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("registers a flavor written once per platform, gathers a list setter's items per platform, and warns of a branch holding nowhere", async () =>
{
    const folder = await sceneProject();
    withPlatforms(folder, ["Windows", "Linux", "Android"]);
    const flavors = path.join(folder, "source", "code", "Flavors", "Looks.bechaml");
    const looks = [
        "<Flavors>",
        "    <if TargetPlatform is \"Windows\">",
        "        <Flavor Name=\"Body\">",
        "            <Background CornerRadii={ 4.0, 4.0, 4.0, 4.0 }/>",
        "        </Flavor>",
        "    <else>",
        "        <Flavor Name=\"Body\">",
        "            <Background CornerRadii={ 9.0, 9.0, 9.0, 9.0 }/>",
        "        </Flavor>",
        "    <endif>",
        "    <Flavor Name=\"Cut\">",
        "        <Background>",
        "            <if TargetPlatform is \"Wii\">",
        "                <Glow Width=6.0/>",
        "            <endif>",
        "        </Background>",
        "    </Flavor>",
        "</Flavors>",
        ""].join("\n");
    const background = "<Background Colors={ 1.0, 0.5, 0.0 } CornerRadii={ 4.0, 4.0, 4.0, 4.0 }/>";
    const gaps = "<Background>\n" +
        "                <Gap Edge=\"Top\" Length=80.0/>\n" +
        "                <if ProgrammingLanguage is \"C++\" and TargetPlatform is \"Android\">\n" +
        "                    <Gap Edge=\"Bottom\" Length=10.0/>\n" +
        "                <endif>\n" +
        "            </Background>";

    try
    {
        mkdirSync(path.dirname(flavors), { recursive: true });
        writeFileSync(flavors, looks);
        writeFileSync(path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml"), menuScene.replace(background, gaps));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems.map(problem => problem.severity + " " + problem.line + ": " + problem.message), ["warning 13: This branch holds on none of the project's platforms (Windows, Linux, Android), so what it holds is left out."]);

        const source = readCode(folder, "source/generated/impl/Styles/Looks_flavors.cpp");
        assert.ok(source.includes("        #if defined(TARGET_PLATFORM_WINDOWS)\n        RetroFuturaGUI::Flavor& flavor { RetroFuturaGUI::StylingManager::GetFlavor(\"Body\") };\n        flavor.GetBackground().SetCornerRadii(RetroFuturaGUI::Vector4(4.0f"), source);
        assert.ok(source.includes("        #if !(defined(TARGET_PLATFORM_WINDOWS))\n        RetroFuturaGUI::Flavor& flavor { RetroFuturaGUI::StylingManager::GetFlavor(\"Body\") };\n        flavor.GetBackground().SetCornerRadii(RetroFuturaGUI::Vector4(9.0f"), source);
        assert.ok(!source.includes("GetGlow"), "a branch holding on none of the platforms leaves its part out");

        const setup = readCode(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.ok(/#if defined\(TARGET_PLATFORM_ANDROID\)\n\s+okButton->GetBackground\(\)\.SetGaps\(std::array \{ .*Top.*, .*Bottom.* \}\);\n\s+#else\n\s+okButton->GetBackground\(\)\.SetGaps\(std::array \{ RetroFuturaGUI::BorderGap \{[^}]*Top[^}]* \} \}\);\n\s+#endif/.test(setup), setup);

        writeFileSync(flavors, looks.replace("<else>", "<endif>\n    <if TargetPlatform is Desktop>"));
        assert.deepEqual((await generateProject(folder)).problems.filter(problem => "error" === problem.severity).map(problem => problem.message), ["This file names a flavor Body already, on a platform where both branches hold."]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("lists a window's scene only on the platforms where its condition's branch holds, and reports ExcludeOn", async () =>
{
    const window = appWindow.replace("<Scene Name=\"MenuScene\" Start/>", "<if TargetPlatform not Android and TargetPlatform not \"Nintendo\">\n        <Scene Name=\"MenuScene\" Start/>\n    <endif>");
    const folder = await windowProject(window);
    withPlatforms(folder, ["Windows", "Linux", "Android", "Wii"]);

    try
    {
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const setup = readCode(folder, "source/generated/impl/Windows/AppWindow_setup.cpp");
        const condition = "    #if defined(TARGET_PLATFORM_WINDOWS) || defined(TARGET_PLATFORM_LINUX)\n";
        assert.ok(setup.includes(condition + "    showScene(\"MenuScene\");\n    #endif\n"), setup);
        assert.ok(setup.includes(condition + "    if(\"MenuScene\" == sceneName)\n        return GeneratedScene::Create<MenuScene>(_window.get(), sceneRequest());\n    #endif\n"), "nor built there");
        assert.ok(setup.includes(condition + "    if(\"MenuScene\" == sceneName)\n        return true;\n    #endif\n"), "nor listed there");
        assert.ok(setup.includes("    if(\"OtherScene\" == sceneName)\n        return true;\n"), "the other scene is everywhere");
        assert.ok(setup.includes("#if defined(TARGET_PLATFORM_WINDOWS) || defined(TARGET_PLATFORM_LINUX)\n#include \"MenuScene.hpp\"\n#endif\n#include \"OtherScene.hpp\"\n"), "its header is included only there");

        const removed = [
            "    list(REMOVE_ITEM ROUX_SOURCES",
            "        \"${PROJECT_SOURCE_DIR}/source/code/Scenes/MenuScene.cpp\"",
            "        \"${PROJECT_SOURCE_DIR}/source/generated/impl/Scenes/MenuScene_setup.cpp\"",
            "    )",
            ""].join("\n");
        const projectCMake = read(folder, "source/generated/Project.cmake");
        assert.ok(projectCMake.includes("if(ROUX_PLATFORM STREQUAL \"Android\")\n" + removed + "elseif(ROUX_PLATFORM STREQUAL \"Wii\")\n" + removed + "endif()\n"), projectCMake);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }

    const mistaken = await windowProject(appWindow.replace("<Scene Name=\"OtherScene\"/>", "<Scene Name=\"OtherScene\" ExcludeOn={ \"Android\" }/>"));

    try
    {
        const result = await generateProject(mistaken);
        assert.ok(result.problems.some(problem => problem.message.startsWith("ExcludeOn is replaced by conditions")), JSON.stringify(result.problems));
    }
    finally
    {
        rmSync(mistaken, { recursive: true, force: true });
    }
});

test("converts the pictures a console's scenes name and builds them in, and warns about those it can't show", async () =>
{
    const scene = [
        "<Scene Name=\"MenuScene\">",
        "    <Lasagna Name=\"RootLasagna\" Rows=2 Columns=1>",
        "        <Button Name=\"PlainButton\" Row=0 Column=0><Text Image=Assets.Images.Logo.png/></Button>",
        "        <Button Name=\"TiledButton\" Row=1 Column=0><Text Image=Assets.Images.Tile.png ImageFit=\"Repeat\"/></Button>",
        "        <if TargetPlatform is \"GameCube\">",
        "            <Button Name=\"ConsoleButton\" Row=0 Column=0><Text Image=Assets.Images.Sign.svg/></Button>",
        "        <else>",
        "            <Button Name=\"DesktopButton\" Row=0 Column=0><Text Image=Assets.Images.Desktop.png/></Button>",
        "        <endif>",
        "        <if TargetPlatform is \"GameCube\">",
        "            <Button Name=\"BrokenButton\" Row=1 Column=0><Text Image=Assets.Images.Broken.png/></Button>",
        "        <endif>",
        "    </Lasagna>",
        "</Scene>",
        ""].join("\n");

    const other = [
        "<Scene Name=\"OtherScene\">",
        "    <Lasagna Name=\"RootLasagna\" Rows=1 Columns=1>",
        "        <Button Name=\"OtherButton\" Row=0 Column=0><Text Image=Assets.Images.Other.png/></Button>",
        "    </Lasagna>",
        "</Scene>",
        ""].join("\n");

    const window = appWindow.replace("    <Scene Name=\"OtherScene\"/>", "    <if TargetPlatform not \"GameCube\">\n        <Scene Name=\"OtherScene\"/>\n    <endif>");
    const folder = await windowProject(window);
    const images = path.join(folder, "Assets", "Images");
    const converted = path.join(folder, "source", "generated", "Pictures", "Assets", "Images");

    try
    {
        writeFileSync(path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml"), scene);
        writeFileSync(path.join(folder, "source", "code", "Scenes", "OtherScene.bechaml"), other);
        const project = path.join(folder, "Project.bechaml");
        writeFileSync(project, readFileSync(project, "utf8").replace("<Assets>{ }</Assets>", "<Assets>{ \"Assets\" }</Assets>"));
        mkdirSync(images, { recursive: true });
        writeFileSync(path.join(images, "Logo.png"), testPng(6, 5, x => [x * 40, 0, 0, 255]));
        writeFileSync(path.join(images, "Tile.png"), testPng(24, 16, x => [x, x, x, 255]));

        for (const name of ["Desktop.png", "Other.png", "Broken.png", "Sign.svg"])
            writeFileSync(path.join(images, name), "");

        withPlatforms(folder, ["Windows"]);
        assert.deepEqual((await generateProject(folder)).problems.filter(problem => "error" === problem.severity), []);
        assert.ok(!existsSync(converted), "Windows reads the pictures themselves");

        withPlatforms(folder, ["Windows", "GameCube"]);
        const result = await generateProject(folder);
        assert.deepEqual(result.problems.map(problem => [problem.severity, problem.line, problem.message.split(",")[0]]),
        [
            ["warning", 4, "The GameCube repeats only pictures whose sides are powers of two"],
            ["warning", 6, "The GameCube doesn't show SVGs"],
            ["warning", 11, "Assets/Images/Broken.png can't be converted for the GameCube"]
        ]);
        assert.deepEqual(readdirSync(converted).sort(), ["Logo.png.gx", "Tile.png.gx"], "not what only Windows shows");
        assert.ok(result.written.includes(path.join(converted, "Logo.png.gx")));

        const projectCMake = read(folder, "source/generated/Project.cmake");
        assert.ok(projectCMake.includes("    set(ROUX_EMBEDDED_ASSETS\n        \"${PROJECT_SOURCE_DIR}/source/generated/Pictures/Assets/Images/Logo.png.gx\" \"Assets/Images/Logo.png\"\n        \"${PROJECT_SOURCE_DIR}/source/generated/Pictures/Assets/Images/Tile.png.gx\" \"Assets/Images/Tile.png\"\n    )\n"), projectCMake);

        const setup = readCode(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        const queued = (name: string, kind: string) => "    RetroFuturaGUI::SceneLoader::AddAsset(sceneID, \"Assets/Images/" + name + "\", RetroFuturaGUI::AssetKind::" + kind + ");\n";
        assert.ok(setup.includes(queued("Logo.png", "Texture") + queued("Tile.png", "Texture")), setup);
        assert.ok(setup.includes("#if defined(TARGET_PLATFORM_WINDOWS)\n" + queued("Desktop.png", "Texture") + "#endif\n"), setup);
        assert.ok(!setup.includes(queued("Sign.svg", "Svg")), "only the GameCube names it, which doesn't load it");

        assert.equal(await generateNeed(folder), "unchanged");
        assert.deepEqual((await generateProject(folder)).written, [], "converted once");
        writeFileSync(path.join(images, "Logo.png"), testPng(6, 5, x => [0, x * 40, 0, 255]));
        assert.equal(await generateNeed(folder), "changed", "the picture was painted over");
        assert.deepEqual((await generateProject(folder)).written, [path.join(converted, "Logo.png.gx")]);
        writeFileSync(path.join(images, "Broken.png"), testPng(2, 2, () => [0, 0, 0, 255]));
        assert.equal(await generateNeed(folder), "changed", "the damaged picture was repaired");
        writeFileSync(path.join(images, "Broken.png"), "");
        rmSync(path.join(converted, "Tile.png.gx"));
        assert.equal(await generateNeed(folder), "changed", "a converted picture is gone");

        writeFileSync(path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml"), scene.replace("Image=Assets.Images.Tile.png ImageFit=\"Repeat\"", "Image=Assets.Images.Logo.png"));
        await generateProject(folder);
        assert.deepEqual(readdirSync(converted), ["Logo.png.gx"], "nothing names the tile any more");
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("copies the MP3s a console's scenes name. Warns about other audio and about audio that fills the program", async () =>
{
    const scene = [
        "<Scene Name=\"MenuScene\">",
        "    <Audio Name=\"Music\" File=Assets.Audio.Track.mp3/>",
        "    <Audio Name=\"Jingle\" File=Assets.Audio.Jingle.mp3/>",
        "    <Audio Name=\"Again\" File=Assets.Audio.Track.mp3/>",
        "    <Lasagna Name=\"RootLasagna\" Rows=1 Columns=1/>",
        "</Scene>",
        ""].join("\n");

    const folder = await windowProject(appWindow.replace("    <Scene Name=\"OtherScene\"/>", ""));
    const audio = path.join(folder, "Assets", "Audio");
    const project = path.join(folder, "Project.bechaml");
    const frame = Buffer.concat([Buffer.from([0xFF, 0xFB, 0x90, 0x00]), Buffer.alloc(413)]);
    const generate = async () => (await generateProject(folder)).problems.map(problem => [problem.severity, problem.line, problem.message]);

    try
    {
        writeFileSync(path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml"), scene);
        writeFileSync(project, readFileSync(project, "utf8").replace("<Assets>{ }</Assets>", "<Assets>{ \"Assets\" }</Assets>"));
        mkdirSync(audio, { recursive: true });
        writeFileSync(path.join(audio, "Track.mp3"), Buffer.concat([frame, frame, frame]));
        writeFileSync(path.join(audio, "Jingle.mp3"), Buffer.concat([Buffer.from("RIFF\0\0\0\0WAVE", "latin1"), Buffer.alloc(64)]));
        withPlatforms(folder, ["Windows"]);
        assert.deepEqual(await generate(), [], "Windows plays both");
        withPlatforms(folder, ["Windows", "GameCube"]);
        const warning = ["warning", 3, "Assets/Audio/Jingle.mp3 stays out of the GameCube's app. The GameCube plays only MP3 files so far, and this file holds WAV. Save it as an MP3 to hear it there."];
        const listed = "        \"${PROJECT_SOURCE_DIR}/Assets/Audio/Track.mp3\" \"Assets/Audio/Track.mp3\"\n    )\n";
        assert.deepEqual(await generate(), [warning], "told by its contents, not its name");
        assert.ok(read(folder, "source/generated/Project.cmake").includes("    set(ROUX_EMBEDDED_ASSETS\n" + listed), "once, and as it is");

        //The other file is noticed once it's an MP3
        assert.equal(await generateNeed(folder), "unchanged");
        writeFileSync(path.join(audio, "Jingle.mp3"), Buffer.concat([frame, frame]));
        assert.equal(await generateNeed(folder), "changed");
        assert.deepEqual(await generate(), []);

        //In the program it takes memory beside the app it doesn't
        writeFileSync(path.join(audio, "Track.mp3"), Buffer.concat([frame, frame, Buffer.alloc(7 * 1024 * 1024)]));
        assert.deepEqual(await generate(), [["warning", 4, "The GameCube's audio takes 7.0 MB of its memory, which holds the whole program too. Beside the app (<AssetPlace>), audio is read a little at a time instead."]]);
        writeFileSync(project, readFileSync(project, "utf8").replace("</Platforms>\n", "</Platforms>\n    <GameCube>\n        <Language Name=\"C++\" Standard=\"23\"/>\n        <Compiler>\"devkitPPC\"</Compiler>\n        <AssetPlace>\"BesideApp\"</AssetPlace>\n        <ExtraAssets>{ \"Assets/Audio\" }</ExtraAssets>\n    </GameCube>\n"));
        assert.deepEqual(await generate(), [], "<ExtraAssets> may list them too");
        const jingle = "        \"${PROJECT_SOURCE_DIR}/Assets/Audio/Jingle.mp3\" \"Assets/Audio/Jingle.mp3\"\n";
        assert.ok(read(folder, "source/generated/Project.cmake").includes("    set(ROUX_BESIDE_ASSETS\n" + listed.replace("    )\n", jingle + "    )\n")), "as the scene names them");
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("lists the files beside a console's app in the order they lie on its disc", async () =>
{
    const scene = (name: string, lines: string) => "<Scene Name=\"" + name + "\">\n" + lines + "    <Lasagna Name=\"RootLasagna\" Rows=1 Columns=1/>\n</Scene>\n";
    const audio = (name: string) => "    <Audio Name=\"" + name + "\" File=Assets.Audio." + name + ".mp3/>\n";
    const folder = await windowProject(appWindow);
    const project = path.join(folder, "Project.bechaml");
    const block = (layout: string) => "    <GameCube>\n        <Language Name=\"C++\" Standard=\"23\"/>\n        <Compiler>\"devkitPPC\"</Compiler>\n        <Output>\"DiscImage\"</Output>\n        <ExtraAssets>{ \"Assets/Levels\" }</ExtraAssets>\n        <Disc Game=\"q9\" Region=\"E\" Publisher=\"my\">" + layout + "</Disc>\n    </GameCube>\n";
    const order = () => [...(/set\(ROUX_BESIDE_ASSETS\n([^)]*)\)/.exec(read(folder, "source/generated/Project.cmake"))?.[1] ?? "").matchAll(/"Assets\/[^/]*\/([^"]*)"$/gm)].map(match => match[1]);

    try
    {
        for (const [name, contents] of [["Levels/A.txt", "a"], ["Levels/B.txt", "b"], ...["Menu", "Both", "Other"].map(track => ["Audio/" + track + ".mp3", Buffer.concat([Buffer.from([0xFF, 0xFB, 0x90, 0x00]), Buffer.alloc(413), Buffer.from([0xFF, 0xFB, 0x90, 0x00]), Buffer.alloc(413)])] as const)] as const)
        {
            mkdirSync(path.dirname(path.join(folder, "Assets", name)), { recursive: true });
            writeFileSync(path.join(folder, "Assets", name), contents);
        }

        writeFileSync(path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml"), scene("MenuScene", audio("Both") + audio("Menu")));
        writeFileSync(path.join(folder, "source", "code", "Scenes", "OtherScene.bechaml"), scene("OtherScene", audio("Other") + audio("Both")));
        withPlatforms(folder, ["GameCube"]);
        const plain = readFileSync(project, "utf8").replace("<Assets>{ }</Assets>", "<Assets>{ \"Assets\" }</Assets>");
        const generate = async (layout: string) =>
        {
            writeFileSync(project, plain.replace("</Platforms>\n", "</Platforms>\n" + block(layout)));
            return (await generateProject(folder)).problems.filter(problem => !/picture|banner/i.test(problem.message)).map(problem => [problem.severity, problem.line, problem.message]);
        };

        assert.deepEqual(await generate(""), []);
        assert.deepEqual(order(), ["A.txt", "B.txt", "Other.mp3", "Menu.mp3", "Both.mp3"]);
        assert.deepEqual(await generate("<Layout Edge=\"Outer\">{ \"Assets/Levels/A.txt\", \"Assets/Audio/Menu.mp3\" }</Layout>"), []);
        assert.deepEqual(order(), ["B.txt", "Other.mp3", "Both.mp3", "Menu.mp3", "A.txt"]);

        //One that's there but on no disc only warns. One that isn't there stops Generate
        writeFileSync(path.join(folder, "Assets", "Unused.txt"), "");
        const line = plain.slice(0, plain.indexOf("</Platforms>\n")).split("\n").length + 6;
        assert.deepEqual(await generate("<Layout>{ \"Assets/Unused.txt\" }</Layout>"), [["warning", line, "Assets/Unused.txt isn't on the disc: no scene shown there names it, and <ExtraAssets> doesn't list it."]]);
        assert.deepEqual(await generate("<Layout>{ \"Assets/Gone.txt\" }</Layout>"), [["error", line, "There's no Assets/Gone.txt in the project."]]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("converts the models a console's scenes name with their pictures, and warns about what they lose there", async () =>
{
    const scene = [
        "<Scene Name=\"MenuScene\">",
        "    <Lasagna Name=\"RootLasagna\" Rows=2 Columns=2>",
        "        <Model Name=\"Box\" Row=0 Column=0 ModelPath=Assets.Models.Box.obj>",
        "            <if TargetPlatform not \"GameCube\">",
        "                <Wireframe Shown/>",
        "            <endif>",
        "        </Model>",
        "        <Model Name=\"Tape\" Row=0 Column=1 ModelPath=Assets.Models.Tape.obj>",
        "            <Wireframe Shown/>",
        "        </Model>",
        "        <Model Name=\"Robot\" Row=1 Column=0 ModelPath=Assets.Models.Robot.fbx/>",
        "        <Model Name=\"Empty\" Row=1 Column=1 ModelPath=Assets.Models.Empty.obj/>",
        "    </Lasagna>",
        "</Scene>",
        ""].join("\n");

    const folder = await windowProject(appWindow);
    const models = path.join(folder, "Assets", "Models");
    const converted = path.join(folder, "source", "generated", "Models", "Assets", "Models");
    const shape = "v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nusemtl Wood\nf 1/1 2/1 3/1\n";

    try
    {
        writeFileSync(path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml"), scene);
        const project = path.join(folder, "Project.bechaml");
        writeFileSync(project, readFileSync(project, "utf8").replace("<Assets>{ }</Assets>", "<Assets>{ \"Assets\" }</Assets>"));
        mkdirSync(models, { recursive: true });
        writeFileSync(path.join(models, "Box.obj"), "mtllib Box.mtl\n" + shape);
        writeFileSync(path.join(models, "Box.mtl"), "newmtl Wood\nmap_Kd wood.png\n");
        writeFileSync(path.join(models, "wood.png"), testPng(6, 5, x => [x * 40, 0, 0, 255]));
        writeFileSync(path.join(models, "Tape.obj"), "mtllib Tape.mtl\n" + shape);
        writeFileSync(path.join(models, "Tape.mtl"), "newmtl Wood\nmap_Kd lost.png\n");
        writeFileSync(path.join(models, "Robot.fbx"), "");
        writeFileSync(path.join(models, "Empty.obj"), "");

        withPlatforms(folder, ["Windows"]);
        assert.deepEqual((await generateProject(folder, undefined, standInConverter)).problems.filter(problem => "error" === problem.severity), []);
        assert.ok(!existsSync(converted), "Windows reads the models themselves");

        withPlatforms(folder, ["Windows", "GameCube"]);
        const result = await generateProject(folder, undefined, standInConverter);
        assert.deepEqual(result.problems.map(problem => [problem.severity, problem.line, problem.message.split(",")[0]]),
        [
            ["warning", 8, "The picture lost.png of Assets/Models/Tape.obj is missing. Its meshes show their material's color there."],
            ["warning", 8, "The GameCube doesn't draw a model's wireframe yet"],
            ["warning", 11, "Only OBJ models are converted for the GameCube so far"],
            ["warning", 12, "Assets/Models/Empty.obj can't be converted for the GameCube"]
        ]);
        assert.deepEqual(readdirSync(converted).sort(), ["Box.obj.plgn", "Tape.obj.plgn", "wood.png.gx"]);

        const projectCMake = read(folder, "source/generated/Project.cmake");
        const embedded = (file: string, name: string) => "        \"${PROJECT_SOURCE_DIR}/source/generated/Models/Assets/Models/" + file + "\" \"Assets/Models/" + name + "\"\n";
        assert.ok(projectCMake.includes("    set(ROUX_EMBEDDED_ASSETS\n" + embedded("Box.obj.plgn", "Box.obj") + embedded("Tape.obj.plgn", "Tape.obj") + embedded("wood.png.gx", "wood.png.model") + "    )\n"), projectCMake);

        assert.equal(await generateNeed(folder), "unchanged");
        assert.deepEqual((await generateProject(folder, undefined, standInConverter)).written, [], "converted once");
        writeFileSync(path.join(models, "Box.mtl"), "newmtl Wood\nKd 1 0 0\n");
        assert.equal(await generateNeed(folder), "changed", "the model's materials are part of it");
        assert.deepEqual((await generateProject(folder, undefined, standInConverter)).written.filter(file => file.startsWith(converted)), [path.join(converted, "Box.obj.plgn")]);
        assert.deepEqual(readdirSync(converted).sort(), ["Box.obj.plgn", "Tape.obj.plgn"], "nothing shows the wood any more");

        assert.equal(await generateNeed(folder), "unchanged");
        writeFileSync(path.join(models, "lost.png"), testPng(4, 4, () => [0, 0, 0, 255]));
        assert.equal(await generateNeed(folder), "changed", "the missing picture was added");
        await generateProject(folder, undefined, standInConverter);
        assert.equal(await generateNeed(folder), "unchanged");
        writeFileSync(path.join(models, "Empty.obj"), shape);
        assert.equal(await generateNeed(folder), "changed", "the model without triangles got some");
        await generateProject(folder, undefined, standInConverter);

        mkdirSync(path.join(folder, "RetroFuturaGUI", "Polygonomicon", "Source"), { recursive: true });
        writeFileSync(path.join(folder, "RetroFuturaGUI", "Polygonomicon", "CMakeLists.txt"), "");
        writeFileSync(path.join(folder, "RetroFuturaGUI", "Polygonomicon", "Source", "Main.cpp"), "");
        assert.equal(await generateNeed(folder), "changed", "another version of Polygonomicon writes other files");
        await generateProject(folder, undefined, standInConverter);
        assert.equal(await generateNeed(folder), "unchanged");

        const without = await generateProject(folder);
        assert.equal(without.problems.filter(problem => problem.message.includes("shows no models for now")).length, 1);
        assert.deepEqual(readdirSync(converted), []);
        assert.equal(await generateNeed(folder), "changed", "Generate tries again");
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("adds a bitmap platform's baked fonts at the start, those in the encoding of its text only", async () =>
{
    const folder = await windowProject(appWindow);
    const settings = path.join(folder, "App", "App.bechaml");
    const bitmaps = path.join(folder, "Resources", "Fonts", "Bitmap");
    const table = (name: string, encoding: string) => ["FontCartographer 1", "Name " + name, "Size 16", "Encoding " + encoding, "Format I4", "Pages 1", "Page 0 64 64 " + name + "_0.i4", "Glyphs 0", ""].join("\n");
    const start = () => read(folder, "source/generated/impl/Start.cpp");

    try
    {
        for (const [name, encoding] of [["Title", "ShiftJIS-CP932"], ["Latin", "ASCII"]] as const)
        {
            mkdirSync(path.join(bitmaps, name), { recursive: true });
            writeFileSync(path.join(bitmaps, name, name + ".txt"), table(name, encoding));
        }

        const project = path.join(folder, "Project.bechaml");
        writeFileSync(project, readFileSync(project, "utf8").replace("<Assets>{ }</Assets>", "<Assets>{ \"Resources\" }</Assets>"));
        assert.deepEqual((await generateProject(folder)).problems, []);
        assert.ok(!start().includes("AddFontFile"), "Windows has font files");

        withPlatforms(folder, ["Windows", "GameCube"]);
        assert.deepEqual((await generateProject(folder)).problems, []);
        const added = (name: string) => "    RetroFuturaGUI::FontManager::Init();\n#if defined(TARGET_PLATFORM_GAMECUBE)\n    RetroFuturaGUI::FontManager::AddFontFile(\"Assets/Fonts/Bitmap/" + name + "/" + name + ".txt\");\n#endif\n";
        assert.ok(start().includes(added("Latin")), "ASCII, as App Settings name no encoding");
        const projectCMake = read(folder, "source/generated/Project.cmake");
        assert.ok(projectCMake.includes("if(ROUX_PLATFORM STREQUAL \"GameCube\")\n    set(ROUX_EMBEDDED_ASSETS\n        \"${PROJECT_SOURCE_DIR}/Resources/Fonts/Bitmap/Latin\" \"Assets/Fonts/Bitmap/Latin\"\n    )\nendif()\n"), projectCMake);
        assert.equal(await generateNeed(folder), "unchanged");

        mkdirSync(path.dirname(settings), { recursive: true });
        writeFileSync(settings, "<AppSettings>\n    <GameCube>\n        <Encoding>\"ShiftJIS-CP932\"</Encoding>\n    </GameCube>\n</AppSettings>\n");
        assert.equal(await generateNeed(folder), "changed", "the encoding decides which fonts are added");
        assert.deepEqual((await generateProject(folder)).problems, []);
        assert.ok(start().includes(added("Title")), start());

        rmSync(path.join(bitmaps, "Title"), { recursive: true });
        assert.equal(await generateNeed(folder), "changed", "a font is gone");
        await generateProject(folder);
        assert.ok(!start().includes("AddFontFile"));
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("builds a scene's widgets and parts where their branches hold, and moves a widget per platform with <@Name>", async () =>
{
    const scene = [
        "<Scene Name=\"MenuScene\">",
        "    <Lasagna Name=\"RootLasagna\" Rows=2 Columns=2>",
        "        <if TargetPlatform not \"Android\">",
        "            <Button Name=\"Side\" Row=0 Column=0/>",
        "        <endif>",
        "        <Button Name=\"OkButton\" Row=1 Column=0>",
        "            <if TargetPlatform is Desktop>",
        "                <Text String=\"Quit\"/>",
        "            <else>",
        "                <Text String=\"Back\"/>",
        "            <endif>",
        "        </Button>",
        "    </Lasagna>",
        "    <if TargetPlatform is \"Android\">",
        "        <@OkButton Column=1 Enabled=False/>",
        "        <@RootLasagna Rows=3/>",
        "    <elseif TargetPlatform is \"Wii\">",
        "        <@OkButton Row=0/>",
        "    <endif>",
        "</Scene>",
        ""].join("\n");

    const folder = await sceneProject();
    withPlatforms(folder, ["Windows", "Linux", "Android", "Wii"]);
    writeFileSync(path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml"), scene);

    try
    {
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const setup = readCode(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.ok(setup.includes("    #if !(defined(TARGET_PLATFORM_ANDROID))\n    setupSide(*rootLasagna);\n    #endif\n"), setup);
        assert.ok(setup.includes("    #if defined(TARGET_PLATFORM_WINDOWS) || defined(TARGET_PLATFORM_LINUX)\n    okButton->GetText().SetString(\"Quit\""), "the desktop's text");
        assert.ok(setup.includes("    #if defined(TARGET_PLATFORM_ANDROID) || defined(TARGET_PLATFORM_WII)\n    okButton->GetText().SetString(\"Back\""), "everyone else's");
        assert.ok(/#if defined\(TARGET_PLATFORM_ANDROID\)\n\s+_scene->SetLasagnaAxis\(.*3.*\n\s+#else\n\s+_scene->SetLasagnaAxis\(/.test(setup), "the root Lasagna's rows per platform");

        const placed = /    #if defined\(TARGET_PLATFORM_ANDROID\)\n    _okButton = rootLasagna\.AddWidget<RetroFuturaGUI::Button>\("OkButton", RetroFuturaGUI::CellPlacement \{ (.*) \}\);\n    #elif defined\(TARGET_PLATFORM_WII\)\n    _okButton = .*\{ (.*) \}\);\n    #else\n    _okButton = .*\{ (.*) \}\);\n    #endif\n/.exec(setup);
        assert.ok(placed, setup);
        assert.match(placed[1] ?? "", /_Row = 1, ._Column = 1/);
        assert.match(placed[2] ?? "", /_Row = 0, ._Column = 0/);
        assert.match(placed[3] ?? "", /_Row = 1, ._Column = 0/);
        assert.ok(/    #if defined\(TARGET_PLATFORM_ANDROID\)\n    okButton->SetEnabled\(false.*\n    #endif\n/.test(setup), "a value that isn't the placement is set after the widget's own");
        assert.ok(!/SetColumn|SetRow\(/.test(setup), "the placement isn't set again as a value");
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("generates a window that builds the scenes it lists and swaps them, and the start function that opens it", async () =>
{
    const folder = await windowProject(appWindow);

    try
    {
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const setup = read(folder, "source/generated/impl/Windows/AppWindow_setup.cpp");
        assert.ok(setup.includes("#include \"MenuScene.hpp\"\n#include \"OtherScene.hpp\"\n"));
        assert.ok(setup.includes("    _window = std::make_unique<RetroFuturaGUI::Window>(\"AppWindow\", 1280, 720);\n"));
        assert.ok(setup.includes("    _window->SetWindowTitle(\"App\");\n"));
        assert.ok(setup.includes("_window->GetBackground().SetColors(std::array { RetroFuturaGUI::Vector4(0.062745f, 0.12549f, 0.188235f, 1.0f) }, RetroFuturaGUI::ColorState::Enabled);"));
        assert.ok(setup.includes("    showScene(\"MenuScene\");\n"), "a Start scene is shown from the beginning");
        assert.ok(!setup.includes("showScene(\"OtherScene\")"), "the others wait until they're loaded");
        assert.ok(setup.includes("    if(\"OtherScene\" == sceneName)\n"));
        assert.ok(setup.includes("        return GeneratedScene::Create<OtherScene>(_window.get(), sceneRequest());\n"));
        assert.ok(setup.includes("    return \"MenuScene\" == sceneName || \"OtherScene\" == sceneName;\n"));

        assert.ok(read(folder, "source/generated/impl/Windows/AppWindow_p.hpp").includes("    class AppWindow_p : public GeneratedWindow\n"));
        assert.ok(read(folder, "source/code/Windows/AppWindow.hpp").includes("    class AppWindow final : public AppWindow_p\n    {\n    public:\n        AppWindow() = default;\n"));
        assert.ok(read(folder, "source/generated/impl/Windows/GeneratedWindow.cpp").includes("        _window->AddScene(scene->GetScene());\n        _scenes.push_back(std::move(scene));\n    }\n}"), "a scene that's loaded goes after the ones shown");
        assert.ok(setup.includes("    if(\"MenuScene\" == sceneName)\n"), "the window queues a scene's files by its name");
        assert.ok(setup.includes("        MenuScene::QueueAssets();\n"));
        assert.ok(setup.includes("    else if(\"OtherScene\" == sceneName)\n"));

        const base = read(folder, "source/generated/impl/Windows/GeneratedWindow.cpp");
        assert.ok(base.includes("        if(!areAssetsLoaded(pending._SceneName))\n        {\n            _pendingScenes.push_back(std::move(pending));\n            continue;\n        }\n"), "a scene asked for waits until its files are loaded");
        assert.ok(base.includes("    _pendingScenes.push_back(PendingScene { ._Change = change, ._SceneName = std::string(sceneName) });\n    queueAssets(sceneName);\n"), "its files are queued when it's asked for");
        assert.ok(base.includes("    queueAssets(sceneName);\n    std::unique_ptr<GeneratedScene> scene { createScene(sceneName) };\n"), "a start scene's files are queued before it's built");

        const start = read(folder, "source/generated/impl/Start.cpp");
        assert.ok(start.includes("#include \"AppWindow.hpp\"\n"));
        assert.ok(start.includes("windows.push_back(GeneratedWindow::Create<AppWindow>());"));
        assert.ok(read(folder, "source/generated/Project.cmake").includes("\"${PROJECT_SOURCE_DIR}/source/generated/impl/Start.cpp\""));
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("reports a window that misses a scene its scenes load, and a start window that isn't one", async () =>
{
    const folder = await windowProject(appWindow.replace("    <Scene Name=\"OtherScene\"/>\n", "    <Scene Name=\"Elsewhere\"/>\n"));

    try
    {
        const project = path.join(folder, "Project.bechaml");
        writeFileSync(project, readFileSync(project, "utf8").replace("AppWindow.bechaml", "Missing.bechaml"));
        const messages = (await generateProject(folder)).problems.map(problem => path.basename(problem.file) + ":" + problem.line + " " + problem.message);

        assert.deepEqual(messages,
        [
            "AppWindow.bechaml:4 No scene is named Elsewhere.",
            "AppWindow.bechaml:3 MenuScene loads OtherScene, which AppWindow doesn't list.",
            "Project.bechaml:" + (readFileSync(project, "utf8").split("\n").findIndex(line => line.includes("<StartWindow>")) + 1) + " <StartWindow> names source/code/Windows/Missing.bechaml, which isn't a window file that could be generated."
        ]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

const sideWindow = [
    "<Window Name=\"SideWindow\" Title=\"Side\" Width=400 Height=300>",
    "    <Scene Name=\"OtherScene\" Start/>",
    "</Window>",
    ""].join("\n");

test("opens and closes another window file's window from a scene's signal, by its name, and builds it by that name", async () =>
{
    const click = "OnClick={ Slots.Save, Slots.LoadScene(Scenes.OtherScene), Slots.UnloadScene(Scenes.MenuScene) }";
    const folder = await windowProject(appWindow.replace("    <Scene Name=\"OtherScene\"/>\n", ""));

    try
    {
        writeFileSync(path.join(folder, "source", "code", "Windows", "SideWindow.bechaml"), sideWindow);
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        writeFileSync(markup, menuScene.replace(click, "OnClick={ Slots.OpenWindow(Windows.SideWindow), Slots.CloseWindow(Windows.SideWindow) }"));

        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.ok(setup.includes("OpenWindow(\"SideWindow\")"), "the scene asks for the window by its name");
        assert.ok(setup.includes("CloseWindow(\"SideWindow\")"));

        const scene = read(folder, "source/generated/impl/Scenes/GeneratedScene.hpp");
        assert.ok(scene.includes("        void OpenWindow(std::string_view windowName) const;\n"));
        assert.ok(scene.includes("        RetroFuturaGUI::Window* GetOpenWindow(std::string_view windowName) const;\n"));

        const base = read(folder, "source/generated/impl/Windows/GeneratedWindow.cpp");
        assert.ok(base.includes("#include \"AppWindow.hpp\"\n#include \"SideWindow.hpp\"\n"), "every window file's window can be built");
        assert.ok(base.includes("    if(\"SideWindow\" == windowName)\n        return Create<SideWindow>();\n"));
        assert.ok(base.includes("    applyWindowRequests(windows);\n"), "the requests are applied between frames");
        assert.ok(read(folder, "source/generated/impl/Windows/GeneratedWindow.hpp").includes("            _openWindows.push_back(&generated);\n"), "a window built is found by its name");

        writeFileSync(markup, menuScene.replace(click, "OnClick={ Slots.OpenWindow(Windows.Nowhere), Slots.OpenWindow(Scenes.OtherScene), Windows.SideWindow }"));
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.message),
        [
            "No window is named Nowhere.",
            "OpenWindow takes the window it means: Slots.OpenWindow(Windows.SideWindow).",
            "A signal opens a window with Slots.OpenWindow(Windows.SideWindow), and closes it with Slots.CloseWindow(Windows.SideWindow)."
        ]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

function exists(folder: string, relative: string): boolean
{
    try
    {
        readFileSync(path.join(folder, ...relative.split("/")));
        return true;
    }
    catch
    {
        return false;
    }
}

const fileScene = [
    "<Scene Name=\"FileScene\">",
    "    <Lasagna Rows=1 Columns=1>",
    "        <Button Name=\"Patterned\" Row=0 Column=0>",
    "            <Text Image=RetroFuturaGUI.Images.Pattern.png/>",
    "            <Background Image=\"Images/Logo.png\"/>",
    "        </Button>",
    "        <Button Name=\"Logo\" Row=0 Column=0>",
    "            <Background Image=Assets.Images.Logo.png/>",
    "        </Button>",
    "    </Lasagna>",
    "</Scene>",
    ""].join("\n");

test("finds the files the markup names, by reference or by a path in an asset folder, and queues them for the scene", async () =>
{
    const folder = await sceneProject();
    const projectFile = path.join(folder, "Project.bechaml");
    const sceneFile = path.join(folder, "source", "code", "Scenes", "FileScene.bechaml");

    try
    {
        writeFileSync(projectFile, readFileSync(projectFile, "utf8").replace("<Assets>{ }</Assets>", "<Assets>{ \"Assets\" }</Assets>"));
        mkdirSync(path.join(folder, "Assets", "Images"), { recursive: true });
        writeFileSync(path.join(folder, "Assets", "Images", "Logo.png"), "");
        mkdirSync(path.join(folder, "RetroFuturaGUI", "Resources", "Images"), { recursive: true });
        writeFileSync(path.join(folder, "RetroFuturaGUI", "Resources", "Images", "Pattern.png"), "");
        writeFileSync(sceneFile, fileScene);

        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const setup = read(folder, "source/generated/impl/Scenes/FileScene_setup.cpp");
        assert.ok(setup.includes("patterned->GetText().SetImage(\"Resources/Images/Pattern.png\");"), "RetroFuturaGUI's Resources are copied to Resources/");
        assert.ok(setup.includes("patterned->GetBackground().SetImage(\"Assets/Images/Logo.png\");"), "a path is looked up in the project's asset folders, which are copied to Assets/");
        assert.ok(setup.includes("logo->GetBackground().SetImage(\"Assets/Images/Logo.png\");"));
        assert.ok(setup.includes([
            "void App::FileScene_p::QueueAssets()",
            "{",
            "    const u32 sceneID { RetroFuturaGUI::SceneLoader::GetSceneID(\"FileScene\") };",
            "    RetroFuturaGUI::SceneLoader::AddAsset(sceneID, \"Resources/Images/Pattern.png\", RetroFuturaGUI::AssetKind::Texture);",
            "    RetroFuturaGUI::SceneLoader::AddAsset(sceneID, \"Assets/Images/Logo.png\", RetroFuturaGUI::AssetKind::Texture);",
            "}"].join("\n")), "each file is queued once");
        assert.ok(read(folder, "source/generated/impl/Scenes/FileScene_p.hpp").includes("        static void QueueAssets();\n"));
        assert.ok(read(folder, "source/generated/impl/Scenes/OtherScene_setup.cpp").includes("void App::OtherScene_p::QueueAssets()\n{\n}\n"), "a scene naming no file queues nothing");

        writeFileSync(sceneFile, fileScene
            .replace("RetroFuturaGUI.Images.Pattern.png", "RetroFuturaGUI.Images.Missing.png")
            .replace("\"Images/Logo.png\"", "\"../Logo.png\"")
            .replace("Assets.Images.Logo.png", "Dictionary.Images.Logo"));

        const problems = (await generateProject(folder)).problems.map(problem => problem.line + ": " + problem.message);
        assert.deepEqual(problems,
        [
            "4: RetroFuturaGUI's Resources have no Images/Missing.png.",
            "5: A file's path stays inside an asset folder, such as \"Images/Logo.svg\".",
            "8: A file is named Assets.<folders>.<name>.<extension> or RetroFuturaGUI.<folders>.<name>.<extension>, such as Assets.Images.Logo.svg."
        ]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("sets a model's meshes by name with <@Name>, quoted where the name isn't a markup name, and reaches them from signals and members", async () =>
{
    const folder = await sceneProject();

    try
    {
        mkdirSync(path.join(folder, "RetroFuturaGUI", "Resources", "Models"), { recursive: true });
        writeFileSync(path.join(folder, "RetroFuturaGUI", "Resources", "Models", "Box.obj"), "o Lid\nv 0 0 0\no Base\nv 1 1 1\ng Cube.001\nv 2 2 2\n");
        const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
        const model = [
            "        <Model Name=\"Box\" Row=0 Column=1 ModelPath=RetroFuturaGUI.Models.Box.obj>",
            "            <@Lid MotionsStopped Shown=False OnClick=Slots.Save>",
            "                <RotateZ From=0.0 To=360.0 Speed=90.0/>",
            "                <RotateZ:Hover From=0.0 To=10.0 Speed=20.0/>",
            "                <Wireframe Colors={ 1.0, 0.0, 0.0 }/>",
            "            </@Lid>",
            "            <@\"Cube.001\" Position={ 0.0, 1.0, 0.0 }/>",
            "        </Model>",
            "        <Button Name=\"Starter\" Row=1 Column=0 OnClick={ @Box.Lid.StartMotions, @Box.\"Cube.001\".StopMotions }/>"
        ].join("\n");
        writeFileSync(markup, menuScene.replace("    </Lasagna>", model + "\n    </Lasagna>"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const header = read(folder, "source/generated/impl/Scenes/MenuScene_p.hpp");
        assert.match(header, /RetroFuturaGUI::ModelMeshReference _boxLid \{ nullptr \};/);
        assert.match(header, /RetroFuturaGUI::ModelMeshReference _boxCube001 \{ nullptr \};/);
        assert.match(header, /void setupBoxLid\(\);/);
        assert.match(header, /#include "Widgets\/Parts\/ModelMesh.hpp"|#include "ModelMesh.hpp"/);

        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.match(setup, /box->LoadModel\("Resources\/Models\/Box.obj"\);[\s\S]*setupBoxLid\(\);[\s\S]*setupBoxCube001\(\);/);
        assert.match(setup, /_boxLid = box->GetMesh\("Lid"\);/);
        assert.match(setup, /_boxCube001 = box->GetMesh\("Cube.001"\);/);
        assert.match(setup, /boxLid->SetMotionsStopped\(true\);/);
        assert.match(setup, /boxLid->Show\(false\);/);
        assert.match(setup, /boxLid->Connect_OnClick\(/);
        assert.match(setup, /boxLid->RotateZ\(RetroFuturaGUI::MotionRun \{ ._From = 0.0f, ._To = 360.0f, ._Speed = 90.0f/);
        assert.match(setup, /boxLid->RotateZ\(RetroFuturaGUI::MotionRun \{[^}]*\}, RetroFuturaGUI::ColorState::Hover\);/);
        assert.match(setup, /boxLid->GetWireframe\(\)\.SetColors\(/);
        assert.match(setup, /boxCube001->SetPosition\(RetroFuturaGUI::Vector3\(0.0f, 1.0f, 0.0f\)\);/);
        assert.match(setup, /if\(!_boxLid\) return; _boxLid->StartMotions\(\);/);
        assert.match(setup, /if\(!_boxCube001\) return; _boxCube001->StopMotions\(\);/);

        writeFileSync(markup, menuScene.replace("    </Lasagna>", [
            "        <Model Name=\"Box\" Row=0 Column=1 ModelPath=RetroFuturaGUI.Models.Box.obj>",
            "            <@Nope/>",
            "            <@Lid>",
            "                <Text String=\"No\"/>",
            "            </@Lid>",
            "        </Model>",
            "        <Button Name=\"Starter\" Row=1 Column=0 OnClick={ @Box.Base.StartMotions, @Box.Lid.Fly }/>",
            "    </Lasagna>"].join("\n")));
        const messages = (await generateProject(folder)).problems.map(problem => problem.message);
        assert.deepEqual(messages,
        [
            "The model's file has no mesh named Nope: Lid, Base, Cube.001.",
            "Text isn't a part or a motion of a mesh: Wireframe, RotateX/Y/Z, MoveX/Y/Z, ScaleX/Y/Z.",
            "Box's mesh Base isn't set in the markup: add <@Base/> inside <Model Name=\"Box\">.",
            "A mesh has no function Fly: StartMotions, StopMotions."
        ]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("lets an Aesthetic's entries borrow flavors and style the window naming it, and keeps a flavor from borrowing", async () =>
{
    const folder = await sceneProject();
    const flavors = path.join(folder, "source", "code", "Flavors", "Looks.bechaml");
    const aesthetic = path.join(folder, "source", "code", "Aesthetics", "Sleek.bechaml");

    try
    {
        mkdirSync(path.dirname(flavors), { recursive: true });
        mkdirSync(path.dirname(aesthetic), { recursive: true });
        writeFileSync(flavors, "<Flavors>\n    <Flavor Name=\"Metal\">\n        <Background Colors:Hover=#FF0000/>\n    </Flavor>\n    <Flavor Name=\"Glass\"/>\n</Flavors>\n");
        writeFileSync(aesthetic, [
            "<Aesthetic Name=\"Sleek\">",
            "    <Button Flavors={ Flavors.Metal, Flavors.Glass }>",
            "        <Background Colors=#00FF00/>",
            "    </Button>",
            "    <AnyWidget Flavors=Flavors.Glass/>",
            "    <Window>",
            "        <Background Colors=#0000FF/>",
            "    </Window>",
            "</Aesthetic>",
            ""].join("\n"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const source = read(folder, "source/generated/impl/Styles/Sleek_aesthetic.cpp");
        const metal = source.indexOf("        flavor.AddFlavor(\"Metal\");\n");
        assert.ok(-1 !== metal && metal < source.indexOf("        flavor.AddFlavor(\"Glass\");\n"), "borrowed in their order");
        assert.ok(source.includes("GetAesthetic(\"Sleek\").GetAnyWidget() };\n"));
        assert.ok(source.includes("RetroFuturaGUI::Flavor& flavor { RetroFuturaGUI::StylingManager::GetAesthetic(\"Sleek\").GetEntry(RetroFuturaGUI::WidgetTypeID::Window) };"), "<Window> styles the window naming the Aesthetic");
        assert.ok(read(folder, "source/generated/impl/Styles/Styles.cpp").includes("    RegisterFlavorsLooks();\n    RegisterAestheticSleek();\n"), "the flavors go first, so the entries can be checked against them");

        writeFileSync(flavors, "<Flavors>\n    <Flavor Name=\"Metal\" Flavors={ Flavors.Glass }/>\n    <Flavor Name=\"Glass\"/>\n</Flavors>\n");
        writeFileSync(aesthetic, "<Aesthetic Name=\"Sleek\">\n    <Button Flavors={ Flavors.Chrome, Flavors.Default }/>\n</Aesthetic>\n");
        assert.deepEqual((await generateProject(folder)).problems.map(problem => problem.message).sort(),
        [
            "A flavor doesn't borrow other flavors; an Aesthetic's entries do.",
            "Every widget has Flavors.Default already, after its own flavors.",
            "No flavor is named Chrome: Metal, Glass."
        ].sort());
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("generates RetroFuturaGUI's own flavors and Aesthetics into the project, never the library, registers them in Start before the project's, and checks names against them", async () =>
{
    const folder = await windowProject(appWindow.replace("<Window Name=\"AppWindow\"", "<Window Name=\"AppWindow\" Aesthetic=Aesthetics.Neon"));
    const library = path.join(folder, "RetroFuturaGUI");
    const libraryFlavors = path.join(library, "source", "Flavors", "Neon.bechaml");
    const libraryAesthetic = path.join(library, "source", "Aesthetics", "Neon.bechaml");
    const libraryGlow = path.join(library, "source", "Flavors", "Glow.bechaml");
    const libraryFiles = () => readdirSync(library, { recursive: true }).map(file => String(file).split(path.sep).join("/")).sort();

    try
    {
        mkdirSync(path.dirname(libraryFlavors), { recursive: true });
        mkdirSync(path.dirname(libraryAesthetic), { recursive: true });
        writeFileSync(libraryFlavors, "<Flavors>\n    <Flavor Name=\"NeonFrame\">\n        <Background Colors=#22F0FF/>\n    </Flavor>\n    <Flavor Name=\"Frame\"/>\n</Flavors>\n");
        writeFileSync(libraryAesthetic, "<Aesthetic Name=\"Neon\">\n    <Button Flavors={ Flavors.NeonFrame }/>\n</Aesthetic>\n");
        writeFileSync(libraryGlow, "<Flavors>\n    <Flavor Name=\"NeonGlow\"/>\n</Flavors>\n");
        const before = libraryFiles();

        const result = await generateProject(folder);
        assert.deepEqual(result.problems.map(problem => problem.severity + ": " + problem.message), ["warning: RetroFuturaGUI's flavor Frame doesn't start with the name of one of its Aesthetics (Neon), as the library's flavors do: NeonFrame."]);
        assert.deepEqual(libraryFiles(), before, "nothing is written into RetroFuturaGUI");
        assert.deepEqual(result.written.map(file => path.relative(folder, file).split(path.sep).join("/")).filter(file => file.startsWith("source/generated/RetroFuturaGUI/")).sort(),
        [
            "source/generated/RetroFuturaGUI/Styles/Glow_flavors.cpp",
            "source/generated/RetroFuturaGUI/Styles/Neon_aesthetic.cpp",
            "source/generated/RetroFuturaGUI/Styles/Neon_flavors.cpp",
            "source/generated/RetroFuturaGUI/Styles/RetroFuturaGuiStyles.cpp",
            "source/generated/RetroFuturaGUI/Styles/RetroFuturaGuiStyles.hpp"
        ]);

        const aesthetic = read(folder, "source/generated/RetroFuturaGUI/Styles/Neon_aesthetic.cpp");
        assert.ok(aesthetic.startsWith("//Generated by Roux from RetroFuturaGUI/source/Aesthetics/Neon.bechaml. Generate rewrites it, so change the .bechaml instead.\n#include \"RetroFuturaGuiStyles.hpp\"\n"));
        assert.ok(aesthetic.includes("void RetroFuturaGUI::RegisterAestheticNeon()\n"));
        assert.ok(read(folder, "source/generated/RetroFuturaGUI/Styles/RetroFuturaGuiStyles.cpp").includes("void RetroFuturaGUI::RegisterStyles()\n{\n    RegisterFlavorsGlow();\n    RegisterFlavorsNeon();\n    RegisterAestheticNeon();\n}\n"));

        const projectCMake = read(folder, "source/generated/Project.cmake");
        assert.ok(projectCMake.includes("set(RETROFUTURAGUI_GENERATED_DIR \"${PROJECT_SOURCE_DIR}/source/generated/RetroFuturaGUI\")"), "the library finds its generated code in the project");
        assert.ok(!projectCMake.includes("RetroFuturaGUI/Styles"), "the library compiles its generated code, not the project");

        const start = read(folder, "source/generated/impl/Start.cpp");
        assert.ok(start.includes("#include \"Styles.hpp\"\n#include \"RetroFuturaGuiStyles.hpp\"\n"));
        assert.ok(start.includes("    RetroFuturaGUI::RegisterStyles(); //the library's own flavors and Aesthetics, before the project's\n    RegisterStyles();"));
        assert.ok(read(folder, "source/generated/impl/Windows/AppWindow_setup.cpp").includes("SetAesthetic(\"Neon\");"), "a window may name the library's Aesthetic");

        mkdirSync(path.join(folder, "source", "code", "Aesthetics"));
        writeFileSync(path.join(folder, "source", "code", "Aesthetics", "Neon.bechaml"), "<Aesthetic Name=\"Neon\"/>\n");
        assert.ok((await generateProject(folder)).problems.some(problem => "Another Aesthetic is named Neon already: " + path.join("RetroFuturaGUI", "source", "Aesthetics", "Neon.bechaml") + "." === problem.message));
        rmSync(path.join(folder, "source", "code", "Aesthetics"), { recursive: true });

        rmSync(libraryGlow);
        const removed = await generateProject(folder);
        assert.deepEqual(removed.removed.map(file => path.basename(file)), ["Glow_flavors.cpp"], "what Roux wrote for a style file that's gone goes too");
        assert.deepEqual(libraryFiles(), before.filter(file => !file.endsWith("Flavors/Glow.bechaml")), "nothing is written into RetroFuturaGUI");
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("writes a scene's own background, which goes on <Scene> beside its root Lasagna", async () =>
{
    const folder = await sceneProject();
    const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");

    try
    {
        writeFileSync(markup, menuScene.replace("    <Slot Async>void Save()</Slot>\n", "    <Slot Async>void Save()</Slot>\n    <Background Colors=#3F5BFF CornerRadii={ 0.0, 0.0, 12.0, 12.0 }/>\n"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);

        const setup = read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp");
        assert.ok(setup.includes("_scene->GetBackground().SetColors(std::array { RetroFuturaGUI::Vector4(0.247059f, 0.356863f, 1.0f, 1.0f) }, RetroFuturaGUI::ColorState::Enabled);"));
        assert.ok(setup.includes("_scene->GetBackground().SetCornerRadii(RetroFuturaGUI::Vector4(0.0f, 0.0f, 12.0f, 12.0f));"));
        assert.ok(setup.indexOf("_scene->GetBackground()") < setup.indexOf("= _scene->GetRootContainer<RetroFuturaGUI::Lasagna>();"), "set on the scene before its widgets");
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("writes a scene's <FishtankVR> only for a project with the FishtankVR feature", async () =>
{
    const folder = await sceneProject();
    const markup = path.join(folder, "source", "code", "Scenes", "MenuScene.bechaml");
    const project = path.join(folder, "Project.bechaml");

    try
    {
        writeFileSync(markup, menuScene.replace("    <Slot Async>void Save()</Slot>\n", "    <Slot Async>void Save()</Slot>\n    <FishtankVR EyeLimit=3.0/>\n"));
        const without = await generateProject(folder);
        assert.deepEqual(without.problems.map(problem => problem.message), ["<FishtankVR> needs the project's FishtankVR feature: add \"FishtankVR\" to <Features> in Project.bechaml, on Roux's Project tab under Media and features."]);

        writeFileSync(project, readFileSync(project, "utf8").replace("<Features>{ }</Features>", "<Features>{ \"FishtankVR\" }</Features>"));
        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);
        assert.ok(read(folder, "source/generated/impl/Scenes/MenuScene_setup.cpp").includes("_scene->GetFishtankVR().SetEyeLimit(3.0f);"));
        assert.ok(read(folder, "source/generated/Project.cmake").includes("set(RETROFUTURAGUI_FISHTANK_VR ON)"));
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});

test("adds a Tab's pages, each a container placed by its title", async () =>
{
    const folder = await sceneProject();

    try
    {
        const markup = path.join(folder, "source", "code", "Scenes", "OtherScene.bechaml");
        writeFileSync(markup, [
            "<Scene Name=\"OtherScene\">",
            "    <Lasagna Name=\"RootLasagna\" Rows=1 Columns=1>",
            "        <Tab Name=\"Pages\" Row=0 Column=0>",
            "            <Lasagna Name=\"First\" Title=\"First page\" Rows=1 Columns=2/>",
            "            <Lasagna Name=\"Second\" Rows=1 Columns=1/>",
            "        </Tab>",
            "    </Lasagna>",
            "</Scene>",
            ""].join("\n"));

        const result = await generateProject(folder);
        assert.deepEqual(result.problems, []);
        const setup = read(folder, "source/generated/impl/Scenes/OtherScene_setup.cpp");
        assert.ok(setup.includes("_first = pages.AddPage<RetroFuturaGUI::Lasagna>(\"First\", \"First page\", RetroFuturaGUI::AxisDefinition { ._RowDefinition = { 1.0f }, ._ColumnDefinition = { 0.5f, 0.5f } });"));
        assert.ok(setup.includes("_second = pages.AddPage<RetroFuturaGUI::Lasagna>(\"Second\", \"Second\""), "a page without a Title shows its name");

        writeFileSync(markup, readFileSync(markup, "utf8").replace("<Lasagna Name=\"Second\" Rows=1 Columns=1/>", "<Button Name=\"Second\"/>"));
        const wrong = await generateProject(folder);
        assert.deepEqual(wrong.problems.map(problem => problem.message), ["A Tab's pages are containers, such as <Lasagna>, not a Button."]);
    }
    finally
    {
        rmSync(folder, { recursive: true, force: true });
    }
});
