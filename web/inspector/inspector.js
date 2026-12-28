import { addElement, button, iconButton, iconSelect, panelSection, setLabel, statTiles } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { inspectRun, inspectorRows, nodeDuration, nodeLabel, workflowIdentity } from "./inspector_nodes.js";
import { cacheStatistics, dashboardPeriod, runsInPeriod } from "./inspector_statistics.js";
import { clearRuns, hasRuns, isRecording, savedRuns, toggleRecording, watchRuns, workflowRuns } from "./inspector_store.js";
import { createModal, loadUIStyles, openModal } from "../shared/ui.js";

function dashboardSeconds(value) {
    return value == null ? "—" : (value / 1000).toFixed(2) + " s";
}

function dashboardRank(section, label, detail, fraction) {
    const row = addElement(section, "div", "", "rank");
    addElement(row, "span", label);
    addElement(row, "small", detail);
    if (fraction != null) addElement(row, "i").style.width = (100 * fraction) + "%";
}

function renderCacheDashboard(main, statistics) {
    const {totals, activity, mostCached, slowest, patterns} = statistics;
    main.append(statTiles([
        ["Runs", statistics.runs, "play", "keep"], ["Completed", statistics.completed, "check-circle", "write"],
        ["Failed", statistics.failed, "warning-circle", "remove"], ["Active days", statistics.activeDays, "calendar-blank", "refine"],
        ["Cache hit rate", statistics.hitRate == null ? "—" : Math.round(100 * statistics.hitRate) + "%", "database", "write"],
        ["Median run time", dashboardSeconds(statistics.medianTime), "timer", "direct"]]));

    const grid = addElement(main, "div", "", "grid");
    function section(...heading) {
        return grid.appendChild(panelSection(...heading));
    }
    const chart = section("Daily runs · UTC", "chart-bar", "keep");
    const bars = addElement(chart, "div", "", "days");
    const caption = addElement(chart, "small", activity[0][0] + " – " + activity.at(-1)[0]);
    caption.setAttribute("aria-live", "polite");
    const max = Math.max(1, ...activity.map(([, count]) => count));
    for (const [date, count] of activity) {
        const bar = addElement(bars, "button");
        bar.type = "button";
        bar.title = date + " · " + count + (count === 1 ? " run" : " runs");
        bar.setAttribute("aria-label", bar.title);
        bar.onclick = bar.onfocus = bar.onmouseenter = () => caption.textContent = bar.title;
        addElement(bar, "i").style.height = (count / max * 100) + "%";
    }

    const cache = section("Cache activity · completed runs", "database", "write");
    const maxObservations = Math.max(1, ...Object.values(totals));
    for (const [label, count] of [["Cache hits",totals.Cached], ["Executed",totals.Started], ["Unknown",totals.Unknown]])
        dashboardRank(cache, label, count, count / maxObservations);
    addElement(cache, "small", "Unknown nodes are excluded from the hit rate.");

    const hits = section("Most cache hits", "lightning", "write");
    if (!mostCached.length) addElement(hits, "p", "No cache hits in this period.");
    for (const node of mostCached.slice(0,8))
        dashboardRank(hits, node.label, node.cached + " of " + (node.cached + node.started), node.cached / mostCached[0].cached);

    const time = section("Slowest nodes · median execution time", "timer", "direct");
    if (!slowest.length) addElement(time, "p", "No node timings in this period.");
    for (const node of slowest.slice(0,8))
        dashboardRank(time, node.label, dashboardSeconds(node.median) + " · " + node.times.length + " measured",
            node.median / Math.max(1, slowest[0].median));

    const observations = section("Observed patterns", "eye", "refine");
    if (!patterns.length) addElement(observations, "p", "Patterns appear as more runs are recorded.");
    for (const warning of patterns.slice(0,12)) {
        dashboardRank(observations, warning.label, warning.strength + " · " + warning.count + "/" + warning.sample);
        addElement(observations, "small", warning.message);
    }
}

async function openCacheDashboard(api, current, enableDragging) {
    await loadUIStyles();
    if (document.querySelector(".pe-cache-dashboard[open]")) return;
    const panel = createModal("Seed & cache dashboard", "pe-history pe-dashboard pe-cache-dashboard", "Close cache dashboard");
    panel.insertAdjacentHTML("beforeend", `<div class="pe-history-bar"><div class="controls">
        <label>Workflow <select aria-label="Dashboard workflow"></select></label>
        <select aria-label="Dashboard period"><option value="7">Last 7 days</option>
            <option value="30" selected>Last 30 days</option><option value="recent">Latest 100 runs</option></select>
        </div></div><p role="status"></p><main></main>`);
    const heading = panel.querySelector("header");
    heading.prepend(icon("database", "write"));
    panel.querySelector(".pe-history-bar").prepend(heading);
    const [picker, period] = panel.querySelectorAll("select");
    const refresh = iconButton("arrows-clockwise", "Refresh", load);
    const controls = panel.querySelector(".controls");
    controls.append(iconSelect("calendar-blank", period), refresh);
    const status = panel.querySelector("[role=status]");
    const main = panel.querySelector("main");
    let revision = 0, saved = [], savedCount = 0;
    picker.add(new Option("Current workflow", current));

    function render() {
        main.replaceChildren();
        const days = dashboardPeriod(period.value, saved);
        const runs = runsInPeriod(saved, days);
        if (!runs.length) {
            status.textContent = "No saved runs in this period. Choose another period or start monitoring and queue a run.";
            return;
        }
        status.textContent = (savedCount > saved.length ? "Based on the latest 100 saved runs. " : "") +
            "Node timing and cache counts use completed runs.";
        renderCacheDashboard(main, cacheStatistics(runs, days));
    }
    async function load() {
        const ticket = ++revision;
        const key = picker.value;
        saved = [];
        savedCount = 0;
        main.replaceChildren();
        status.textContent = "Reading saved runs…";
        period.disabled = true;
        try {
            const {workflows, runs, count} = await savedRuns(api, key);
            if (ticket !== revision || !panel.open) return;
            picker.replaceChildren(new Option("Current workflow", current), ...workflows
                .filter(row => row.id !== current).map(row =>
                    new Option(row.label + " · " + row.id.slice(-12) + " · " + row.count + " runs", row.id)));
            picker.value = key;
            saved = runs;
            savedCount = count;
            render();
        } catch (error) {
            if (ticket !== revision || !panel.open) return;
            status.textContent = error.message;
        } finally {
            if (ticket === revision) period.disabled = false;
        }
    }
    picker.onchange = load;
    period.onchange = render;
    panel.addEventListener("close", () => { revision++; });
    openModal(panel, enableDragging);
    void load();
}

const observationTime = new Intl.DateTimeFormat(undefined, {
    hour:"2-digit", minute:"2-digit", second:"2-digit", fractionalSecondDigits:3,
});

export async function openInspector(enableDragging, api, app) {
    await loadUIStyles();
    const dialog = createModal("Seed & cache inspector", "pe-panel pe-inspector", "Close seed and cache inspector");
    dialog.dataset.layout = "PromptEnvy.pe-inspector.layout.v1";
    const toggle = button("", () => { toggleRecording(); render(); }, {className:"pe-button-primary"});
    const clear = button("Clear live", () => { clearRuns(); render(); }, {icon:"broom", title:"Clear live records in this tab"});
    dialog.querySelector("header").prepend(icon("fingerprint", "refine"));
    dialog.querySelector(".pe-button-close").before(toggle, clear);
    dialog.insertAdjacentHTML("beforeend", `<nav><label>Workflow <select aria-label="Workflow"></select></label><button data-dashboard></button>
        <small role="status" data-storage></small></nav>
    <nav><label>Run <select aria-label="Inspected run"></select></label>
        <label>Compare with <select aria-label="Baseline run"></select></label></nav>
    <nav><input type="search" placeholder="Node, ID or seed" aria-label="Find node">
        <select aria-label="Show nodes"><option>All nodes</option><option>Seeds and clients</option>
        <option>Changed</option><option>Cached</option><option>Started</option><option>Unknown</option></select></nav>
    <div role="status" data-run-status></div>
    <main><table><thead><tr><th><button>Node</button></th><th><button>Seed</button></th><th><button>Sequence</button></th><th><button>Timestamp</button></th><th><button>Execution time</button></th><th><button>Observed</button></th><th><button>Input changes</button></th></tr></thead><tbody></tbody></table></main>
    <small>Cached means ComfyUI reported a cache hit. Started means execution began. Received means live output arrived. Recovered means output came from job history. Unknown means neither event was observed. Input changes are comparisons, not cache decisions.</small>`);
    const [workflowPicker, selected, baseline, filter] = dialog.querySelectorAll("select");
    const dashboardButton = dialog.querySelector("[data-dashboard]");
    setLabel(dashboardButton, "chart-bar", "Dashboard", "keep");
    const storage = dialog.querySelector("[data-storage]");
    const current = workflowIdentity(app?.graph?.serialize?.());
    let archived = [], revision = 0, sortKey = 2, direction = 1;
    workflowPicker.add(new Option("Current workflow", current));
    async function loadSaved() {
        const ticket = ++revision;
        const key = workflowPicker.value;
        try {
            const {workflows, runs, count} = await savedRuns(api, key);
            if (ticket !== revision || !dialog.open) return;
            const choices = workflows.filter(row => row.id !== current).map(row =>
                new Option(row.label + " · " + row.id.slice(-12) + " · " + row.count + " runs", row.id));
            workflowPicker.replaceChildren(new Option("Current workflow", current), ...choices);
            workflowPicker.value = key;
            archived = runs;
            storage.textContent = count + " saved runs · ComfyUI profile / PromptEnvy / inspector.sqlite3";
        } catch (error) {
            if (ticket !== revision) return;
            storage.textContent = error.message;
        }
        render();
    }
    workflowPicker.onchange = () => { archived = []; render(); void loadSaved(); };
    dashboardButton.onclick = () => openCacheDashboard(api, current, enableDragging);
    const headers = [...dialog.querySelectorAll("th")];
    headers.forEach((header, index) => header.querySelector("button").onclick = () => {
        direction = index === sortKey ? -direction : 1;
        sortKey = index;
        render();
    });
    const search = dialog.querySelector("input"), status = dialog.querySelector("[data-run-status]");
    const body = dialog.querySelector("tbody");
    function options(select, label, choices) {
        const old = select.value;
        select.replaceChildren(new Option(label, ""), ...choices.map(r =>
            new Option(r.time + " · " + r.id.slice(0,8) + " · " + r.state, r.id)));
        if (choices.some(r => r.id === old)) select.value = old;
    }
    function render() {
        setLabel(toggle, isRecording() ? "stop" : "play", isRecording() ? "Stop monitoring" : "Start monitoring");
        clear.disabled = !hasRuns();
        const key = workflowPicker.value;
        const available = workflowRuns(archived, key, current);
        options(selected, "Latest", available);
        const run = available.find(r => r.id === selected.value) || available[0];
        const older = available.slice(available.indexOf(run) + 1).filter(r => r.nodes?.size);
        options(baseline, "Previous available", older);
        const prior = older.find(r => r.id === baseline.value) || older[0];
        body.replaceChildren();
        if (!run) {
            status.textContent = isRecording() ? "Waiting for the next queued job…" : "Start monitoring, then queue two runs to compare them.";
            return;
        }
        const summary = run.time + " · " + run.state + " · " + run.id.slice(0,8) +
            (run.duration == null ? "" : " · " + (run.duration / 1000).toFixed(2) + " s") +
            (run.storageError ? " · Could not save: " + run.storageError : "");
        const inspected = inspectRun(run, prior, key === current ? app?.graph : null);
        const {nodes, partial} = inspected;
        if (!nodes.size) {
            status.textContent = summary + (run.unavailable ? " · Queue history unavailable" : " · Waiting for node events or queue history…");
            return;
        }
        headers.forEach((header, i) => header.setAttribute("aria-sort", i !== sortKey ? "none" :
            direction === 1 ? "ascending" : "descending"));
        const rows = inspectorRows(run, inspected, {column:sortKey, direction, filter:filter.value, search:search.value});
        for (const {row, state, edits} of rows) {
            const tr = body.insertRow();
            tr.insertCell().textContent = nodeLabel(row);
            tr.insertCell().textContent = row.seed || "—";
            const timing = run.timings.get(row.id);
            tr.insertCell().textContent = timing?.order ?? "—";
            const stamp = run.timestamps.get(row.id);
            const timestamp = tr.insertCell();
            timestamp.textContent = stamp == null ? "—" : observationTime.format(stamp);
            if (stamp != null) timestamp.title = new Date(stamp).toLocaleString();
            const duration = nodeDuration(timing);
            tr.insertCell().textContent = duration == null ? "—" : (duration / 1000).toFixed(3) + " s";
            const observationCell = tr.insertCell();
            observationCell.dataset.state = state;
            observationCell.textContent = [state, run.delivered.get(row.id),
                run.previews.has(row.id) ? "Preview frames " + run.previews.get(row.id) : "",
                run.restored.has(row.id) ? "Display refreshed" : "",
                row.saved == null ? "" : "History images " + row.saved].filter(Boolean).join(" · ");
            if (row.url) {
                const link = document.createElement("a");
                link.href = row.url;
                link.target = "_blank";
                link.rel = "noopener";
                link.textContent = "Open image";
                observationCell.append(" · ", link);
            }
            const diff = tr.insertCell();
            if (edits.length || row.error) diff.className = "changed";
            diff.textContent = row.error || edits.join(", ") || (partial ? "Awaiting queue history" : prior ? "Unchanged" : "No baseline");
        }
        status.textContent = summary + " · " + body.rows.length + " of " + nodes.size + (partial ? " observed nodes" : " nodes") +
            (prior ? " · vs " + prior.time + " · " + prior.id.slice(0,8) : "");
    }
    selected.onchange = baseline.onchange = filter.onchange = search.oninput = render;
    const stopWatching = watchRuns(render, loadSaved);
    dialog.addEventListener("close", () => { revision++; stopWatching(); });
    openModal(dialog, enableDragging);
    render();
    void loadSaved();
}
