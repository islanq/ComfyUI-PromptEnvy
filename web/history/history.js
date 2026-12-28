// Prompt history: its settings, the window that lists recorded runs, and personal suggestions trained from them.
// Each run is drawn by history_card.js and compared in history_comparison.js.
import { button, element, field, iconButton, isOn, searchBox, setToggle } from "../shared/components.js";
import { showWarning } from "../shared/console.js";
import { noRuns, openDashboard } from "./dashboard.js";
import { historyCard } from "./history_card.js";
import { historyComparison } from "./history_comparison.js";
import { forgetPersonal, personalIndex, recordId, recordRuns, refreshLearning, request, trackJobs, trainPersonal, weightId } from "./history_store.js";
import { icon } from "../shared/icons.js";
import { downloadJSON, readChosenFile } from "../shared/save_notice.js";
import { createModal, loadUIStyles, openModal } from "../shared/ui.js";

// Train or forget the personal suggestions for one side of a node.
export function personalControls(panel, node, side, api, reopen) {
    const lab = personalIndex(node, side);
    const status = element("p", {role:"status", textContent:lab?.fallback || ""});
    const train = button("Train personal", async () => {
        train.disabled = forget.disabled = true;
        status.textContent = "Analyzing " + side + " prompts locally…";
        try {
            await trainPersonal(api, node, side);
            if (panel.open) reopen();
        } catch (error) {
            status.textContent = error.message;
        } finally {
            train.disabled = forget.disabled = false;
        }
    }, {icon:"brain", kind:"direct"});
    const forget = button("Forget personal", () => { forgetPersonal(node, side); reopen(); }, {icon:"trash", kind:"remove", hidden:!lab});
    panel.querySelector("header").after(element("details", {className:"pe-personal"},
        element("summary", {textContent:lab
            ? "Personal · " + lab.documents + " tag sets · " + lab.boosted + " boosted · " +
                (lab.trained ? lab.trained.dimensions + " dimensions" : "Statistics only")
            : "Personal · Train from history"}),
        element("p", {textContent:"Use up to 500 recent eligible runs across models on this server. Only this side and node, until reload. Retrain after new runs."}),
        element("div", {className:"pe-suggestion-tools"}, train, forget), status));
}

export function setupHistory(app, api, warn, announceSetting) {
    trackJobs(app, api, warn);
    app.ui.settings.addSetting({
        onChange:enabled => announceSetting?.(recordId, "Record executed prompts", enabled),
        id: recordId, type: "boolean", defaultValue: false, name: "Record executed prompts",
        tooltip: "Save prompt pairs to SQLite on this ComfyUI server when this browser receives results.",
    });
    app.ui.settings.addSetting({
        id:"PromptEnvy.History.Personal", type:"slider", defaultValue:50, name:"Personal training influence",
        attrs:{min:0, max:100, step:5}, tooltip:"Influence of manually trained personal indexes. Zero mutes them.",
    });
    app.ui.settings.addSetting({
        id: weightId, type: "slider", defaultValue: 0, name: "History influence",
        attrs: {min: 0, max: 100, step: 5},
        tooltip: "Boost tags from the last 20 recorded prompts. Zero disables history learning.",
        onChange: () => queueMicrotask(() => refreshLearning(app, api, warn)),
    });
    refreshLearning(app, api, warn);
}

export function attachHistory(node, app, api, apply, enableDragging) {
    const warn = detail => showWarning(app, detail);
    const previous = node.onExecuted;
    node.onExecuted = function(message, ...args) {
        previous?.call(this, message, ...args);
        recordRuns(app, api, node, message, warn);
    };
    node.promptEnvyOpenHistory = () => openHistory(node, app, api, apply, enableDragging, warn);
    node.addWidget("button", "Prompt history", null, node.promptEnvyOpenHistory, {serialize: false});
}

async function openHistory(node, app, api, apply, enableDragging, warn) {
    await loadUIStyles();
    const pageSize = 20;
    let offset = 0, version = 0, typing;

    const search = field("input", "Search history", {type:"search", placeholder:"Search prompts or tags",
        oninput:() => { clearTimeout(typing); typing = setTimeout(load, 300); }});
    const favorites = button("Favorites", () => { setToggle(favorites, !isOn(favorites)); load(); },
        {icon:"heart", kind:"remove", title:"Show favorites only", ariaPressed:"false"});
    const file = element("input", {type:"file", accept:".json,.jsonl,.csv,.txt,.md", hidden:true, onchange:importFile});
    const status = element("p", {role:"status"});
    const main = element("main");
    const back = button("Previous", () => load(offset - pageSize), {icon:"arrow-left"});
    const next = button("Next", () => load(offset + pageSize), {icon:"arrow-right"});
    const pages = element("footer", {}, back, next);

    const dialog = createModal("Prompt history", "pe-history", "Close prompt history");
    dialog.querySelector("header").prepend(icon("clock-counter-clockwise", "keep"));
    const learn = () => refreshLearning(app, api, warn);
    const view = {
        node, app, api, apply, enableDragging, warn, dialog, status, learn,
        // The image each entry shows, by entry ID.
        positions:new Map(),
        favoritesOnly:() => isOn(favorites),
        reload:() => load(offset),
    };
    view.comparison = historyComparison(view);
    dialog.append(element("div", {className:"pe-history-bar"}, dialog.querySelector("header"),
        element("form", {onsubmit:event => { event.preventDefault(); clearTimeout(typing); load(); }},
            searchBox(search), favorites,
            iconButton("download-simple", "Import file", () => file.click()),
            iconButton("export", "Export JSON", exportAll),
            button("Dashboard", () => openDashboard(api, enableDragging, app), {icon:"chart-bar", kind:"keep"}), file)),
    status, view.comparison.panel, main, pages);

    async function load(start = 0) {
        const ticket = ++version;
        status.textContent = "Loading…";
        try {
            const data = await request(api, "GET", {q: search.value, favorites: +isOn(favorites), offset: start});
            if (ticket !== version) return;
            if (!data.entries.length && start) return load(start - pageSize);
            offset = start;
            const recording = app.ui.settings.getSettingValue(recordId);
            const unused = !data.entries.length && !search.value && !isOn(favorites);
            main.replaceChildren(...unused ? [noRuns(app, load)] : data.entries.map(entry => historyCard(view, entry)));
            pages.hidden = !start && !data.more;
            status.textContent = unused ? "" : !data.entries.length ? "No matching prompts." : pages.hidden ? "" : "Page " + (1 + start / pageSize);
            if (!recording && !unused)
                status.textContent += (status.textContent && " ") + "Recording is off. Enable it in Settings → PromptEnvy → History.";
            back.disabled = !offset;
            next.disabled = !data.more;
            dialog.scrollTop = 0;
        } catch (error) { status.textContent = "History unavailable. " + error.message; }
    }

    async function importFile() {
        try {
            const chosen = await readChosenFile(file);
            if (!chosen) return;
            const result = await request(api, "POST", {action: "import", ...chosen});
            search.value = "";
            setToggle(favorites, false);
            await load();
            learn();
            status.textContent = "Imported " + result.changed + " entries. Duplicates were skipped.";
        } catch (error) { status.textContent = error.message; }
    }
    async function exportAll() {
        try { downloadJSON(await request(api, "GET", {export: "1"}), "promptenvy-history.json"); }
        catch (error) { status.textContent = error.message; }
    }
    openModal(dialog, enableDragging);
    load();
}
