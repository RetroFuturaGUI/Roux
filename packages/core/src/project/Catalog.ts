//What the Project and App tabs may write: the platforms of the roadmap, their languages and compilers, and the names the
//App Settings know. The UI offers a part of it (the platforms the library supports so far); the core checks against all of it

//Each one is also the element name of the platform's block, so it holds no spaces and doesn't start with a digit
export const platformNames = ["Windows", "Linux", "macOS", "Android", "GameCube", "Wii", "WiiU", "Nintendo3DS", "Switch", "Xbox", "Dreamcast", "PS2"];

//Groups App Settings can give values to at once. A platform's own block comes before its group's
export const platformGroups: Record<string, readonly string[]> =
{
    "Desktop": ["Windows", "Linux", "macOS"],
    "Nintendo": ["GameCube", "Wii", "WiiU", "Nintendo3DS", "Switch"]
};

//Platforms without font files at run time. Each font they show is one of the project's bitmap fonts, baked ahead of time
//(.bechaml plan 4.1). Their RAM is small, so a bitmap holds only what its use needs
export const bitmapFontPlatforms: readonly string[] = ["GameCube", "Wii", "Dreamcast"];

//The platforms with GX whose pictures are converted and built into the program. SVGs aren't shown there, since turning them into pixels takes their processors too long
export const gxPlatforms: readonly string[] = ["GameCube", "Wii"];

//What a bitmap platform's <Encoding> may name. How its text is stored, so which characters its bitmaps can hold at all.
//The names come from FontCartographer. ASCII (the first) is what a platform without <Encoding> stores
export const bitmapEncodings: readonly string[] =
[
    "ASCII", "Latin1",
    "ISO8859-2", "ISO8859-3", "ISO8859-4", "ISO8859-5", "ISO8859-6", "ISO8859-7", "ISO8859-8", "ISO8859-9", "ISO8859-10", "ISO8859-11", "ISO8859-13", "ISO8859-14", "ISO8859-15", "ISO8859-16",
    "ShiftJIS-CP932", "ShiftJIS-X0208", "KS-X-1001", "GB2312", "Big5"
];

//What a bitmap font's pages may be by FontCartographer's names with the bits per pixel each can have (first by default).
//I4 is what the GameCube's and Wii's graphics chip reads, so nothing has to convert it there. PNG is what a recipe or a
//glyph table without a format means
export const bitmapFormats: Readonly<Record<string, readonly number[]>> = { "PNG": [8, 4, 2, 1], "I4": [4] };

//Platforms that can be built as a disc image or a store's package besides the program itself (.bechaml plan 3.4 and 3.5), and what <Output> may say, the default first
export const discPlatforms: readonly string[] = ["GameCube"];
export const outputNames = ["Homebrew", "DiscImage", "DolphinDepot"] as const;

//What <AssetPlace> may say (.bechaml plan 3.6)
export const assetPlaces = ["InProgram", "BesideApp"] as const;

//Every standard of each language, oldest first. Old ones stay, for legacy projects
export const languageStandards: Record<string, readonly string[]> =
{
    "C++": ["98", "03", "11", "14", "17", "20", "23", "26"],
    "C": ["89", "99", "11", "17", "23"],
    "C#": ["7.3", "8", "9", "10", "11", "12", "13"],
    "Python": ["3.8", "3.9", "3.10", "3.11", "3.12", "3.13", "3.14"],
    "Rust": ["2015", "2018", "2021", "2024"],
    //Goose has releases (v2026.4, ...) but no editions: whichever goose the computer has builds the project
    "Goose": ["latest"]
};

const desktopLanguages = ["C++", "C", "C#", "Python", "Rust", "Goose"];
const consoleLanguages = ["C++", "C"];
//Android runs a binding's host as well. Rust and C# built into a library, Python with CPython inside the APK, Goose as
//the C it compiles to, built with the NDK's clang (RetroFuturaGUI/cmake/AndroidHost.cmake)
const androidLanguages = ["C++", "C", "C#", "Python", "Rust", "Goose"];

export const platformLanguages: Record<string, readonly string[]> =
{
    "Windows": desktopLanguages,
    "Linux": desktopLanguages,
    "macOS": desktopLanguages,
    "Android": androidLanguages,
    "GameCube": consoleLanguages,
    "Wii": consoleLanguages,
    "WiiU": consoleLanguages,
    "Nintendo3DS": consoleLanguages,
    "Switch": consoleLanguages,
    "Xbox": consoleLanguages,
    "Dreamcast": consoleLanguages,
    "PS2": consoleLanguages
};

//Compiler families per platform, the default first. The installation's path is the computer's, so it isn't kept here
export const platformCompilers: Record<string, readonly string[]> =
{
    "Windows": ["MSVC", "clang-cl", "Clang", "GCC"],
    "Linux": ["GCC", "Clang"],
    "macOS": ["Clang"],
    "Android": ["Clang"],
    "GameCube": ["devkitPPC"],
    "Wii": ["devkitPPC"],
    "WiiU": ["devkitPPC"],
    "Nintendo3DS": ["devkitARM"],
    "Switch": ["devkitA64"],
    "Xbox": ["MSVC"],
    "Dreamcast": ["KallistiOS"],
    "PS2": ["ps2sdk"]
};

//The compiler flags the Project tab offers as checkboxes, by the names Project.bechaml keeps (GCC's, without the dash).
//Each one is written for compilers taking MSVC's options (MSVC, clang-cl) and for the rest (GCC, Clang and the toolchains
//built on GCC). Empty where a compiler has nothing like it, so the flag is left out there: MSVC's /W4 already warns
//about shadowed names and lossy conversions
export const compilerFlags: Record<string, { readonly msvc: readonly string[]; readonly gnu: readonly string[] }> =
{
    "Wall": { msvc: ["/W4"], gnu: ["-Wall"] },
    "Wextra": { msvc: [], gnu: ["-Wextra"] },
    "Wpedantic": { msvc: [], gnu: ["-Wpedantic"] },
    "Wshadow": { msvc: [], gnu: ["-Wshadow"] },
    "Wconversion": { msvc: [], gnu: ["-Wconversion"] },
    "Werror": { msvc: ["/WX"], gnu: ["-Werror"] }
};

//The languages CMake compiles, so the only ones compiler flags are for. C#, Python, Rust and Goose leave them out
export const flagLanguages = ["C++", "C"];

export const featureNames =["Video", "Audio", "TrackerModules", "Models", "FishtankVR"];

//The scene parts only a feature compiles into RetroFuturaGUI, by their element: <FishtankVR> needs FishtankVR
export const featureSceneParts: Readonly<Record<string, string>> = { FishtankVR: "FishtankVR" };

export const capabilityNames = ["MultiWindow", "FileSystem", "Mouse", "Keyboard", "Touch", "Gamepad"];

//The platform this computer builds for without cross-compiling.
export function hostPlatform(platform: NodeJS.Platform): string
{
    return "win32" === platform ? "Windows" : "darwin" === platform ? "macOS" : "Linux";
}
