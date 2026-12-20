import { imageURL } from "./textgen_outputs.js";
// Diagnostics are local to this tab. Never modify queue inputs or cache keys.
const runs = [];
let recording = false, activeId, redraw = () => {};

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

export function setupInspector(api, settings, toggleChanged) {
    if (settings) {
        const name = "Start seed and cache monitoring automatically";
        settings.addSetting({id:monitorSetting, name, type:"boolean", defaultValue:false,
            tooltip:"Track the last 12 jobs in this tab on startup. Start and Stop in the inspector only affect this session.",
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
        runs.unshift({id:activeId, time:new Date().toLocaleTimeString(), cached:new Set(), started:new Set(), delivered:new Map(), previews:new Map(), restored:new Set(), state:"Running"});
        runs.length = Math.min(12, runs.length);
        redraw();
    });
    api.addEventListener("execution_cached", ({detail}) => {
        const run = runs.find(r => r.id === detail?.prompt_id);
        if (run) for (const id of detail.nodes || []) run.cached.add(String(id));
    });
    api.addEventListener("executing", ({detail}) => {
        // Comfy's frontend may normalize the payload to just a node ID.
        const run = runs.find(r => r.id === (detail?.prompt_id ?? activeId));
        const id = typeof detail === "object" ? detail?.node : detail;
        if (run && id != null) run.started.add(String(id));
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
    async function finish(detail, state) {
        const run = runs.find(r => r.id === detail?.prompt_id);
        if (!run || run.state !== "Running") return;
        if (activeId === run.id) activeId = null;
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
                run.nodes = summarize(graph);
                if (job.outputs) {
                    for (const [id, row] of run.nodes) {
                        const count = job.outputs[id]?.images?.length;
                        const file = job.outputs[id]?.images?.[0];
                        if (file?.filename && row.type === "PreviewImage") row.url = imageURL(api, file);
                        if (count || row.type === "PreviewImage") row.saved = count ?? 0;
                    }
                }
                redraw();
                return;
            } catch { /* Queue history can appear after the terminal event. */ }
        }
        run.unavailable = true;
        redraw();
    }
    for (const [event, state] of [["execution_success","Completed"], ["execution_error","Failed"],
        ["execution_interrupted","Interrupted"]])
        api.addEventListener(event, ({detail}) => finish(detail, state));
}

export function openInspector(enableDragging) {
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
    .pe-inspector button:first-of-type {background:#286647;color:white}
    .pe-inspector main {overflow:auto;min-height:100px;flex:1}
    .pe-inspector table {width:100%;min-width:640px;table-layout:fixed;border-collapse:collapse;text-align:left}
    .pe-inspector :is(td,th) {padding:9px;overflow-wrap:anywhere;border-bottom:1px solid #8884;vertical-align:top}
    .pe-inspector th {position:sticky;top:0;background:var(--comfy-input-bg,#161616)}
    .pe-inspector td:nth-child(2) {font:13px/1.6 monospace}
    .pe-inspector td[data-state=Cached] {color:#58c799}
    .pe-inspector td[data-state=Started] {color:#80bafe}
    .pe-inspector td[data-state=Failed],.pe-inspector td.changed {color:#edac65}
    </style>
    <header><strong>Seed &amp; cache inspector</strong><button></button><button>Clear</button><button>Close</button></header>
    <small>Tracks the last 12 jobs in this tab until reload. Monitoring continues when this window closes.</small>
    <nav><label>Run <select aria-label="Inspected run"></select></label>
        <label>Compare with <select aria-label="Baseline run"></select></label></nav>
    <nav><input type="search" placeholder="Node, ID or seed" aria-label="Find node">
        <select aria-label="Show nodes"><option>All nodes</option><option>Seeds and clients</option>
        <option>Changed</option><option>Cached</option><option>Started</option><option>Unknown</option></select></nav>
    <div role="status"></div>
    <main><table><thead><tr><th>Node</th><th>Seed</th><th style="width:15%">Observed</th><th style="width:35%">Input changes</th></tr></thead><tbody></tbody></table></main>
    <small>Cached means ComfyUI reported a cache hit. Started means execution began. Received means live output arrived. Recovered means output came from job history. Unknown means neither event was observed. Input changes are comparisons, not cache decisions.</small>`;
    const [toggle, clear, close] = dialog.querySelectorAll("button");
    const [selected, baseline, filter] = dialog.querySelectorAll("select");
    const search = dialog.querySelector("input"), status = dialog.querySelector("[role=status]");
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
        options(selected, "Latest", runs);
        const run = runs.find(r => r.id === selected.value) || runs[0];
        const older = runs.slice(runs.indexOf(run) + 1).filter(r => r.nodes);
        options(baseline, "Previous available", older);
        const prior = older.find(r => r.id === baseline.value) || older[0];
        body.replaceChildren();
        if (!run) {
            status.textContent = recording ? "Waiting for the next queued job…" : "Start monitoring, then queue two runs to compare them.";
            return;
        }
        const summary = run.time + " · " + run.state + " · " + run.id.slice(0,8);
        if (!run.nodes) {
            status.textContent = summary + (run.unavailable ? " · Queue history unavailable" : " · Waiting for queue history…");
            return;
        }
        const changes = compareNodes(run.nodes, prior?.nodes);
        const term = search.value.toLowerCase().trim();
        for (const row of run.nodes.values()) {
            const state = run.failed === row.id ? "Failed" : run.started.has(row.id) ? "Started" :
                run.cached.has(row.id) ? "Cached" : "Unknown";
            const edits = changes.get(row.id);
            if (filter.selectedIndex === 1 && !(row.seed || row.director || row.client)) continue;
            if (filter.selectedIndex === 2 && !edits.length) continue;
            if (filter.selectedIndex > 2 && state !== filter.value) continue;
            const label = "#" + row.id + " · " + row.label;
            if (!(label + " " + row.seed + " " + row.type).toLowerCase().includes(term)) continue;
            const tr = body.insertRow();
            tr.insertCell().textContent = label;
            tr.insertCell().textContent = row.seed || "—";
            const observed = tr.insertCell();
            observed.dataset.state = state;
            observed.textContent = [state, run.delivered.get(row.id),
                run.previews.has(row.id) ? "Preview frames " + run.previews.get(row.id) : "",
                run.restored.has(row.id) ? "Display refreshed" : "",
                row.saved == null ? "" : "History images " + row.saved].filter(Boolean).join(" · ");
            if (row.url) {
                const link = document.createElement("a");
                link.href = row.url;
                link.target = "_blank";
                link.rel = "noopener";
                link.textContent = "Open image";
                observed.append(" · ", link);
            }
            const diff = tr.insertCell();
            if (edits.length || row.error) diff.className = "changed";
            diff.textContent = row.error || edits.join(", ") || (prior ? "Unchanged" : "No baseline");
        }
        status.textContent = summary + " · " + body.rows.length + " of " + run.nodes.size + " nodes" +
            (prior ? " · vs " + prior.time + " · " + prior.id.slice(0,8) : "");
    }
    toggle.onclick = () => { recording = !recording; render(); };
    clear.onclick = () => { runs.length = 0; activeId = null; render(); };
    close.onclick = () => dialog.close();
    selected.onchange = baseline.onchange = filter.onchange = search.oninput = render;
    redraw = render;
    dialog.onclose = () => { redraw = () => {}; dialog.remove(); };
    document.body.append(dialog);
    dialog.showModal();
    enableDragging(dialog);
    render();
}
