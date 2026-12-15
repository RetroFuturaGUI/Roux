/*
   Writes packages/ui/src/vendor/three.js: three.js with the loaders and controls the Assets tab's models view uses, as
   one plain script that sets window.RouxThree. A plain script, not ES modules, since JetBrains' page is loaded from a
   file. Otherwise an address, where module imports may be refused. Also writes the licenses next to it.
   After changing three's version in package.json and running npm install, run it again: node tools/BundleThree.mjs
*/

import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

//Its package exports no paths but its modules, so its own files are read from its folder
const three = fileURLToPath(new URL("../node_modules/three/", import.meta.url));
const version = JSON.parse(readFileSync(three + "package.json", "utf8")).version;
const vendor = fileURLToPath(new URL("../packages/ui/src/vendor/", import.meta.url));
mkdirSync(vendor, { recursive: true });

const entry = `
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { ColladaLoader } from "three/addons/loaders/ColladaLoader.js";
import { TDSLoader } from "three/addons/loaders/TDSLoader.js";
import { TGALoader } from "three/addons/loaders/TGALoader.js";
window.RouxThree = { THREE, OrbitControls, OBJLoader, MTLLoader, GLTFLoader, FBXLoader, ColladaLoader, TDSLoader, TGALoader };
`;

await build(
{
    stdin: { contents: entry, resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "js" },
    bundle: true,
    format: "iife",
    minify: true,
    target: "es2022",
    legalComments: "eof",
    banner: { js: "/* three.js " + version + " with its OBJ, MTL, glTF, FBX, Collada, 3DS and TGA loaders and OrbitControls, MIT; fflate (in FBXLoader), MIT. See THIRD-PARTY-LICENSES.txt. Made by Roux's tools/BundleThree.mjs */" },
    outfile: vendor + "three.js"
});

const threeLicense = readFileSync(three + "LICENSE", "utf8").trim();
const fflateNotice = /^\/\*!([\s\S]*?)\*\//.exec(readFileSync(three + "examples/jsm/libs/fflate.module.js", "utf8"))?.[1].trim() ?? "";

writeFileSync(vendor + "THIRD-PARTY-LICENSES.txt",
[
    "three.js " + version + " (https://threejs.org), bundled in three.js:",
    "",
    threeLicense,
    "",
    "--------------------------------------------------------------------------------",
    "",
    "fflate, which three.js' FBXLoader includes, as its own notice gives it:",
    "",
    fflateNotice,
    ""
].join("\n"));

console.log("Wrote three.js " + version + " to " + vendor);
