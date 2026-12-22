import { imageURL } from "./textgen_outputs.js";
import {styleClose} from "./ui.js";

export function workflowIdentity(workflow, graph) {
    if (typeof workflow?.id === "string" && workflow.id)
        return "comfy:" + workflow.id.slice(0, 128);
    const topology = Array.isArray(workflow?.nodes)
        ? workflow.nodes.map(node => [String(node.id), node.type, (node.inputs || []).map(port => [port.name, port.link ?? null])])
        : Object.entries(graph || {}).map(([id, node]) => [id, node.class_type,
            Object.entries(node.inputs || {}).filter(([, value]) => Array.isArray(value) &&
                value.length === 2 && Number.isInteger(value[1]) && Object.hasOwn(graph, value[0]))
                .map(([name, [parent, slot]]) => [name, String(parent), slot]).sort()]);
    return topology.length ? "graph:" + signature(topology.sort(([a], [b]) => a.localeCompare(b))) : "";
}

async function inspectorData(api, query, record) {
    const response = await api.fetchApi("/promptenvy/inspector" + (query ? "?" + new URLSearchParams(query) : ""),
        record ? {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(record)}
            : {cache:"no-store"});
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "Inspector storage unavailable");
    return data;
}

function savedRun(run) {
    const {id, startedAt, duration, state, failed, unavailable} = run;
    return {id, startedAt, duration, state, failed, unavailable,
        cached:[...run.cached], started:[...run.started], timings:[...run.timings],
        delivered:[...run.delivered], previews:[...run.previews], restored:[...run.restored],
        nodes:[...(run.nodes?.values() || [])].map(({id, label, type, seed, inputs, parents,
            director, client, directed, group, name, refs, saved}) => ({
            id, label, type, seed, inputs:[...inputs], parents:[...parents],
            director, client, directed, group, name, refs, saved,
        }))};
}

function restoreRun(run) {
    const nodes = new Map(run.nodes.map(row => [row.id, {...row, inputs:new Map(row.inputs), parents:new Set(row.parents)}]));
    return {...run, nodes, time:new Date(run.startedAt).toLocaleString(),
        cached:new Set(run.cached), started:new Set(run.started), timings:new Map(run.timings),
        delivered:new Map(run.delivered), previews:new Map(run.previews), restored:new Set(run.restored)};
}

function closeTiming(run, now) {
    const timing = run.timings.get(run.currentNode);
    if (timing) timing.duration += Math.max(0, now - run.nodeStarted);
    run.currentNode = null;
}

function observed(run, row) {
    return run.failed === row.id ? "Failed" : run.started.has(row.id) ? "Started" :
        run.cached.has(row.id) ? "Cached" : "Unknown";
}

function findings(runs) {
    const totals = new Map();
    let previous;
    for (const run of [...runs].reverse()) {
        if (!run.nodes) continue;
        const changes = compareNodes(run.nodes, previous);
        for (const row of run.nodes.values()) {
            const state = observed(run, row);
            const key = JSON.stringify([row.id, row.type]);
            if (!totals.has(key)) totals.set(key, {label:"#" + row.id + " · " + row.label,
                cached:0, started:0, failed:0, repeated:0, compared:0, timingOutliers:0, times:[]});
            const stats = totals.get(key);
            if (state === "Failed") stats.failed++;
            if (run.state !== "Completed") continue;
            if (state === "Cached") stats.cached++;
            if (state !== "Started") continue;
            stats.started++;
            if (previous?.get(row.id)?.type === row.type) {
                stats.compared++;
                if (!changes.get(row.id).length) stats.repeated++;
            }
            const ms = run.timings.get(row.id)?.duration;
            if (ms == null) continue;
            const sorted = [...stats.times].sort((a,b) => a-b);
            const median = sorted[Math.floor(sorted.length / 2)];
            if (sorted.length >= 5 && ms > Math.max(median * 3, median + 1000)) stats.timingOutliers++;
            stats.times.push(ms);
        }
        if (run.state === "Completed") previous = run.nodes;
    }
    const warnings = [];
    for (const stats of totals.values()) {
        const total = stats.cached + stats.started;
        const add = (count, sample, message) => warnings.push({
            label:stats.label, count, sample, message,
            strength:count >= 10 ? "Strong pattern" : count >= 5 ? "Recurring" : "Early signal",
        });
        if (total >= 3 && stats.cached === total) add(total, total, "Always cached in observed runs");
        if (total >= 3 && stats.started === total) add(total, total, "No cache hits in observed runs");
        if (stats.repeated >= 2) add(stats.repeated, stats.compared, "Reran with no detected input changes");
        if (stats.failed) add(stats.failed, runs.length, "Execution failures");
        if (stats.timingOutliers) add(stats.timingOutliers, stats.times.length, "Unusually slow execution");
    }
    return warnings.sort((a,b) => b.count - a.count || a.label.localeCompare(b.label));
}

// Live diagnostics never modify queue inputs or cache keys.
const runs = [];
let recording = false, activeId, redraw = () => {}, refreshSaved = () => {};

function parseObject(text) {
    try { return JSON.parse(text) ?? {}; } catch { return {}; }
}

function seedLabel(value) {
    if (Number.isSafeInteger(value)) return String(value);
    if (typeof value === "number") return "Outside safe integer range";
    if (typeof value === "string" && /^\d+$/.test(value)) return value;
    return "Unknown";
}

// Retain only comparable signatures for arbitrary node inputs (which may contain secrets).
function signature(value) {
    const text = JSON.stringify(value);
    let a = 5381, b = 2166136261;
    for (let i = 0; i < text.length; i++) {
        a = Math.imul(a, 33) ^ text.charCodeAt(i);
        b = Math.imul(b ^ text.charCodeAt(i), 16777619);
    }
    return text.length + "/" + a + "/" + b;
}

function summarize(graph) {
    const nodes = new Map();
    for (const [id, node] of Object.entries(graph)) {
        const fields = node.inputs || {};
        const client = node.class_type === "EnvyousClient";
        const director = node.class_type === "PromptEnvy";
        const snapshot = client ? parseObject(fields.snapshot) : {};
        const inputs = new Map(), parents = new Set();
        const label = client ? fields.name : node._meta?.title || node.class_type;
        const seeds = [];
        if (client) seeds.push(seedLabel(snapshot.seed) + " · " +
            (fields.mode === "Standalone" ? "standalone" : fields.seed_mode));
        for (const [key, value] of Object.entries(fields)) {
            const link = Array.isArray(value) && value.length === 2 && Number.isInteger(value[1]) &&
                Object.hasOwn(graph, value[0]);
            if (link) parents.add(String(value[0]));
            if (/^(noise_)?seed$/.test(key)) {
                if (link) {
                    const upstream = graph[value[0]];
                    const resolved = upstream.class_type === "EnvyousClient" && value[1] === 1 ?
                        seedLabel(parseObject(upstream.inputs.snapshot).seed) : "Unknown";
                    seeds.push(resolved + " ← #" + value[0]);
                } else seeds.push(seedLabel(value));
            }
            if (client && key === "snapshot") {
                inputs.set("resolved text", signature(snapshot.text ?? null));
                inputs.set("effective seed", signature(snapshot.seed ?? null));
            } else if (director && key === "variables") {
                const state = parseObject(value);
                for (const [name, result] of Object.entries(state.values || {}))
                    inputs.set("{{" + name + "}}", signature(result));
                inputs.set("variable settings", signature(state.definitions ?? value));
                inputs.set("LoRA family", signature(state.family || ""));
                for (const mapping of Array.isArray(state.mappings) ? state.mappings : []) {
                    if (mapping) inputs.set("LoRA " + mapping.name + " · " + mapping.family, signature(mapping));
                }
            } else inputs.set(key, signature(value));
        }
        nodes.set(id, {id, label, type:node.class_type, inputs, parents, client, director,
            group: String(fields.director ?? "Main").trim(), directed:client && fields.mode === "Envyous Client",
            name:fields.name, refs:client ? [...String(fields.template).matchAll(/\{\{([A-Za-z_]\w*)\}\}/g)].map(m=>m[1]) : [],
            seed:seeds.join(", "), error:snapshot.error});
    }
    return nodes;
}

function compareNodes(nodes, previous) {
    const changed = new Map();
    const directors = new Map(), clients = new Map();
    for (const row of nodes.values()) {
        if (row.director) directors.set(row.group, row);
        if (row.directed) clients.set(JSON.stringify([row.group,row.name]), row);
        const old = previous?.get(row.id);
        if (!previous) changed.set(row.id, []);
        else if (old?.type !== row.type) changed.set(row.id, [old ? "Node replaced" : "New node"]);
        else {
            const keys = new Set([...old.inputs.keys(), ...row.inputs.keys()]);
            const changes = [...keys].filter(key => old.inputs.get(key) !== row.inputs.get(key));
            if (row.seed !== old.seed && old.seed) changes.push("previous seed " + old.seed);
            changed.set(row.id, changes);
        }
    }
    // Propagate only through real graph edges. Director references are already resolved
    // at queue time and don't force invalidation of other client branches.
    const affected = new Set([...nodes.keys()].filter(id => changed.get(id).length));
    const children = new Map();
    for (const row of nodes.values()) for (const id of row.parents) {
        if (!children.has(id)) children.set(id, []);
        children.get(id).push(row.id);
    }
    for (const id of affected) for (const child of children.get(id) || []) affected.add(child);
    for (const row of nodes.values()) {
        const changes = changed.get(row.id);
        if (row.directed && previous) {
            const director = directors.get(row.group);
            for (const ref of new Set(row.refs)) {
                const client = clients.get(JSON.stringify([row.group,ref]));
                if (client ? changed.get(client.id).includes("resolved text") :
                    director && changed.get(director.id).includes("{{" + ref + "}}"))
                    changes.push("{{" + ref + "}}");
            }
        }
        for (const id of row.parents) if (affected.has(id)) changes.push("upstream #" + id);
    }
    return changed;
}

export const monitorSetting = "PromptEnvy.History.MonitorCache";

export function setupInspector(api, settings, toggleChanged, app) {
    if (settings) {
        const name = "Start seed and cache monitoring automatically";
        settings.addSetting({id:monitorSetting, name, type:"boolean", defaultValue:false,
            tooltip:"Record observed jobs in your profile on startup. Start and Stop in the inspector affect this session.",
            onChange(enabled) {
                recording = enabled === true;
                toggleChanged(monitorSetting, name, recording);
                redraw();
            }});
        recording = settings.getSettingValue(monitorSetting) === true;
    }
    api.addEventListener("execution_start", ({detail}) => {
        if (!recording || !detail?.prompt_id) return;
        activeId = detail.prompt_id;
        const startedAt = Date.now();
        const workflow = detail.workflow_id ? workflowIdentity({id:detail.workflow_id}) : "";
        runs.unshift({id:activeId, startedAt, startedClock:performance.now(), workflow,
            time:new Date(startedAt).toLocaleString(), cached:new Set(), started:new Set(), timings:new Map(),
            delivered:new Map(), previews:new Map(), restored:new Set(), state:"Running"});
        runs.length = Math.min(12, runs.length);
        redraw();
    });
    api.addEventListener("execution_cached", ({detail}) => {
        const run = runs.find(r => r.id === detail?.prompt_id);
        if (!run) return;
        for (const id of detail.nodes || []) run.cached.add(String(id));
        redraw();
    });
    api.addEventListener("executing", ({detail}) => {
        // Comfy's frontend may normalize the payload to just a node ID.
        const run = runs.find(r => r.id === (detail?.prompt_id ?? activeId));
        const id = typeof detail === "object" ? detail?.node : detail;
        if (!run || run.state !== "Running") return;
        const current = id == null ? null : String(id);
        if (run.currentNode === current) return;
        const now = performance.now();
        closeTiming(run, now);
        if (current == null) return;
        run.started.add(current);
        if (!run.timings.has(current)) run.timings.set(current, {order:run.timings.size + 1, duration:0});
        run.currentNode = current;
        run.nodeStarted = now;
        redraw();
    });
    api.addEventListener("b_preview_with_metadata", ({detail}) => {
        const run = runs.find(r => r.id === detail?.jobId);
        if (!run || detail.displayNodeId == null) return;
        const id = String(detail.displayNodeId);
        run.previews.set(id, (run.previews.get(id) ?? 0) + 1);
    });
    api.addEventListener("promptenvy-display-restored", ({detail}) => {
        const run = runs.find(r => r.id === detail.prompt_id);
        if (!run) return;
        run.restored.add(String(detail.node));
        redraw();
    });
    api.addEventListener("executed", ({detail}) => {
        const run = runs.find(r => r.id === detail?.prompt_id);
        if (!run) return;
        const count = detail.output?.images?.length;
        run.delivered.set(String(detail.node), (detail.envyRecovered ? "Recovered" : "Received") +
            (count ? " · " + count + " image(s)" : ""));
        redraw();
    });
    async function save(run, workflow, label = "Workflow") {
        if (!workflow) return;
        run.workflow = workflow;
        try {
            await inspectorData(api, null, {workflow:{id:workflow, label:label.slice(0,160)}, run:savedRun(run)});
            refreshSaved();
        } catch (error) { run.storageError = error.message; }
        redraw();
    }
    async function finish(detail, state) {
        const run = runs.find(r => r.id === detail?.prompt_id);
        if (!run || run.state !== "Running") return;
        if (activeId === run.id) activeId = null;
        const now = performance.now();
        closeTiming(run, now);
        run.duration = now - run.startedClock;
        run.state = state;
        run.failed = String(detail.node_id ?? "");
        redraw();
        for (const delay of [200, 600, 1500]) {
            await new Promise(resolve => setTimeout(resolve, delay));
            if (!runs.includes(run)) return;
            try {
                const response = await api.fetchApi("/history/" + encodeURIComponent(run.id));
                if (!response.ok) continue;
                const job = (await response.json())[run.id];
                const graph = job?.prompt?.[2];
                if (!graph) continue;
                const workflow = job.prompt[3]?.extra_pnginfo?.workflow;
                const workflowId = workflowIdentity(workflow, graph);
                run.workflow = workflowId;
                const activeWorkflow = app?.extensionManager?.workflow?.activeWorkflow;
                const activeLabel = activeWorkflow?.filename || activeWorkflow?.path;
                const title = workflowIdentity(app?.graph?.serialize?.()) === workflowId && typeof activeLabel === "string"
                    ? activeLabel : "Workflow";
                run.nodes = summarize(graph);
                if (job.outputs) {
                    for (const [id, row] of run.nodes) {
                        const count = job.outputs[id]?.images?.length;
                        const file = job.outputs[id]?.images?.[0];
                        if (file?.filename && row.type === "PreviewImage") row.url = imageURL(api, file);
                        if (count || row.type === "PreviewImage") row.saved = count ?? 0;
                    }
                }
                void save(run, workflowId, title);
                redraw();
                return;
            } catch { /* Queue history can appear after the terminal event. */ }
        }
        run.unavailable = true;
        void save(run, run.workflow);
        redraw();
    }
    for (const [event, state] of [["execution_success","Completed"], ["execution_error","Failed"],
        ["execution_interrupted","Interrupted"]])
        api.addEventListener(event, ({detail}) => finish(detail, state));
}

export function openInspector(enableDragging, api, app) {
    const dialog = document.createElement("dialog");
    dialog.className = "pe-inspector";
    dialog.innerHTML = `<style>
    dialog.pe-inspector {position:fixed!important;inset:0!important;margin:auto!important;transform:none!important;
        width:min(980px,94vw);height:min(650px,90dvh);max-width:96vw;max-height:94dvh;resize:both;
        background:var(--comfy-menu-bg,#222);color:var(--input-text,#eee);border:1px solid #8886;
        border-radius:14px;padding:18px;font:14px/1.5 system-ui;box-sizing:border-box}
    .pe-inspector[open] {display:flex;flex-direction:column;gap:12px}
    .pe-inspector :is(header,nav) {display:flex;align-items:center;flex-wrap:wrap;gap:8px}
    .pe-inspector header {cursor:grab;touch-action:none}
    .pe-inspector strong {font-size:18px;margin-right:auto}
    .pe-inspector :is(button,input,select) {font:inherit;color:inherit;background:var(--comfy-input-bg,#161616);
        padding:6px 9px;border:1px solid #8886;border-radius:7px;max-width:100%}
    .pe-inspector button {cursor:pointer}
    .pe-inspector header > button:first-of-type {background:#286647;color:white}
    .pe-inspector header > button.pe-button-close {color:#f87171;background:transparent;border:0}
    .pe-inspector th button {width:100%;text-align:left;background:transparent;border:0}
    .pe-inspector th[aria-sort=ascending] button::after {content:" ↑"}
    .pe-inspector th[aria-sort=descending] button::after {content:" ↓"}
    .pe-inspector main {overflow:auto;min-height:100px;flex:1}
    .pe-inspector table {width:100%;min-width:640px;table-layout:fixed;border-collapse:collapse;text-align:left}
    .pe-inspector :is(td,th) {padding:9px;overflow-wrap:anywhere;border-bottom:1px solid #8884;vertical-align:top}
    .pe-inspector th {position:sticky;top:0;background:var(--comfy-input-bg,#161616)}
    .pe-inspector td:nth-child(2) {font:13px/1.6 monospace}
    .pe-inspector td[data-state=Cached] {color:#58c799}
    .pe-inspector td[data-state=Started] {color:#80bafe}
    .pe-inspector td[data-state=Failed],.pe-inspector td.changed {color:#edac65}
    </style>
    <header><strong>Seed &amp; cache inspector</strong><button></button><button title="Clear live records in this tab">Clear live</button><button>Close</button></header>
    <nav><label>Workflow <select aria-label="Workflow"></select></label><button data-dashboard>Dashboard</button>
        <small role="status" data-storage></small></nav>
    <section data-diagnostics hidden style="overflow:auto;max-height:36%"><p></p><ul></ul></section>
    <nav><label>Run <select aria-label="Inspected run"></select></label>
        <label>Compare with <select aria-label="Baseline run"></select></label></nav>
    <nav><input type="search" placeholder="Node, ID or seed" aria-label="Find node">
        <select aria-label="Show nodes"><option>All nodes</option><option>Seeds and clients</option>
        <option>Changed</option><option>Cached</option><option>Started</option><option>Unknown</option></select></nav>
    <div role="status" data-run-status></div>
    <main><table><thead><tr><th><button>Node</button></th><th><button>Seed</button></th><th><button>Sequence</button></th><th><button>Time</button></th><th><button>Observed</button></th><th><button>Input changes</button></th></tr></thead><tbody></tbody></table></main>
    <small>Cached means ComfyUI reported a cache hit. Started means execution began. Received means live output arrived. Recovered means output came from job history. Unknown means neither event was observed. Input changes are comparisons, not cache decisions.</small>`;
    const [toggle, clear, close] = dialog.querySelectorAll("button");
    styleClose(close, "Close seed and cache inspector");
    const [workflowPicker, selected, baseline, filter] = dialog.querySelectorAll("select");
    const dashboard = dialog.querySelector("[data-diagnostics]");
    const dashboardButton = dialog.querySelector("[data-dashboard]");
    const storage = dialog.querySelector("[data-storage]");
    const current = workflowIdentity(app?.graph?.serialize?.());
    let archived = [], revision = 0, sortKey = 2, direction = 1;
    workflowPicker.add(new Option("Current workflow", current));
    async function loadSaved() {
        const ticket = ++revision;
        const key = workflowPicker.value;
        try {
            const [catalog, data] = await Promise.all([
                inspectorData(api), key ? inspectorData(api, {workflow:key}) : {runs:[]},
            ]);
            if (ticket !== revision || !dialog.open) return;
            const choices = catalog.workflows.filter(row => row.id !== current).map(row =>
                new Option(row.label + " · " + row.id.slice(-12) + " · " + row.count + " runs", row.id));
            workflowPicker.replaceChildren(new Option("Current workflow", current), ...choices);
            workflowPicker.value = key;
            archived = data.runs.map(restoreRun);
            const count = catalog.workflows.find(row => row.id === key)?.count || 0;
            storage.textContent = count + " saved runs · ComfyUI profile / PromptEnvy / inspector.sqlite3";
        } catch (error) {
            if (ticket !== revision) return;
            storage.textContent = error.message;
        }
        render();
    }
    workflowPicker.onchange = () => { archived = []; render(); void loadSaved(); };
    dashboardButton.onclick = () => {
        dashboard.hidden = !dashboard.hidden;
        dashboardButton.setAttribute("aria-expanded", String(!dashboard.hidden));
        render();
    };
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
        toggle.textContent = recording ? "Stop monitoring" : "Start monitoring";
        clear.disabled = !runs.length;
        const key = workflowPicker.value;
        const live = runs.filter(run => run.workflow === key || (!run.workflow && key === current));
        const available = [...new Map([...archived, ...live].map(run => [run.id, run])).values()]
            .sort((a,b) => b.startedAt - a.startedAt);
        if (!dashboard.hidden) {
            const completed = available.filter(run => run.state === "Completed");
            const hits = completed.reduce((sum, run) => sum + run.cached.size, 0);
            const executions = completed.reduce((sum, run) => sum + run.started.size, 0);
            const percent = hits + executions ? Math.round(100 * hits / (hits + executions)) + "% cache hits" : "No cache observations";
            dashboard.querySelector("p").textContent = available.length + " recent runs · " + completed.length +
                " completed · " + percent;
            const patterns = findings(available);
            const messages = patterns.slice(0,30).map(p =>
                p.strength + " · " + p.label + " · " + p.message + " (" + p.count + "/" + p.sample + ")");
            const latest = messages.length ? messages : ["Patterns appear as more runs are recorded."];
            dashboard.querySelector("ul").replaceChildren(...latest.map(message => {
                const item = document.createElement("li");
                item.textContent = message;
                return item;
            }));
        }
        options(selected, "Latest", available);
        const run = available.find(r => r.id === selected.value) || available[0];
        const older = available.slice(available.indexOf(run) + 1).filter(r => r.nodes?.size);
        options(baseline, "Previous available", older);
        const prior = older.find(r => r.id === baseline.value) || older[0];
        body.replaceChildren();
        if (!run) {
            status.textContent = recording ? "Waiting for the next queued job…" : "Start monitoring, then queue two runs to compare them.";
            return;
        }
        const summary = run.time + " · " + run.state + " · " + run.id.slice(0,8) +
            (run.duration == null ? "" : " · " + (run.duration / 1000).toFixed(2) + " s") +
            (run.storageError ? " · Could not save: " + run.storageError : "");
        const partial = !run.nodes?.size;
        const nodes = partial ? new Map([...new Set([...run.cached, ...run.started])].map(id => {
            const node = key === current ? app?.graph?.getNodeById?.(id) : null;
            return [id, {id, label:node?.title || node?.type || "Observed node",
                type:node?.comfyClass || node?.type, seed:"", inputs:new Map(), parents:new Set()}];
        })) : run.nodes;
        if (!nodes.size) {
            status.textContent = summary + (run.unavailable ? " · Queue history unavailable" : " · Waiting for node events or queue history…");
            return;
        }
        const changes = compareNodes(nodes, partial ? undefined : prior?.nodes);
        const term = search.value.toLowerCase().trim();
        const sortValue = row => {
            const timing = run.timings.get(row.id);
            return ["#" + row.id + " · " + row.label, row.seed || null, timing?.order,
                timing?.duration, observed(run, row), row.error || changes.get(row.id).join(", ")][sortKey];
        };
        headers.forEach((header, i) => header.setAttribute("aria-sort", i !== sortKey ? "none" :
            direction === 1 ? "ascending" : "descending"));
        const rows = [...nodes.values()].sort((a,b) => {
            const x = sortValue(a), y = sortValue(b);
            if (x == null || y == null) return (x == null ? 1 : 0) - (y == null ? 1 : 0);
            return direction * (typeof x === "number" ? x - y : String(x).localeCompare(String(y), undefined, {numeric:true}));
        });
        for (const row of rows) {
            const state = observed(run, row);
            const edits = changes.get(row.id);
            if (filter.selectedIndex === 1 && !(row.seed || row.director || row.client)) continue;
            if (filter.selectedIndex === 2 && !edits.length) continue;
            if (filter.selectedIndex > 2 && state !== filter.value) continue;
            const label = "#" + row.id + " · " + row.label;
            if (!(label + " " + row.seed + " " + row.type).toLowerCase().includes(term)) continue;
            const tr = body.insertRow();
            tr.insertCell().textContent = label;
            tr.insertCell().textContent = row.seed || "—";
            const timing = run.timings.get(row.id);
            tr.insertCell().textContent = timing?.order ?? "—";
            tr.insertCell().textContent = timing ? (timing.duration / 1000).toFixed(3) + " s" : "—";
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
    toggle.onclick = () => { recording = !recording; render(); };
    clear.onclick = () => { runs.length = 0; activeId = null; render(); };
    close.onclick = () => dialog.close();
    selected.onchange = baseline.onchange = filter.onchange = search.oninput = render;
    redraw = render;
    refreshSaved = loadSaved;
    dialog.onclose = () => { revision++; redraw = refreshSaved = () => {}; dialog.remove(); };
    document.body.append(dialog);
    dialog.showModal();
    enableDragging(dialog);
    render();
    void loadSaved();
}
