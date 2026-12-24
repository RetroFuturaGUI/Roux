//The Setup tab when Roux serves the page: one row per check the core runs, in its order, with the installations to
//choose from and the fixes it offers. The rows come in sections: this computer's own tools first, then one for each of the
//project's platforms, which the core names in each row. Opened as a file, the page is the mockup and stays as it is.
const statusSymbols = { ok: "✔", warning: "⚠", error: "✖", skipped: "–", checking: "…" };
const statusLabels = { ok: "ok", warning: "warning", error: "error", skipped: "not needed", checking: "checking" };

const computerSection = "This computer";

//The list of a section, made the first time the core names it, in the order the sections come
function setupSection(place)
{
    const title = place.section || computerSection;
    const container = document.getElementById("setup-sections");
    const existing = [...container.querySelectorAll("section.setup-section")].find(section => section.dataset.section == title);

    if (existing)
    {
        existing.querySelector("h4 .hint").textContent = place.sectionNote || "";
        return existing.querySelector(".checks");
    }

    const section = document.createElement("section");
    section.className = "setup-section";
    section.dataset.section = title;

    const heading = document.createElement("h4");
    const note = document.createElement("span");
    note.className = "hint";
    note.textContent = place.sectionNote || "";
    heading.append(title, note);

    const list = document.createElement("ul");
    list.className = "checks";
    section.append(heading, list);
    container.append(section);
    return list;
}

//The row of a component, made the first time the core names it, in its section
function setupRow(place)
{
    const existing = [...document.querySelectorAll("#setup-sections li.check[data-component]")].find(row => row.dataset.component == place.component);

    if (existing)
        return existing;

    const row = document.createElement("li");
    row.className = "check checking";
    row.dataset.component = place.component;

    const status = document.createElement("span");
    status.className = "status";

    const name = document.createElement("span");
    name.className = "name";
    name.textContent = place.name || place.component;

    //A tool no build needs: "optional", and "recommended" when it's worth having all the same
    if (place.optional)
    {
        const tag = document.createElement("span");
        tag.className = "hint optional";
        tag.textContent = "recommended" == place.optional ? "optional · recommended" : "optional";
        name.append(tag);
    }

    row.append(status, name, textDetail(""));
    setupSection(place).append(row);
    return row;
}

//After a full run: the rows and sections of platforms the project no longer has go
function removeRowsNotIn(results)
{
    const components = new Set(results.map(result => result.component));

    for (const row of document.querySelectorAll("#setup-sections li.check[data-component]"))
    {
        if (!components.has(row.dataset.component))
            row.remove();
    }

    for (const section of document.querySelectorAll("#setup-sections section.setup-section"))
    {
        if (!section.querySelector("li.check"))
            section.remove();
    }
}

//"3.31.2 · Program Files · on the PATH". One found only on the PATH is named by its folder instead.
function installationLabel(installation)
{
    const folder = installation.path.replace(/[\\/][^\\/]*$/, "");
    const source = "PATH" === installation.source ? folder : installation.source;
    const onPath = installation.isOnPath && "PATH" !== installation.source ? " · on the PATH" : "";
    return installation.version + " · " + source + onPath;
}

function setRowStatus(row, status)
{
    row.className = "check " + status;

    const symbol = row.querySelector(".status");
    symbol.textContent = statusSymbols[status];
    symbol.setAttribute("aria-label", statusLabels[status]);
}

//Replaces the row's detail and fixes with new ones.
function setRowContent(row, detail, actions)
{
    row.querySelector(".detail").replaceWith(detail);

    for (const action of row.querySelectorAll(".action"))
        action.remove();

    row.append(...actions);
}

function textDetail(text)
{
    const detail = document.createElement("span");
    detail.className = "detail";
    detail.textContent = text;
    return detail;
}

function showChecking(place)
{
    const row = setupRow(place);
    setRowStatus(row, "checking");
    setRowContent(row, textDetail("checking…"), []);
}

function showCheck(result)
{
    const row = setupRow(result);
    const detail = document.createElement("span");
    detail.className = "detail";

    if (1 < result.installations.length)
    {
        const select = document.createElement("select");
        select.setAttribute("aria-label", [result.section, result.name || result.component].filter(Boolean).join(" ") + " installation");

        for (const installation of result.installations)
        {
            const option = new Option(installationLabel(installation), installation.path);
            option.title = installation.path;
            select.add(option);
        }

        select.selectedIndex = result.chosenIndex;
        select.addEventListener("change", () => chooseInstallation(result.component, select));
        detail.appendChild(select);
    }
    else if (1 === result.installations.length)
    {
        const installation = result.installations[0];
        const text = document.createElement("span");
        text.textContent = installationLabel(installation);
        text.title = installation.path;
        detail.appendChild(text);
    }

    if (result.detail)
    {
        const hint = document.createElement("span");
        hint.className = 0 === result.installations.length ? "" : "hint";
        hint.textContent = result.detail;
        detail.appendChild(hint);
    }

    setRowStatus(row, result.status);
    setRowContent(row, detail, result.fixes.map(fix => fixAction(result.component, fix)));
    showWaitingFixes(row);
}

//Saves the choice for this computer; the core checks the component again, with what depends on it.
async function chooseInstallation(component, select)
{
    select.disabled = true;

    try
    {
        showCheck(await HostBridge.request("setup.choose", { component: component, path: select.value }));
    }
    catch (error)
    {
        select.disabled = false;
        select.title = "Not saved: " + error.message;
    }
}

//A fix shows its command first and runs only on a click. A link opens its page. A fix that waits for another one (an
//install after its dry run) stays hidden until that one ran.
function fixAction(component, fix)
{
    if ("link" == fix.kind)
    {
        const link = document.createElement("a");
        link.className = "action";
        link.href = fix.command;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = fix.label;
        return link;
    }

    const action = document.createElement("details");
    action.className = "action";
    action.dataset.fix = fix.id;

    if (fix.after)
        action.dataset.after = fix.after;

    const summary = document.createElement("summary");
    summary.textContent = fix.label;

    const command = document.createElement("code");
    command.textContent = fix.command;

    const note = document.createElement("span");
    note.className = "hint";
    note.textContent = "terminal" == fix.kind
        ? "Opens a terminal window, where a password or elevation prompt can be answered. Setup checks again once it's closed."
        : "environment" == fix.kind ? "Sets it for your user account." : "Runs quietly and shows what it prints.";

    const run = document.createElement("button");
    run.type = "button";
    run.textContent = "Run";
    run.addEventListener("click", () => runFix(component, fix, action, run));

    action.append(summary, command, note, run);
    return action;
}

function showWaitingFixes(row)
{
    for (const action of row.querySelectorAll(".action[data-after]"))
        action.hidden = !row.querySelector('.action[data-fix="' + action.dataset.after + '"]')?.classList.contains("ran");
}

async function runFix(component, fix, action, button)
{
    button.disabled = true;
    button.textContent = "terminal" == fix.kind ? "Waiting for the terminal…" : "Running…";
    action.querySelector("pre")?.remove();

    try
    {
        const outcome = await HostBridge.request("setup.runFix", { component: component, fixId: fix.id });

        if (outcome.output)
        {
            const output = document.createElement("pre");
            output.textContent = outcome.output.trim();
            action.append(output);
        }

        if (outcome.isDone)
        {
            action.classList.add("ran");
            showWaitingFixes(action.closest("li.check"));
        }
    }
    catch (error)
    {
        const output = document.createElement("pre");
        output.textContent = error.message;
        action.append(output);
    }
    finally
    {
        //A terminal or environment fix is followed by a new check, which replaces the row; the button stays for a capture.
        button.disabled = false;
        button.textContent = "Run";
    }
}

function showUnreachable(error)
{
    const rows = document.querySelectorAll("#setup-sections li.check[data-component]");

    for (const row of rows.length ? rows : [setupRow({ component: "Core" })])
    {
        setRowStatus(row, "error");
        setRowContent(row, textDetail("The core can't be reached: " + error.message), []);
    }
}

//The project's platforms the rows were checked for, so a platform ticked in the Project tab gets its section at once.
//null until the Project tab first shows the file, which the checks at start already cover
let checkedPlatforms = null;

//Called by project.js whenever it shows Project.bechaml. Checks again when the platforms changed
function showSetupPlatforms(platforms)
{
    const key = platforms.join(",");
    const isChanged = null !== checkedPlatforms && key != checkedPlatforms;
    checkedPlatforms = key;

    if (isChanged)
        runSetupChecks();
}

async function runSetupChecks()
{
    const button = document.getElementById("setup-search-again");
    button.disabled = true;

    try
    {
        const answer = await HostBridge.request("setup.runChecks");

        for (const result of answer.checks)
            showCheck(result);

        removeRowsNotIn(answer.checks);
    }
    catch (error)
    {
        showUnreachable(error);
    }
    finally
    {
        button.disabled = false;
    }
}

//Opened as a file, the page is the mockup: its rows stay as they are. Served, the core's rows replace them.
if (HostBridge.isAvailable)
{
    document.getElementById("setup-sections").replaceChildren();
    HostBridge.onEvent("setup.checkStarted", showChecking);
    HostBridge.onEvent("setup.checkFinished", showCheck);
    document.getElementById("setup-search-again").addEventListener("click", runSetupChecks);
    HostBridge.ready.then(runSetupChecks);
}