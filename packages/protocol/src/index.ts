//The messages between the UI and the core: JSON-RPC 2.0 requests from the UI, events (notifications) from the core.
//Every host carries the same messages, whatever its transport.

export type JsonRpcId = number | string;

export interface JsonRpcRequest
{
    jsonrpc: "2.0";
    id: JsonRpcId;
    method: string;
    params?: unknown;
}

export interface JsonRpcNotification
{
    jsonrpc: "2.0";
    method: string;
    params?: unknown;
}

export interface JsonRpcError
{
    code: number;
    message: string;
    data?: unknown;
}

export interface JsonRpcSuccess
{
    jsonrpc: "2.0";
    id: JsonRpcId;
    result: unknown;
}

export interface JsonRpcFailure
{
    jsonrpc: "2.0";
    id: JsonRpcId | null;
    error: JsonRpcError;
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcFailure;

//The error codes JSON-RPC 2.0 reserves.
export const JsonRpcErrorCode =
{
    ParseError: -32700,
    InvalidRequest: -32600,
    MethodNotFound: -32601,
    InvalidParams: -32602,
    InternalError: -32603
} as const;

export type CheckStatus = "ok" | "warning" | "error" | "skipped" | "checking";

//One installation of a component that Setup found.
export interface Installation
{
    version: string;
    path: string;
    source: string; //where it was found: "Program Files", "Visual Studio 2022 Community (bundled)", ...
    isOnPath: boolean;
}

//How a fix runs. terminal: in a terminal window of its own, where an elevation or password prompt can be answered; Setup
//checks again once the window is closed. capture: quietly, its output shown in the row (a dry run). environment: sets a
//user environment variable. link: a download page to open.
export type FixKind = "terminal" | "capture" | "environment" | "link";

//What Setup offers when a component is missing or wrong. Nothing runs without a click, and the command shows first. The
//UI names a fix by its id only: the core keeps what it runs.
export interface Fix
{
    id: string;
    label: string;
    command: string;
    kind: FixKind;
    after?: string; //the id of the fix that has to run first: Install after its dry run.
}

//Where a Setup row goes. The section of this computer's own tools, or the section of one of the project's platforms
export interface CheckPlace
{
    component: string; //the row's id, unique in the tab: "CMake", "Compiler", "Android/Ports/x64-android"
    section?: string; //the platform the row belongs to, such as "Android"; none for this computer's own tools
    sectionNote?: string; //how the section's platform builds: "this computer", "built on Windows for now"
    name?: string; //what the row is called in its section, such as "Ports · x64-android", the component when none
    optional?: "plain" | "recommended"; //a tool no build needs, so a missing one is only a warning. "recommended" when it's worth having all the same
}

//The result of one Setup check, one row of the Setup tab.
export interface CheckResult extends CheckPlace
{
    status: CheckStatus;
    detail: string;
    installations: Installation[];
    chosenIndex: number; //-1 when nothing was found.
    fixes: Fix[];
}

//A problem in a .bechaml file, where it is in the file.
export interface FileProblem
{
    line: number;
    column: number;
    message: string;
}

//What a console's build makes. The program alone (a GameCube's .dol), or with it a disc image or a package for the homebrew store Dolphin Depot
export type PlatformOutput = "Homebrew" | "DiscImage" | "DolphinDepot";

//Where a console's files lie. Inside its one program. Beside it's on the disc
export type AssetPlace = "InProgram" | "BesideApp";

//The banner's texts in one language. "" for one that's left out
export interface BannerText
{
    language: string; //"English"
    shortName: string;
    longName: string;
    shortMaker: string;
    longMaker: string;
    description: string; //two lines at most
}

//The app's picture and texts in a console's menu (.bechaml plan 3.4), whatever the build makes with them
export interface BannerSettings
{
    image: string; //relative to the project, "" when not set
    texts: BannerText[];
}

//What a disc says about itself (.bechaml plan 3.4). "" for what isn't set
export interface DiscSettings
{
    system: string; //one letter, "G" when not set
    game: string; //two characters
    region: string; //one character
    publisher: string; //two characters
    consoleRegion: string; //"Japan", "America" or "Europe"; the region letter's when not set
    number: number;
    version: number;
    edge: string; //where the files beside the program lie. "Inner" or "Outer". "Inner" when not set
    layout: string[]; //files and folders for the fast end, the first one furthest out. Relative to the project
}

//What the store shows and where it finds the app (.bechaml plan 3.5). "" or no items for what isn't set
export interface DepotSettings
{
    slug: string; //the app's folder in the store, made from the project's name when not set
    category: string; //"demos"
    summary: string; //one line, the banner's English description when not set
    description: string;
    host: string; //"GitHub", "GitLab" or "Codeberg", where the .dol is published
    repository: string; //"owner/my-app"
    permission: string; //what the license allows
    consoles: string[]; //the registry's words: "gamecube"
    peripherals: string[];
    screenshots: string[]; //relative to the project, as the hero picture
    hero: string;
}

//Something to say about what an output needs: the disc's, the package's or the banner's settings. field is an attribute or element
//there ("Region", "Image", "Release"), or a banner text's ("Text/English/ShortName"). An error keeps the output from being made
export interface OutputNote
{
    severity: "error" | "warning" | "note";
    field: string;
    text: string;
}

//How a platform's disc image or package stands, sent while its output is one of them
export interface OutputState
{
    notes: OutputNote[];
    bannerPicture: string; //a data: URL, "" while there's no picture of the right size
    entry?: DepotEntry; //a package's
}

//What the package says about the app, with everything filled in that the project leaves out. "" for what's still missing
export interface DepotEntry
{
    readonly name: string; //the banner's full name and full developer name, else the project's name and first author
    readonly author: string;
    readonly license: string; //by its SPDX name, "NONE" for a proprietary app
    readonly slug: string;
    readonly summary: string;
    readonly description: string;
    readonly permission: string;
    readonly consoles: readonly string[];
    readonly peripherals: readonly string[];
}

//What a package can be given, in the registry's own words
export interface DepotCatalog
{
    categories: string[];
    hosts: string[];
    consoles: string[];
    peripherals: string[];
    textLengths: Record<string, number>; //how many characters fit, by the text's name: "Summary"
    screenshotCount: number;
}

//What a disc can be given. Game and publisher codes are bare, without any names
export interface DiscCatalog
{
    platforms: string[]; //the ones with discs
    systems: { letter: string; name: string }[];
    regions: { letter: string; name: string; consoles: string[]; isOfficial: boolean }[]; //consoles: those it may be made for, the default first
    consoleRegions: string[]; //in the order of their values on the disc: 0, 1, 2
    publishers: string[];
    takenGames: Record<string, string[]>; //by system letter
    languages: Record<string, string[]>; //the banner's, by console region
    textBytes: Record<string, number>; //how many fit, by the text's name: "ShortName"
}

//What one platform's block (<Windows>) in Project.bechaml says.
export interface PlatformSettings
{
    language: string;
    standard: string;
    compiler: string;
    compilerFlags: string[]; //Names out of the core's compilerFlags, such as "Wall"; only C and C++ use them.
    startWindow?: string; //The platform's own <StartWindow>, in place of the project's, such as a one-screen window on Android
    output?: PlatformOutput; //GameCube only, like all below. Homebrew when missing. A "platform" edit leaves these as they are
    assetPlace?: AssetPlace; //what the output needs when missing
    extraAssets?: string[]; //files and folders the C++ opens, relative to the project
    banner?: BannerSettings;
    disc?: DiscSettings;
    depot?: DepotSettings;
}

export type RemovedSlots = "Delete" | "CommentOut";

//Project.bechaml as the Project tab shows it. A missing element reads as empty.
export interface ProjectValues
{
    name: string;
    identifier: string;
    version: string;
    cmakeVersion: string;
    platforms: string[];
    platformSettings: Record<string, PlatformSettings>;
    allowNonRoyaltyFreeCodecs: boolean;
    requireAdministrator: boolean; //Windows only
    features: string[];
    appSettings: string;
    startWindow: string;
    assets: string[];
    authors: string[];
    license: string;
    removedSlots: RemovedSlots;
}

export type AppSettingValue = string | string[];

export interface Charset
{
    name: string;
    blocks: string[];
}

//A font a bitmap font is baked from. A font file copied into the project (relative to an asset folder, with /), or a
//font installed on this computer by its family and style. Neither while it's still to be picked
export interface BitmapFontSource
{
    file?: string;
    family?: string;
    style?: string;
    face?: number; //a collection's (.ttc) face; 0 when left out
}

//One Unicode block of a bitmap font and the font that draws it
export interface BitmapFontBlock extends BitmapFontSource
{
    block: string;
}

//What a bitmap font is baked from: its recipe, <Name>.bechaml beside the baked files. One size, the blocks in their
//order, and the fallbacks, tried in their order for the characters a block's font lacks
export interface BitmapFontRecipe
{
    size: number; //pixels.
    encoding: string;
    format: string; //its pages' "PNG" or "I4"
    bitDepth: number; //a PNG's bits per pixel, 1, 2, 4 or 8. I4 has 4
    blocks: BitmapFontBlock[];
    fallbacks: BitmapFontSource[];
}

//What FontCartographer wrote: <Name>.txt and its pages
export interface BitmapFontTable
{
    size: number;
    encoding: string;
    format: string;
    bitDepth: number;
    glyphCount: number;
    pageCount: number;
    blocks: BlockCoverage[]; //the blocks it draws any of
}

//A bitmap font of the project, by its name, which text on a bitmap platform names it by. recipe is missing for one baked
//elsewhere and added, table for one not generated yet
export interface BitmapFontInfo
{
    name: string;
    folder: string; //its own, relative to the project, with /: Resources/Fonts/Bitmap/Text
    recipe?: BitmapFontRecipe;
    table?: BitmapFontTable;
    problems: { severity: "error" | "warning"; text: string }[];
}

//One glyph as the table places it: its pixels in a page, and how it sits on the line
export interface BitmapGlyph
{
    codePoint: number;
    page: number;
    x: number;
    y: number;
    width: number;
    height: number;
    bearingX: number;
    bearingY: number; //from the baseline up to its top
    advance: number;
}

//A few glyphs in a row, for the page to draw a font's sample from its own pixels. pages holds the pages they lie on as
//data: URLs, by their number, white on black
export interface BitmapFontSample
{
    ascender: number;
    lineHeight: number;
    glyphs: BitmapGlyph[];
    pages: Record<number, string>;
}

export type BitmapFontEdit =
    | { kind: "save"; name: string; recipe: BitmapFontRecipe } //a name there's no font of adds one
    | { kind: "rename"; name: string; newName: string } //its files and what they name
    | { kind: "copy"; name: string; newName: string } //its recipe as another font's
    | { kind: "remove"; name: string }; //deletes its recipe, table and pages

//What generating one font did. problem is "" when its files were written
export interface BitmapFontResult
{
    name: string;
    problem: string;
    warnings: string[];
}

//The App Settings file as the App tab shows it. "All" is the file's top level, every other scope a platform's or group's block (<Windows>, <Desktop>).
//Keys: appName, fontFamily, fontSize, fontUnit, transitions, layoutFile, renderers, requires, "font:<charset>" and, on a bitmap platform, encoding.
//A key is there only when the scope sets it.
export interface AppValues
{
    scopes: Record<string, Record<string, AppSettingValue>>;
    charsets: Charset[];
}

//One file the tabs edit. values is undefined while the file is missing or has problems: the tab is then read-only.
export interface SettingsFile<V>
{
    path: string;
    relativePath: string; //from the project folder, with /.
    exists: boolean;
    problems: FileProblem[];
    values?: V;
}

export interface ProjectSnapshot
{
    folder: string;
    project: SettingsFile<ProjectValues>;
    app?: SettingsFile<AppValues>; //missing while Project.bechaml can't be read, since it names the file.
    outputs: Record<string, OutputState>; //by platform, for those that make a disc image or a package, or have something to say about their files
}

export type ProjectEdit =
    | { key: "name" | "identifier" | "version" | "cmakeVersion" | "appSettings" | "startWindow" | "license"; value: string }
    | { key: "removedSlots"; value: RemovedSlots }
    | { key: "platforms" | "features" | "assets" | "authors"; value: string[] }
    | { key: "allowNonRoyaltyFreeCodecs" | "requireAdministrator"; value: boolean }
    | { key: "platform"; platform: string; value: PlatformSettings }
    | { key: "output"; platform: string; value: PlatformOutput }
    | { key: "assetPlace"; platform: string; value: AssetPlace | "" } //"" goes back to what the output needs
    | { key: "extraAssets"; platform: string; value: string[] }
    | { key: "banner"; platform: string; value: BannerSettings }
    | { key: "disc"; platform: string; value: DiscSettings }
    | { key: "depot"; platform: string; value: DepotSettings };

export type AppEdit =
    | { kind: "set"; scope: string; key: string; value: AppSettingValue }
    | { kind: "reset"; scope: string; keys: string[] }
    | { kind: "charset"; index: number; charset: Charset } //index past the last one adds a set.
    | { kind: "removeCharset"; index: number };

//An edit that wasn't valid isn't written; message says why.
export interface EditAnswer
{
    isWritten: boolean;
    message: string;
    snapshot: ProjectSnapshot;
}

export type BuildStep = "generate" | "configure" | "build" | "run";
export type StepState = "idle" | "waiting" | "running" | "ok" | "failed" | "stopped" | "skipped";

export interface StepStatus
{
    step: BuildStep;
    state: StepState;
    summary: string;  //"1 error, 2 warnings", "Exited with code 0".
    startedAt: number; //Date.now() when it started, 0 when it hasn't.
    endedAt: number;
}

export type LogSeverity = "error" | "warning" | "command" | "note" | "";

//One line of a step's output. location is set when the line names a file: an error, a warning, a CMake message.
export interface LogLine
{
    text: string;
    severity: LogSeverity;
    location?: { file: string; line: number; column: number };
}

//What the Build tab builds: the platform and build type, saved in Project.user.bechaml.
//A device an Android build can run on: a phone adb sees, a running emulator, or an emulator's AVD that Run starts
export interface TargetDevice
{
    id: string;       //adb's serial, or "avd:<name>" for an emulator that doesn't run yet
    label: string;    //"Pixel 7 (arm64-v8a)", "Emulator test (x86_64, starts on Run)"
    abi: string;      //what the build is for: arm64-v8a, x86_64, ...
    kind: "device" | "emulator" | "avd";
    isReady: boolean; //false for a phone that hasn't allowed USB debugging yet
}

export interface BuildTarget
{
    platforms: string[];
    buildTypes: string[];
    platform: string;
    buildType: string;
    buildFolder: string; //relative to the project, with /.
    summary: string;     //"C++ 23 · MSVC · Visual Studio Community 2022".
    unavailable: string; //why this computer can't build the target; empty when it can.
    devices: TargetDevice[]; //for a platform that runs on a device (Android). Where Run can start the app. Empty otherwise
    device: string;          //the chosen device's id, "" for none
    runAsAdmin: boolean;     //Run starts the program with administrator rights (Windows). Off by default
    adminRequired: boolean;  //the project's program needs administrator rights (Windows), so Run always starts it with them
    canDebug: boolean;       //Run can start the program for a debugger (GameCube in Dolphin)
}

//What a debugger needs to connect to a program that waits for it
export interface DebuggerRequest
{
    platform: string;
    program: string;  //the file with the debug symbols, absolute
    folder: string;   //the project's
    debugger: string; //gdb's file for the platform
    address: string;  //"localhost:2159"
}

export interface BuildState
{
    target: BuildTarget;
    steps: StepStatus[];
    isRunning: boolean;
}

//A picture in an asset folder, as the Assets tab shows it
export interface AssetFile
{
    path: string;      //inside its folder, with /: "Images/Logo.png"
    size: number;      //in bytes
    modified: number;  //when it was last written, in milliseconds since 1970, so a page knows when its preview is stale
    reference: string; //how markup names it: Assets.Images.Logo.png, or "Images/My Logo.png" for a name a reference can't hold
}

//One asset folder: one of the project's, or RetroFuturaGUI's premade Resources.
export interface AssetSection
{
    folder: string;      //relative to the project, with /: "Resources", "RetroFuturaGUI/Resources"
    isReadOnly: boolean; //RetroFuturaGUI's, which the tab only shows.
    files: AssetFile[];
}

export interface AssetList
{
    sections: AssetSection[];
    destination: string;  //where added files go, relative to the project: "Resources/Images". Empty while the project names no asset folder
    extensions: string[]; //the kinds of file the view takes: ".png", ".svg"; the models view also a model's ".mtl", ".bin" and textures
}

//What happens to an added file whose name is taken: it replaces the one there, or is saved under a free name ("Logo 2.png")
export type AssetClash = "replace" | "keepBoth";

//Which of the Assets tab's views a list or an upload is for. Pictures go to Images/, audio to Audio/, a model and its
//textures to Models/<its name>/
export type AssetView = "pictures" | "audio" | "models" | "bitmapFonts";

//A file a model loads besides itself. Its MTL, a glTF's buffer, a texture
export interface ModelPart
{
    path: string;       //relative to the asset folder, with /: "Models/Cube/Cube.mtl". For a missing one, as the model names it
    size: number;
    isMissing: boolean; //the model names it, but it isn't there
}

//What Roux reads from a model file. The page draws it, and counts its vertices, with three.js
export interface ModelInfo
{
    format: string;            //"Wavefront OBJ", "glTF binary"
    parts: ModelPart[];
    meshNames: string[] | null; //as Assimp names them, which markup's <@Name> is checked against. An OBJ's and a glTF's. null for other formats
    canPreview: boolean;       //false for a Blender file, which three.js doesn't read
}

//How a codec's patents stand, as the library's DecodingPolicy.hpp lists them: royalty-free (or expired), needing a paid
//patent licence to ship a decoder (AAC), or neither list
export type AudioCodecLicense = "free" | "patented" | "other";

//A loop the file itself marks, in samples. The end is exclusive. The first sample after the loop
export interface AudioLoopPoints
{
    start: number;
    end: number;
    source: string; //where it was found: "WAV smpl chunk", "LOOPSTART/LOOPLENGTH tags"
}

//Whether a console plays an audio file
export interface AudioConsole
{
    platform: string;
    plays: boolean;
    playNote: string;
}

//What an audio file says about itself, read from its headers by Roux
export interface AudioInfo
{
    format: string;        //"MP3", "Ogg Vorbis", "Tracker module". "" when Roux doesn't know the file
    codec: string;         //"MP3", "Vorbis", "AAC LC", "PCM 16-bit", "Impulse Tracker"
    codecLicense: AudioCodecLicense;
    seconds: number;       //0 when the header doesn't say (a tracker module plays as long as its patterns do)
    isEstimate: boolean;   //worked out from the bit rate, as for an MP3 without a Xing header
    sampleRate: number;    //0 for a tracker module, mixed at the device's rate
    channels: number;
    bitsPerSample: number; //0 for lossy codecs
    bitRate: number;       //bits per second, 0 when unknown
    title: string;
    artist: string;
    album: string;
    loop: AudioLoopPoints | null;
    cover: string;         //the embedded picture as a data: URL, "" without one
    details: { name: string; value: string }[]; //what only this format carries: "Encoder", "LAME3.100"
    plays: boolean;        //whether the project's build plays it
    playNote: string;      //why not, or what it takes: "AAC needs a patent licence…"
    consoles: AudioConsole[]; //the same for each console of the project, which play fewer formats
    isOnlyForConsoles: boolean; //then plays says nothing
    previewType: string;   //the MIME type a page may play it as, "" when no browser does (ADX, a tracker module)
}

//Where a font family the Assets tab lists comes from. The project's asset folders, this computer or Google Fonts
export type FontSource = "project" | "installed" | "google";

//A face's slant, as CSS's font-style names it.
export type FontSlant = "normal" | "italic" | "oblique";

//What a font's vendor lets documents embed (OpenType's fsType). Restricted forbids it
export type FontEmbedding = "installable" | "editable" | "preview" | "restricted";

//One style of a family
export interface FontStyle
{
    name: string;   //as the font names it: "Bold Italic"
    weight: string; //as a CSS value: "700", or "100 900" for a variable font's range
    slant: FontSlant;
}

export interface FontFamily
{
    family: string;
    styles: FontStyle[];
    category?: string;  //Google Fonts' only: "Sans Serif", "Display"
    subsets?: string[]; //Google Fonts' only: the subsets it's served in ("latin", "cyrillic"), until its blocks are read
    designers?: string[];   //Google Fonts' only
    isOpenLicense?: boolean; //Google Fonts' only: under an open license (all of them so far)
    isBrandFont?: boolean;   //Google Fonts' only: a company's own typeface (Google Sans, IBM Plex), whose name is its trademark
    folder?: string;    //the project's only: where its files are, relative to the project: "Resources/Fonts/Roboto"
}

export interface FontList
{
    source: FontSource;
    families: FontFamily[];
    problem: string;
}

//A face a bitmap font can be baked from. The project's by its file (relative to an asset folder, with /), an installed one by its family and style
export interface FontFace
{
    family: string;
    style: string;
    file?: string;
    face: number;
}

//How much of a Unicode block a font draws. drawable counts the block's characters any font can draw (no controls)
export interface BlockCoverage
{
    block: string;
    covered: number;
    drawable: number;
}

//A family a coverage search found: how much of each asked block it draws, or for Google Fonts, whose files aren't read
//for a search, the subsets it's served in that hold them
export interface FontCoverageMatch
{
    family: string;
    blocks: BlockCoverage[];
    subsets?: string[];
}

//What a font's own file says about its license
export interface FontLicense
{
    name: string;         //the license Roux recognized in it ("SIL Open Font License"), "" for none
    isBundlable: boolean; //that license allows shipping the font with a program
    description: string;  //the font's license description
    url: string;          //the font's license address
    vendor: string;
    designer: string;
    copyright: string;
    trademark: string;
    embedding: FontEmbedding;
}

//What exporting or downloading a family into the project would write, before anything is
export interface FontExportPlan
{
    destination: string; //relative to the project ("Resources/Fonts/Roboto"). Empty while the project names no asset folder
    files: { name: string; isTaken: boolean }[];
    license: FontLicense;
}

//What happens to an exported file whose name is taken: replaced, saved under a free name, or not written
export type FontClash = AssetClash | "skip";

//Requests from the UI: method name, its parameters and its result.
export interface Methods
{
    "setup.runChecks": { params: Record<string, never>; result: { checks: CheckResult[] } };
    "setup.choose": { params: { component: string; path: string }; result: CheckResult }; //saved in Machine.bechaml.
    "setup.runFix": { params: { component: string; fixId: string }; result: { isDone: boolean; output: string } };
    "project.load": { params: Record<string, never>; result: ProjectSnapshot };
    "project.create": { params: Record<string, never>; result: ProjectSnapshot };
    "project.edit": { params: { edit: ProjectEdit }; result: EditAnswer };
    "disc.catalog": { params: Record<string, never>; result: DiscCatalog };
    "depot.catalog": { params: Record<string, never>; result: DepotCatalog };
    "depot.fontNotes": { params: { platform: string }; result: { notes: OutputNote[] } }; //the bitmap fonts whose licenses may not allow giving them away. Apart from the snapshot, since listing the installed fonts takes a while
    "app.create": { params: Record<string, never>; result: ProjectSnapshot };
    "app.edit": { params: { edit: AppEdit }; result: EditAnswer };
    "build.load": { params: Record<string, never>; result: { state: BuildState; logs: Partial<Record<BuildStep, LogLine[]>> } };
    "build.setTarget": { params: { platform: string; buildType: string; device?: string; runAsAdmin?: boolean }; result: BuildState }; //lists the devices again
    "build.start": { params: { steps: BuildStep[]; isDebugging?: boolean }; result: { isStarted: boolean; message: string } }; //runs on; events report it.
    "build.stop": { params: Record<string, never>; result: BuildState };
    "build.clean": { params: Record<string, never>; result: { state: BuildState; message: string } };
    "assets.list": { params: { view?: AssetView }; result: AssetList }; //pictures without a view
    "assets.preview": { params: { folder: string; path: string }; result: { dataUrl: string } }; //"" for a file a page can't show
    "assets.audioInfo": { params: { folder: string; path: string }; result: AudioInfo };
    "assets.modelInfo": { params: { folder: string; path: string }; result: ModelInfo };
    //A piece of an audio file, a model or a model's part in base64, for the page to play or draw it. size is the whole file's
    "assets.read": { params: { folder: string; path: string; offset: number }; result: { data: string; size: number } };
    //The names taken in the destination. For models, subfolder is the model's own folder in Models/
    "assets.clashes": { params: { names: string[]; view?: AssetView; subfolder?: string }; result: { clashes: string[] } };
    "assets.uploadStart": { params: { name: string; onClash: AssetClash; view?: AssetView; subfolder?: string }; result: { uploadId: string; savedAs: string } };
    "assets.uploadChunk": { params: { uploadId: string; data: string }; result: { received: number } }; //data in base64
    "assets.uploadEnd": { params: { uploadId: string }; result: { savedAs: string } }; //savedAs relative to the project
    "fonts.list": { params: { source: FontSource }; result: FontList };
    //A font file drawing the family's regular style, in base64. Google's holds only the letters of "Sample". "" when
    //Roux can't send one (a file too big to send for a preview), so the page draws the family by its name
    "fonts.sample": { params: { source: FontSource; family: string }; result: { data: string; weight: string; slant: FontSlant } };
    "fonts.coverage": { params: { source: FontSource; family: string }; result: { blocks: BlockCoverage[] } };
    "fonts.license": { params: { source: FontSource; family: string }; result: FontLicense }; //Google's from its license file
    "fonts.blocks": { params: Record<string, never>; result: { blocks: string[] } }; //the Unicode blocks a font can draw, by name
    //The families drawing at least half of every block named. The first search of a source reads every family's file
    "fonts.covering": { params: { source: FontSource; blocks: string[] }; result: { matches: FontCoverageMatch[] } };
    "fonts.faces": { params: { source: "project" | "installed" }; result: { faces: FontFace[]; problem: string } }; //what a bitmap font's block can pick
    "fonts.blockCoverage": { params: { font: BitmapFontBlock; fallbacks?: BitmapFontSource[] }; result: BlockCoverage }; //how much of its block the block's font and the fallbacks draw together
    "fonts.encodingCoverage": { params: { encoding: string }; result: { blocks: BlockCoverage[] } }; //how much of each block a bitmap platform's encoding stores
    "fonts.sourceLicense": { params: { font: BitmapFontSource }; result: FontLicense }; //of the very face a bitmap font is baked from
    "bitmapFonts.list": { params: Record<string, never>; result: { fonts: BitmapFontInfo[]; problem: string } }; //every one in the asset folders' Fonts/Bitmap/. problem: why there can't be any
    "bitmapFonts.sample": { params: { name: string }; result: BitmapFontSample }; //"Sample", or its first letters, else glyphs, when it lacks one of these
    "bitmapFonts.edit": { params: { edit: BitmapFontEdit }; result: { isWritten: boolean; message: string; fonts: BitmapFontInfo[] } }; //message says why it wasn't written
    "bitmapFonts.generate": { params: { names: string[] }; result: { results: BitmapFontResult[]; fonts: BitmapFontInfo[] } }; //bakes the recipes named, all of them for none
    "fonts.prepareExport": { params: { source: FontSource; family: string }; result: FontExportPlan }; //installed or google
    //Writes the plan's files; a taken name not in clashes is saved under a free one. saved relative to the project
    "fonts.export": { params: { source: FontSource; family: string; clashes: Record<string, FontClash> }; result: { saved: string[] } };
    "fonts.install": { params: { family: string }; result: { installed: string[] } }; //a Google font, for this computer's user
}

//Events from the core: name and parameters.
export interface Events
{
    "setup.checkStarted": CheckPlace;
    "setup.checkFinished": CheckResult;
    "project.changed": ProjectSnapshot; //Project.bechaml or the App Settings file changed on disk, not through the tabs.
    "build.changed": BuildState; //a step started, ended or changed its summary.
    "build.log": { step: BuildStep; lines: LogLine[] }; //new output, a few times a second at most.
    "build.debuggerAwaited": DebuggerRequest; //the program waits for a debugger, which the host connects
    "bitmapFonts.progress": { text: string }; //what generating waits for: "Baking Text…"
    "fonts.progress": { source: FontSource; text: string }; //what a list of fonts waits for: "Building PlatformBridge… [12/40]"
}

export type MethodName = keyof Methods;
export type EventName = keyof Events;
