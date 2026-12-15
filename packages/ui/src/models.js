/*
  The Assets' models view. The 3D models in the project's asset folders and RetroFuturaGUI's premade Resources, each
  with the files it loads besides itself, its meshes' names as markup names them (<@Reel_Left>), and a preview drawn with
  three.js from the files' own bytes. One model is drawn at a time; three.js loads with the first preview
*/

const modelsPreviewBytes = 256 * 1024 * 1024; //a model whose files hold more isn't sent to the page
const modelsViewerHeight = 380;
const modelsMeshesShown = 16; //mesh names shown before "… more"
let modelsList = null; //the core's last answer
let modelsRows = null; //reads a row's files and meshes once it scrolls into view
const modelsInfos = new Map(); //what the core read by file and modification time, so a reload shows it at once
let modelsViewer = null; //the model drawn: { row, close }
let modelsRequest = 0; //the latest Preview, so a slower one that ends after it isn't drawn too
let modelsThree = null; //window.RouxThree once vendor/three.js is loaded, as a promise

async function loadModels()
{
    try
    {
        showModels(await HostBridge.request("assets.list", { view: "models" }));
    }
    catch (error)
    {
        showAssetsStatus([error.message], false, "models-status");
    }
}

function showModels(list)
{
    modelsList = list;
    closeModelViewer();
    const sections = document.getElementById("models-sections");
    sections.replaceChildren();
    modelsRows?.disconnect();
    modelsRows = new IntersectionObserver(entries =>
    {
        for (const entry of entries.filter(entry => entry.isIntersecting))
        {
            modelsRows.unobserve(entry.target);
            loadModelInfo(entry.target);
        }
    }, { rootMargin: "200px" });

    document.getElementById("models-picker").accept = list.extensions.join(",");
    document.getElementById("models-add").disabled = isAddingAssets || !list.destination;
    document.getElementById("models-hint").textContent = list.destination
        ? "Added models go to " + list.destination + "/<model>/, with the materials and textures picked along with them. Copy a reference for <Model ModelPath=…>, a mesh's name for <@Name> inside it."
        : "The project names no asset folder: add one in the Project tab first.";

    for (const section of list.sections)
        sections.append(modelSection(section));
}

function modelSection(section)
{
    const block = document.createElement("section");
    block.className = "assets-section";
    const title = document.createElement("h4");
    title.textContent = section.folder + (section.isReadOnly ? " (premade, read-only)" : "");
    block.append(title);

    if (0 === section.files.length)
    {
        const empty = document.createElement("span");
        empty.className = "hint";
        empty.textContent = "No models yet.";
        block.append(empty);
        return block;
    }

    const rows = document.createElement("ul");
    rows.className = "audio-list";
    rows.append(...section.files.map(file => modelRow(section, file)));
    block.append(rows);
    return block;
}

function modelRow(section, file)
{
    const row = document.createElement("li");
    row.className = "audio-row";
    row.dataset.folder = section.folder;
    row.dataset.path = file.path;
    row.dataset.key = section.folder + "/" + file.path + "@" + file.modified;
    row.dataset.size = String(file.size);

    const kind = document.createElement("div");
    kind.className = "audio-cover";
    kind.textContent = file.path.slice(file.path.lastIndexOf(".") + 1).toUpperCase();

    const info = document.createElement("div");
    info.className = "audio-info";
    const name = document.createElement("div");
    name.className = "font-name";
    name.textContent = file.path;
    name.title = section.folder + "/" + file.path;
    const detail = document.createElement("span");
    detail.className = "font-detail";
    detail.textContent = assetSize(file.size);
    name.append(detail);

    const reference = document.createElement("code");
    reference.className = "asset-reference";
    reference.textContent = file.reference;
    reference.title = "How a .bechaml names this file: <Model ModelPath=…>";

    const note = document.createElement("div");
    note.className = "audio-note";
    note.hidden = true;

    const meshes = document.createElement("div");
    meshes.className = "model-meshes";
    meshes.hidden = true;

    const viewer = document.createElement("div");
    viewer.className = "model-viewer";

    const details = document.createElement("details");
    details.className = "font-license-terms";
    const summary = document.createElement("summary");
    summary.textContent = "Files";
    details.append(summary);

    info.append(name, reference, note, meshes, viewer, details);

    const actions = document.createElement("div");
    actions.className = "font-actions";
    const preview = fontButton("Preview", button => previewModel(row, button));
    preview.className = "model-preview";
    preview.disabled = true;
    actions.append(preview, fontButton("Copy reference", button => copyAssetReference(file.reference, button)));

    row.append(kind, info, actions);

    if (modelsInfos.has(row.dataset.key))
        showModelInfo(row, modelsInfos.get(row.dataset.key));
    else
        modelsRows.observe(row);

    return row;
}

async function loadModelInfo(row)
{
    try
    {
        const info = await HostBridge.request("assets.modelInfo", { folder: row.dataset.folder, path: row.dataset.path });
        modelsInfos.set(row.dataset.key, info);
        showModelInfo(row, info);
    }
    catch (error)
    {
        showModelNote(row, error.message, false);
    }
}

function showModelInfo(row, info)
{
    const found = info.parts.filter(part => !part.isMissing);
    const missing = info.parts.filter(part => part.isMissing);
    const bytes = Number(row.dataset.size) + found.reduce((sum, part) => sum + part.size, 0);
    const known = [info.format, assetSize(Number(row.dataset.size))];

    if (0 < found.length)
        known.push("loads " + found.length + (1 === found.length ? " file" : " files") + ", " + assetSize(bytes) + " in all");

    row.querySelector(".font-detail").textContent = known.join(" · ");

    if (0 < missing.length)
        showModelNote(row, "Missing: " + missing.map(part => part.path).join(", ") + ". The model names " + (1 === missing.length ? "it" : "them") + ", but " + (1 === missing.length ? "it isn't" : "they aren't") + " there.", false);

    if (info.meshNames)
        showModelMeshes(row, info.meshNames, "Meshes, for <@Name> inside its <Model>:", "");

    const list = document.createElement("ul");
    list.className = "model-files";

    for (const part of [{ path: row.dataset.path, size: Number(row.dataset.size), isMissing: false }, ...info.parts])
    {
        const item = document.createElement("li");
        item.textContent = part.path + (part.isMissing ? " (missing)" : " · " + assetSize(part.size));
        item.classList.toggle("missing", part.isMissing);
        list.append(item);
    }

    const details = row.querySelector("details");
    details.querySelector("ul")?.remove();
    details.append(list);

    const preview = row.querySelector(".model-preview");
    const isTooBig = modelsPreviewBytes < bytes;
    preview.disabled = !info.canPreview || isTooBig;
    preview.title = !info.canPreview ? "three.js doesn't read Blender files; the app loads them through Assimp." : isTooBig ? "Too big to send to the page to draw." : "Draws it here with three.js.";
}

//The meshes as buttons copying their markup: <@Reel_Left>, or <@"Cube.001"> for a name markup can't write bare
function showModelMeshes(row, names, label, title)
{
    const meshes = row.querySelector(".model-meshes");
    const heading = document.createElement("span");
    heading.className = "hint";
    heading.textContent = label;
    heading.title = title;
    const buttons = names.map(name =>
    {
        const markup = /^[A-Za-z_]\w*$/.test(name) ? "<@" + name + ">" : "<@" + JSON.stringify(name) + ">";
        const button = document.createElement("button");
        button.type = "button";
        button.className = "font-badge model-mesh";
        button.textContent = name;
        button.title = "Copies " + markup;
        button.addEventListener("click", () => copyAssetReference(markup, button, name));
        return button;
    });

    meshes.replaceChildren(heading, ...(0 < buttons.length ? buttons.slice(0, modelsMeshesShown) : [Object.assign(document.createElement("span"), { className: "hint", textContent: " none named" })]));
    meshes.hidden = false;

    //A long list folds after the first ones, so it doesn't push the next models away
    if (modelsMeshesShown < buttons.length)
    {
        const more = fontButton((buttons.length - modelsMeshesShown) + " more", () => more.replaceWith(...buttons.slice(modelsMeshesShown)));
        more.className = "font-badge model-mesh model-more";
        meshes.append(more);
    }
}

function showModelNote(row, text, isOk)
{
    const note = row.querySelector(".audio-note");
    note.textContent = text;
    note.classList.toggle("ok", isOk);
    note.hidden = !text;
}

//Loads vendor/three.js next to this script, wherever the host serves the page from
function loadThree()
{
    modelsThree ??= new Promise((resolve, reject) =>
    {
        if (window.RouxThree)
        {
            resolve(window.RouxThree);
            return;
        }

        const script = document.createElement("script");
        script.src = document.querySelector("script[src*='models.js']").src.replace(/models\.js([?#].*)?$/, "vendor/three.js");
        script.addEventListener("load", () => resolve(window.RouxThree));
        script.addEventListener("error", () =>
        {
            modelsThree = null;
            reject(new Error("three.js didn't load."));
        });
        document.head.append(script);
    });

    return modelsThree;
}

//Sends the model and the files it loads to the page and draws it. Preview on the model drawn closes it
async function previewModel(row, button)
{
    if (modelsViewer?.row === row)
    {
        closeModelViewer();
        return;
    }

    closeModelViewer();
    const request = ++modelsRequest;
    const info = modelsInfos.get(row.dataset.key);
    const urls = [];
    button.disabled = true;
    button.textContent = "Loading…";

    try
    {
        const three = await loadThree();
        const model = await readAssetPieces(row.dataset.folder, row.dataset.path);

        //The files it loads, by their path from the model's folder and by their name alone, which three.js asks for
        const modelFolder = row.dataset.path.slice(0, row.dataset.path.lastIndexOf("/") + 1).toLowerCase();
        const parts = new Map();

        for (const part of (info?.parts ?? []).filter(part => !part.isMissing))
        {
            const pieces = await readAssetPieces(row.dataset.folder, part.path);
            const url = URL.createObjectURL(new Blob(pieces));
            const key = part.path.toLowerCase();
            urls.push(url);
            parts.set(key.startsWith(modelFolder) ? key.slice(modelFolder.length) : key, { url: url, pieces: pieces });

            if (!parts.has(key.slice(key.lastIndexOf("/") + 1)))
                parts.set(key.slice(key.lastIndexOf("/") + 1), { url: url, pieces: pieces });
        }

        if (request !== modelsRequest)
            throw new Error("");

        const manager = new three.THREE.LoadingManager();
        manager.setURLModifier(url => modelPart(parts, url)?.url ?? url);
        manager.addHandler(/\.tga$/i, new three.TGALoader(manager));
        const extension = row.dataset.path.slice(row.dataset.path.lastIndexOf(".")).toLowerCase();
        const object = await parseModel(three, extension, model, parts, manager);
        openModelViewer(row, three, object, manager, urls);
        button.textContent = "Close";

        if (!info?.meshNames)
            showModelMeshes(row, meshNamesOf(object), "Meshes, as three.js reads them:", "The app loads models through Assimp, which may name them differently. The app's log names the meshes it finds.");
    }
    catch (error)
    {
        urls.forEach(url => URL.revokeObjectURL(url));

        if (error.message)
            showModelNote(row, "No preview: " + error.message, false);
    }
    finally
    {
        button.disabled = false;

        if (modelsViewer?.row !== row)
            button.textContent = "Preview";
    }
}

//A file the model asks for: by its path from the model's folder, else by its name, as the app's Assimp looks too
function modelPart(parts, url)
{
    if (/^(blob|data):/.test(url))
        return undefined;

    const named = decodeURIComponent(url).replace(/\\/g, "/").replace(/^(\.\/)+/, "").toLowerCase();
    return parts.get(named) ?? parts.get(named.slice(named.lastIndexOf("/") + 1));
}

async function parseModel(three, extension, pieces, parts, manager)
{
    const buffer = await new Blob(pieces).arrayBuffer();
    const text = () => new TextDecoder().decode(buffer);

    if (".obj" === extension)
    {
        const source = text();
        const loader = new three.OBJLoader(manager);

        //Its materials, from the first mtllib the page has
        for (const library of [...source.matchAll(/^mtllib\s+(.+?)\s*$/gm)].flatMap(match => match[1].split(/\s+/)))
        {
            const part = modelPart(parts, library);

            if (!part)
                continue;

            const materials = new three.MTLLoader(manager).parse(new TextDecoder().decode(await new Blob(part.pieces).arrayBuffer()), "");
            materials.preload();
            loader.setMaterials(materials);
            break;
        }

        return loader.parse(source);
    }

    if (".gltf" === extension || ".glb" === extension)
        return (await new three.GLTFLoader(manager).parseAsync(buffer, "")).scene;

    if (".fbx" === extension)
        return new three.FBXLoader(manager).parse(buffer, "");

    if (".dae" === extension)
        return new three.ColladaLoader(manager).parse(text(), "").scene;

    if (".3ds" === extension)
        return new three.TDSLoader(manager).parse(buffer, "");

    throw new Error("three.js doesn't read " + extension + " files.");
}

function meshNamesOf(object)
{
    const names = [];
    object.traverse(child =>
    {
        if (child.isMesh && child.name && !names.includes(child.name))
            names.push(child.name);
    });
    return names;
}

//Draws the model in the row. Turned by dragging, zoomed by the wheel, moved with the right button. The camera starts
//looking at all of it. It draws again only when something changes
function openModelViewer(row, three, object, manager, urls)
{
    const { THREE, OrbitControls } = three;
    const holder = row.querySelector(".model-viewer");
    const canvas = document.createElement("canvas");
    const toolbar = document.createElement("div");
    toolbar.className = "model-toolbar";
    const stats = document.createElement("span");
    stats.className = "hint";
    holder.replaceChildren(toolbar, canvas);

    const renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setClearColor(0x1d1d24);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 2));
    const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000);

    //A light from over the viewer's shoulder, which turns with the camera
    const light = new THREE.DirectionalLight(0xffffff, 2);
    const target = new THREE.Object3D();
    light.position.set(0.5, 1, 0.5);
    target.position.set(0, 0, -1);
    camera.add(light, target);
    light.target = target;
    scene.add(camera, object);

    const box = new THREE.Box3().setFromObject(object);
    const size = box.isEmpty() ? 1 : box.getSize(new THREE.Vector3()).length() || 1;
    const center = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    camera.near = size / 1000;
    camera.far = size * 100;
    camera.position.copy(center).add(new THREE.Vector3(0.6, 0.45, 1).normalize().multiplyScalar(size * 1.1));
    const controls = new OrbitControls(camera, canvas);
    controls.target.copy(center);
    controls.update();

    const render = () => renderer.render(scene, camera);
    const resize = () =>
    {
        const width = Math.max(1, holder.clientWidth);
        renderer.setSize(width, modelsViewerHeight);
        camera.aspect = width / modelsViewerHeight;
        camera.updateProjectionMatrix();
        render();
    };

    const resizing = new ResizeObserver(resize);
    resizing.observe(holder);
    controls.addEventListener("change", render);
    manager.onLoad = render; //textures arrive after the model

    //Textured as the file has it, shaded in one gray to see the shape, or the triangles' edges
    const originals = new Map();
    object.traverse(child =>
    {
        if (child.isMesh)
            originals.set(child, child.material);
    });

    const shaded = new THREE.MeshStandardMaterial({ color: 0xb8b8c8, roughness: 0.8, metalness: 0, side: THREE.DoubleSide });
    const wireframe = new THREE.MeshBasicMaterial({ color: 0xb48cff, wireframe: true });
    const modes = [["Textured", null], ["Shaded", shaded], ["Wireframe", wireframe]].map(([label, material]) =>
    {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "assets-view";
        button.textContent = label;
        button.addEventListener("click", () =>
        {
            originals.forEach((original, mesh) => mesh.material = material ?? original);
            modes.forEach(other => other.classList.toggle("active", other === button));
            render();
        });
        return button;
    });

    modes[0].classList.add("active");
    let vertices = 0;
    let triangles = 0;

    for (const mesh of originals.keys())
    {
        const positions = mesh.geometry.attributes.position?.count ?? 0;
        vertices += positions;
        triangles += Math.floor((mesh.geometry.index?.count ?? positions) / 3);
    }

    stats.textContent = originals.size + (1 === originals.size ? " mesh" : " meshes") + " · " + vertices.toLocaleString("en") + " vertices · " + triangles.toLocaleString("en") + " triangles";
    const views = document.createElement("div");
    views.className = "assets-views";
    views.append(...modes);
    toolbar.append(views, stats);
    resize();

    modelsViewer =
    {
        row: row,
        close: () =>
        {
            resizing.disconnect();
            controls.dispose();
            object.traverse(child =>
            {
                child.geometry?.dispose();

                for (const material of [child.material, originals.get(child)].flat().filter(Boolean))
                {
                    Object.values(material).filter(value => value?.isTexture).forEach(texture => texture.dispose());
                    material.dispose();
                }
            });
            shaded.dispose();
            wireframe.dispose();
            renderer.dispose();
            renderer.forceContextLoss();
            urls.forEach(url => URL.revokeObjectURL(url));
            holder.replaceChildren();
        }
    };
}

function closeModelViewer()
{
    if (!modelsViewer)
        return;

    modelsViewer.close();
    modelsViewer.row.querySelector(".model-preview").textContent = "Preview";
    modelsViewer = null;
}

//The folder a model goes into with its textures. The first model file's name, without its extension. "" without one
function modelsFolderOf(files)
{
    const modelExtensions = [".obj", ".fbx", ".gltf", ".glb", ".dae", ".3ds", ".blend"];
    const model = files.find(file => modelExtensions.includes(file.name.slice(file.name.lastIndexOf(".")).toLowerCase()));
    return model ? model.name.slice(0, model.name.lastIndexOf(".")).replace(/[\\/:*?"<>|]/g, "_").replace(/^\.+/, "") : "";
}

if (HostBridge.isAvailable)
{
    const picker = document.getElementById("models-picker");
    document.getElementById("models-add").addEventListener("click", () => picker.click());
    document.getElementById("models-refresh").addEventListener("click", loadModels);

    picker.addEventListener("change", () =>
    {
        const files = [...picker.files];
        picker.value = ""; //so picking the same files again still reports a change

        if (0 < files.length)
            addAssets(files, "models");
    });

    //Opening the tab on this view shows the folders as they are now
    document.querySelector(".tablinks[data-tab='Assets']").addEventListener("click", () =>
    {
        if (!document.getElementById("assets-models").hidden)
            loadModels();
    });

    HostBridge.onEvent("project.changed", () =>
    {
        modelsInfos.clear();

        if (modelsList)
            loadModels();
    });
}
else
{
    document.getElementById("models-add").disabled = true;
    document.getElementById("models-refresh").disabled = true;
}