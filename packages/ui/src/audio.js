/*
  The Assets' audio view. The audio files in the project's asset folders and RetroFuturaGUI's premade Resources, each
  with what its header says (format, length, sample rate, channels, tags, loop), whether the project's build plays it,
  and the reference markup names it by. The page plays what its browser can, from the file's own bytes
*/

const audioPlayBytes = 128 * 1024 * 1024; //a bigger file isn't sent to the page to play
let audioList = null; //the core's last answer
let audioRows = null; //reads a row's header once it scrolls into view
const audioInfos = new Map(); //what the core read by file and modification time, so a reload shows it at once
let audioPlaying = null; //the row the page plays: { row, audio, url }
let audioRequest = 0; //the latest Play, so a slower one that ends after it doesn't start too

async function loadAudio()
{
    try
    {
        showAudio(await HostBridge.request("assets.list", { view: "audio" }));
    }
    catch (error)
    {
        showAssetsStatus([error.message], false, "audio-status");
    }
}

function showAudio(list)
{
    audioList = list;
    stopAudio();
    const sections = document.getElementById("audio-sections");
    sections.replaceChildren();
    audioRows?.disconnect();
    audioRows = new IntersectionObserver(entries =>
    {
        for (const entry of entries.filter(entry => entry.isIntersecting))
        {
            audioRows.unobserve(entry.target);
            loadAudioInfo(entry.target);
        }
    }, { rootMargin: "200px" });

    document.getElementById("audio-picker").accept = list.extensions.join(",");
    document.getElementById("audio-add").disabled = isAddingAssets || !list.destination;
    document.getElementById("audio-hint").textContent = list.destination
        ? "Added audio goes to " + list.destination + ". Copy a reference to name a file in a .bechaml: <Audio File=Assets.Audio.Theme.ogg/>."
        : "The project names no asset folder: add one in the Project tab first.";

    for (const section of list.sections)
        sections.append(audioSection(section));
}

function audioSection(section)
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
        empty.textContent = "No audio yet.";
        block.append(empty);
        return block;
    }

    const rows = document.createElement("ul");
    rows.className = "audio-list";
    rows.append(...section.files.map(file => audioRow(section, file)));
    block.append(rows);
    return block;
}

function audioRow(section, file)
{
    const row = document.createElement("li");
    row.className = "audio-row";
    row.dataset.folder = section.folder;
    row.dataset.path = file.path;
    row.dataset.key = section.folder + "/" + file.path + "@" + file.modified;
    row.dataset.size = String(file.size);

    //The extension until the cover arrives, and for a file without one
    const cover = document.createElement("div");
    cover.className = "audio-cover";
    cover.textContent = file.path.slice(file.path.lastIndexOf(".") + 1).toUpperCase();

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

    const tags = document.createElement("div");
    tags.className = "audio-tags";
    tags.hidden = true;

    const reference = document.createElement("code");
    reference.className = "asset-reference";
    reference.textContent = file.reference;
    reference.title = "How a .bechaml names this file";

    const note = document.createElement("div");
    note.className = "audio-note";
    note.hidden = true;

    const player = document.createElement("div");
    player.className = "audio-player";

    const details = document.createElement("details");
    details.className = "font-license-terms";
    const summary = document.createElement("summary");
    summary.textContent = "Details";
    details.append(summary);

    info.append(name, tags, reference, note, player, details);

    const actions = document.createElement("div");
    actions.className = "font-actions";
    const play = fontButton("Play", button => playAudio(row, button));
    play.className = "audio-play";
    play.disabled = true;
    actions.append(play, fontButton("Copy reference", button => copyAssetReference(file.reference, button)));

    row.append(cover, info, actions);

    if (audioInfos.has(row.dataset.key))
        showAudioInfo(row, audioInfos.get(row.dataset.key));
    else
        audioRows.observe(row);

    return row;
}

async function loadAudioInfo(row)
{
    try
    {
        const info = await HostBridge.request("assets.audioInfo", { folder: row.dataset.folder, path: row.dataset.path });
        audioInfos.set(row.dataset.key, info);
        showAudioInfo(row, info);
    }
    catch (error)
    {
        showAudioNote(row, error.message, false);
    }
}

function showAudioInfo(row, info)
{
    const known = [info.format === info.codec || !info.codec ? info.format : info.format + " (" + info.codec + ")"];

    if (0 < info.seconds)
        known.push((info.isEstimate ? "about " : "") + audioDuration(info.seconds));

    if (0 < info.sampleRate)
        known.push(audioRate(info.sampleRate));

    if (0 < info.channels)
        known.push(audioChannels(info.channels));

    if (0 < info.bitRate)
        known.push(Math.round(info.bitRate / 1000) + " kbit/s");

    known.push(assetSize(Number(row.dataset.size)));
    const name = row.querySelector(".font-name");
    name.querySelector(".font-detail").textContent = known.filter(Boolean).join(" · ");
    name.querySelectorAll(".font-badge").forEach(badge => badge.remove());

    for (const verdict of audioVerdicts(info))
    {
        const badge = fontBadge((verdict.plays ? "Plays " : "Won't play ") + verdict.place, verdict.plays ? "license-free" : "license-unclear");
        badge.title = verdict.playNote || "The project's build decodes " + (info.codec || info.format) + ".";
        name.append(badge);
    }

    if (info.loop)
    {
        const loop = fontBadge("Loop " + audioLoopRange(info));
        loop.title = "Samples " + info.loop.start + " to " + info.loop.end + ", from the " + info.loop.source;
        name.append(loop);
    }

    const tags = row.querySelector(".audio-tags");
    tags.textContent = [[info.title, info.artist].filter(Boolean).join(" – "), info.album].filter(Boolean).join(" · ");
    tags.hidden = !tags.textContent;

    const notes = audioVerdicts(info).filter(verdict => verdict.playNote);

    if (notes.length)
        showAudioNote(row, notes.map(verdict => verdict.playNote).join(" "), notes.every(verdict => verdict.plays));

    if (info.cover)
    {
        const image = document.createElement("img");
        image.src = info.cover;
        image.alt = "Cover";
        row.querySelector(".audio-cover").replaceChildren(image);
    }

    const details = row.querySelector("details");
    details.querySelector("dl")?.remove();
    details.append(audioDetails(info));

    //A page plays what its browser has a decoder for: no ADX, no tracker module, no AAC in VS Code
    const play = row.querySelector(".audio-play");
    const canPlay = !!info.previewType && "" !== document.createElement("audio").canPlayType(info.previewType);
    const isTooBig = audioPlayBytes < Number(row.dataset.size);
    play.disabled = !canPlay || isTooBig;
    play.title = isTooBig ? "Too big to send to the page to play." : canPlay ? "Plays it here, as the page's browser decodes it." : "This page's browser can't play " + (info.codec || info.format || "it") + ".";
}

//Where it plays. Consoles play fewer formats, so each has its own
function audioVerdicts(info)
{
    return [...(info.isOnlyForConsoles ? [] : [{ place: "in the app", plays: info.plays, playNote: info.playNote }]), ...info.consoles.map(console => ({ place: "on the " + console.platform, plays: console.plays, playNote: console.playNote }))];
}

function showAudioNote(row, text, isOk)
{
    const note = row.querySelector(".audio-note");
    note.textContent = text;
    note.classList.toggle("ok", isOk);
    note.hidden = !text;
}

//Everything the header says, as a list.
function audioDetails(info)
{
    const list = document.createElement("dl");
    list.className = "font-license";
    const entries =
    [
        ["Format", info.format || "Unknown"],
        ["Codec", info.codec],
        ["Length", 0 < info.seconds ? audioDuration(info.seconds) + (info.isEstimate ? ", worked out from the bit rate" : "") : "The header doesn't say."],
        ["Sample rate", 0 < info.sampleRate ? info.sampleRate + " Hz" : ""],
        ["Channels", 0 < info.channels ? String(info.channels) : ""],
        ["Bits per sample", 0 < info.bitsPerSample ? String(info.bitsPerSample) : ""],
        ["Bit rate", 0 < info.bitRate ? Math.round(info.bitRate / 1000) + " kbit/s" : ""],
        ["Loop", info.loop ? audioLoopRange(info) + " (samples " + info.loop.start + " to " + info.loop.end + "), from the " + info.loop.source : ""],
        ["Title", info.title],
        ["Artist", info.artist],
        ["Album", info.album],
        ...audioVerdicts(info).map(verdict => [verdict.place[0].toUpperCase() + verdict.place.slice(1), verdict.playNote || (verdict.plays ? "Plays." : "")]),
        ...info.details.map(detail => [detail.name, detail.value])
    ];

    for (const [term, value] of entries)
    {
        if (!value)
            continue;

        const name = document.createElement("dt");
        name.textContent = term;
        const text = document.createElement("dd");
        text.textContent = value;
        list.append(name, text);
    }

    return list;
}

//Sends the file to the page in pieces and plays it with the page's own controls. One file plays at a time. Play on the
//file playing stops it
async function playAudio(row, button)
{
    if (audioPlaying?.row === row)
    {
        stopAudio();
        return;
    }

    stopAudio();
    const request = ++audioRequest;
    const info = audioInfos.get(row.dataset.key);
    button.disabled = true;
    button.textContent = "Loading…";

    try
    {
        const pieces = await readAssetPieces(row.dataset.folder, row.dataset.path);

        if (request !== audioRequest)
            return;

        const url = URL.createObjectURL(new Blob(pieces, { type: info?.previewType ?? "" }));
        const audio = document.createElement("audio");
        audio.controls = true;
        audio.src = url;
        audio.addEventListener("error", () => showAudioNote(row, "This page's browser couldn't play it, though it said it could.", false));
        row.querySelector(".audio-player").replaceChildren(audio);
        audioPlaying = { row: row, audio: audio, url: url };
        button.textContent = "Stop";
        await audio.play().catch(() => undefined); //a host that holds back autoplay still shows the controls
    }
    catch (error)
    {
        showAudioNote(row, error.message, false);
    }
    finally
    {
        button.disabled = false;

        if (audioPlaying?.row !== row)
            button.textContent = "Play";
    }
}

function stopAudio()
{
    if (!audioPlaying)
        return;

    audioPlaying.audio.pause();
    audioPlaying.audio.remove();
    URL.revokeObjectURL(audioPlaying.url);
    audioPlaying.row.querySelector(".audio-play").textContent = "Play";
    audioPlaying = null;
}

//3:07, or 1:02:03 from an hour on.
function audioDuration(seconds)
{
    const total = Math.round(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor(total % 3600 / 60);
    const rest = String(total % 60).padStart(2, "0");
    return 0 < hours ? hours + ":" + String(minutes).padStart(2, "0") + ":" + rest : minutes + ":" + rest;
}

//0:12.4–1:45.0, to a tenth, as loops rarely start on a whole second. Samples when the rate isn't known
function audioLoopRange(info)
{
    if (0 >= info.sampleRate)
        return info.loop.start + "–" + info.loop.end;

    const time = samples =>
    {
        const seconds = samples / info.sampleRate;
        return Math.floor(seconds / 60) + ":" + (seconds % 60).toFixed(1).padStart(4, "0");
    };

    return time(info.loop.start) + "–" + time(info.loop.end);
}

function audioRate(sampleRate)
{
    return (sampleRate / 1000).toFixed(sampleRate % 1000 ? 1 : 0) + " kHz";
}

function audioChannels(channels)
{
    return 1 === channels ? "mono" : 2 === channels ? "stereo" : channels + " channels";
}

if (HostBridge.isAvailable)
{
    const picker = document.getElementById("audio-picker");
    document.getElementById("audio-add").addEventListener("click", () => picker.click());
    document.getElementById("audio-refresh").addEventListener("click", loadAudio);

    picker.addEventListener("change", () =>
    {
        const files = [...picker.files];
        picker.value = ""; //so picking the same file again still reports a change

        if (0 < files.length)
            addAssets(files, "audio");
    });

    //Opening the tab on this view shows the folders as they are now
    document.querySelector(".tablinks[data-tab='Assets']").addEventListener("click", () =>
    {
        if (!document.getElementById("assets-audio").hidden)
            loadAudio();
    });

    //Another asset folder, or other Features or codecs, which change what plays
    HostBridge.onEvent("project.changed", () =>
    {
        audioInfos.clear();

        if (audioList)
            loadAudio();
    });
}
else
{
    document.getElementById("audio-add").disabled = true;
    document.getElementById("audio-refresh").disabled = true;
}