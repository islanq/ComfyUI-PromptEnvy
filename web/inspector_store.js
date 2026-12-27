// Recorded runs, node comparisons and cache statistics. Keep DOM code in inspector.js.
import { imageURL } from "./textgen_outputs.js";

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
        cached:[...run.cached], started:[...run.started], timings:[...run.timings], timestamps:[...run.timestamps],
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
        cached:new Set(run.cached), started:new Set(run.started), timings:new Map(run.timings), timestamps:new Map(run.timestamps),
        delivered:new Map(run.delivered), previews:new Map(run.previews), restored:new Set(run.restored)};
}

function closeTiming(run, now) {
    const timing = run.timings.get(run.currentNode);
    if (timing && timing.legacyStart != null && !timing.progress) {
        timing.duration = (timing.duration ?? 0) + Math.max(0, now - timing.legacyStart);
        delete timing.legacyStart;
    }
    run.currentNode = null;
}

function scopeRun(run, targets) {
    if (Array.isArray(targets) && targets.length) {
        const included = new Set(targets.map(String));
        for (const id of included) for (const parent of run.nodes.get(id)?.parents || []) included.add(parent);
        for (const id of run.nodes.keys()) {
            if (!included.has(id) && !run.started.has(id) && run.failed !== id) {
                run.nodes.delete(id);
                run.cached.delete(id);
            }
        }
    }
    for (const id of run.started) {
        if (!run.nodes.has(id)) run.nodes.set(id, {id, label:"Dynamic node", type:"Dynamic node",
            seed:"", inputs:new Map(), parents:new Set()});
    }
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

export const isRecording = () => recording;
export function toggleRecording() { recording = !recording; }
export const hasRuns = () => runs.length > 0;
export function clearRuns() {
    runs.length = 0;
    activeId = null;
}

// Call back when live runs change and when a run is saved. Returns a function that stops both.
export function watchRuns(changed, saved) {
    redraw = changed;
    refreshSaved = saved;
    return () => { redraw = refreshSaved = () => {}; };
}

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
    function begin(detail) {
        if (!recording || !detail?.prompt_id) return;
        const existing = runs.find(run => run.id === detail.prompt_id);
        if (existing) return existing;
        activeId = detail.prompt_id;
        const startedAt = Date.now();
        const workflow = detail.workflow_id ? workflowIdentity({id:detail.workflow_id}) : "";
        const run = {id:activeId, startedAt, startedClock:performance.now(), workflow,
            time:new Date(startedAt).toLocaleString(), cached:new Set(), started:new Set(), timings:new Map(), timestamps:new Map(),
            delivered:new Map(), previews:new Map(), restored:new Set(), state:"Running"};
        runs.unshift(run);
        runs.length = Math.min(12, runs.length);
        redraw();
        void watchHistory(run);
        return run;
    }
    api.addEventListener("execution_start", ({detail}) => begin(detail));

    function startNode(run, id) {
        run.started.add(id);
        if (!run.timestamps.has(id)) run.timestamps.set(id, Date.now());
        if (!run.timings.has(id)) run.timings.set(id, {order:run.timings.size + 1});
        return run.timings.get(id);
    }
    api.addEventListener("progress_state", ({detail}) => {
        const states = Object.entries(detail?.nodes || {});
        const run = runs.find(run => run.id === detail?.prompt_id) ??
            (states.some(([, item]) => item.state === "running") ? begin(detail) : null);
        if (!run || run.state !== "Running") return;
        const now = performance.now();
        let changed = false;
        for (const [id, item] of states) {
            if (item.state === "running") {
                const timing = startNode(run, id);
                if (timing.progressStart == null) {
                    timing.progress = true;
                    timing.progressStart = now;
                    delete timing.legacyStart;
                    changed = true;
                }
            } else if (item.state === "finished" || item.state === "pending" || item.state === "error") {
                changed = finishProgress(run.timings.get(id), now) || changed;
            }
        }
        if (changed) redraw();
    });

    function finishProgress(timing, now) {
        if (timing?.progressStart == null) return false;
        timing.duration = (timing.duration ?? 0) + Math.max(0, now - timing.progressStart);
        delete timing.progressStart;
        return true;
    }
    api.addEventListener("execution_cached", ({detail}) => {
        const run = runs.find(r => r.id === detail?.prompt_id);
        if (!run) return;
        for (const value of detail.nodes || []) {
            const id = String(value);
            run.cached.add(id);
            if (!run.timestamps.has(id)) run.timestamps.set(id, Date.now());
        }
        redraw();
    });
    api.addEventListener("executing", ({detail}) => {
        // Comfy's frontend may normalize the payload to just a node ID.
        const run = runs.find(r => r.id === (detail?.prompt_id ?? activeId)) ?? begin(detail);
        const id = typeof detail === "object" ? detail?.node : detail;
        if (!run || run.state !== "Running") return;
        const current = id == null ? null : String(id);
        if (run.currentNode === current) return;
        const now = performance.now();
        closeTiming(run, now);
        if (current == null) return;
        const timing = startNode(run, current);
        if (!timing.progress) timing.legacyStart = now;
        run.currentNode = current;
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
    async function getHistory(id) {
        const response = await api.fetchApi("/history/" + encodeURIComponent(id), {
            cache:"no-store", signal:AbortSignal.timeout(5000),
        });
        if (response.ok) return (await response.json())[id];
    }
    async function watchHistory(run) {
        while (runs.includes(run) && run.state === "Running") {
            await new Promise(resolve => setTimeout(resolve, 3000));
            if (!runs.includes(run) || run.state !== "Running") return;
            try {
                const job = await getHistory(run.id);
                if (!job?.status) continue;
                const events = job.status.messages || [];
                const interrupted = events.some(([event]) => event === "execution_interrupted");
                const failed = events.find(([event]) => event === "execution_error")?.[1];
                if (job.status.completed || job.status.status_str === "success" || job.status.status_str === "error" || interrupted) {
                    await finish({prompt_id:run.id, node_id:failed?.node_id},
                        interrupted ? "Interrupted" : job.status.status_str === "error" ? "Failed" : "Completed", job);
                    return;
                }
            } catch { /* Retry after a temporary history request failure. */ }
        }
    }
    async function finish(detail, state, historyJob) {
        const run = runs.find(r => r.id === detail?.prompt_id);
        if (!run || run.state !== "Running") return;
        if (activeId === run.id) activeId = null;
        const now = performance.now();
        closeTiming(run, now);
        if (!historyJob) run.duration = now - run.startedClock;
        for (const timing of run.timings.values()) {
            if (historyJob) delete timing.progressStart;
            else finishProgress(timing, now);
        }
        run.state = state;
        run.failed = String(detail.node_id ?? "");
        redraw();
        for (const delay of [200, 600, 1500]) {
            await new Promise(resolve => setTimeout(resolve, delay));
            if (!runs.includes(run)) return;
            try {
                const job = historyJob ?? await getHistory(run.id);
                const graph = job?.prompt?.[2];
                if (!graph) continue;
                const messages = job.status?.messages || [];
                const start = messages.find(([event]) => event === "execution_start")?.[1]?.timestamp;
                const end = messages.find(([event]) =>
                    ["execution_success","execution_error","execution_interrupted"].includes(event))?.[1]?.timestamp;
                if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
                    run.startedAt = start;
                    run.time = new Date(start).toLocaleString();
                    run.duration = end - start;
                }
                for (const [event, detail] of messages) {
                    if (event !== "execution_cached") continue;
                    for (const value of detail.nodes || []) {
                        const id = String(value);
                        run.cached.add(id);
                        if (!run.timestamps.has(id) && Number.isFinite(detail.timestamp))
                            run.timestamps.set(id, detail.timestamp);
                    }
                }
                const workflow = job.prompt[3]?.extra_pnginfo?.workflow;
                const workflowId = workflowIdentity(workflow, graph);
                run.workflow = workflowId;
                const activeWorkflow = app?.extensionManager?.workflow?.activeWorkflow;
                const activeLabel = activeWorkflow?.filename || activeWorkflow?.path;
                const title = workflowIdentity(app?.graph?.serialize?.()) === workflowId && typeof activeLabel === "string"
                    ? activeLabel : "Workflow";
                run.nodes = summarize(graph);
                scopeRun(run, job.prompt[4]);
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

// Saved workflows and the restored runs of one of them.
export async function savedRuns(api, workflow) {
    const [catalog, data] = await Promise.all([
        inspectorData(api), workflow ? inspectorData(api, {workflow}) : {runs:[]},
    ]);
    return {workflows:catalog.workflows, runs:data.runs.map(restoreRun),
        count:catalog.workflows.find(row => row.id === workflow)?.count || 0};
}

// Saved and live runs of a workflow, newest first. Live runs without a workflow yet belong to the current one.
export function workflowRuns(archived, workflow, current) {
    const live = runs.filter(run => run.workflow === workflow || (!run.workflow && workflow === current));
    return [...new Map([...archived, ...live].map(run => [run.id, run])).values()]
        .sort((a,b) => b.startedAt - a.startedAt);
}

// Nodes seen in a run and what changed since an earlier one. Partial runs have no queue history yet.
export function inspectRun(run, prior, graph) {
    const partial = !run.nodes?.size;
    const nodes = partial ? new Map([...new Set([...run.cached, ...run.started])].map(id => {
        const node = graph?.getNodeById?.(id);
        return [id, {id, label:node?.title || node?.type || "Observed node",
            type:node?.comfyClass || node?.type, seed:"", inputs:new Map(), parents:new Set()}];
    })) : run.nodes;
    return {partial, nodes, changes:compareNodes(nodes, partial ? undefined : prior?.nodes)};
}

export const nodeLabel = row => "#" + row.id + " · " + row.label;

// Rows for the table, sorted by column and narrowed by the filter and search text.
export function inspectorRows(run, {nodes, changes}, {column, direction, filter, search}) {
    const term = search.toLowerCase().trim();
    const sortValue = row => {
        const timing = run.timings.get(row.id);
        return [nodeLabel(row), row.seed || null, timing?.order,
            run.timestamps.get(row.id), timing?.duration, observed(run, row), row.error || changes.get(row.id).join(", ")][column];
    };
    return [...nodes.values()].sort((a,b) => {
        const x = sortValue(a), y = sortValue(b);
        if (x == null || y == null) return (x == null ? 1 : 0) - (y == null ? 1 : 0);
        return direction * (typeof x === "number" ? x - y : String(x).localeCompare(String(y), undefined, {numeric:true}));
    }).map(row => ({row, state:observed(run, row), edits:changes.get(row.id)})).filter(({row, state, edits}) => {
        if (filter === "Seeds and clients" && !(row.seed || row.director || row.client)) return false;
        if (filter === "Changed" && !edits.length) return false;
        if (["Cached", "Started", "Unknown"].includes(filter) && state !== filter) return false;
        return (nodeLabel(row) + " " + row.seed + " " + row.type).toLowerCase().includes(term);
    });
}

// Milliseconds a node has run, including time still being measured.
export function nodeDuration(timing) {
    const start = timing?.progressStart ?? timing?.legacyStart;
    return start == null ? timing?.duration : (timing.duration ?? 0) + performance.now() - start;
}

const dayLength = 86_400_000;
const dayLabel = time => new Date(time).toISOString().slice(0,10);

// First and last UTC day of a dashboard period, given saved runs from newest to oldest.
export function dashboardPeriod(period, saved) {
    const today = Math.floor(Date.now() / dayLength) * dayLength;
    if (period !== "recent") return {firstDay:today - (Number(period) - 1) * dayLength, lastDay:today};
    const day = run => Math.floor((run?.startedAt ?? today) / dayLength) * dayLength;
    return {firstDay:day(saved.at(-1)), lastDay:day(saved[0])};
}

export function runsInPeriod(saved, {firstDay, lastDay}) {
    return saved.filter(run => run.startedAt >= firstDay && run.startedAt < lastDay + dayLength);
}

function median(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a,b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function cacheStatistics(runs, {firstDay, lastDay}) {
    const days = new Map(), nodes = new Map();
    const totals = {Cached:0, Started:0, Failed:0, Unknown:0};
    const completed = runs.filter(run => run.state === "Completed");
    for (const run of runs) days.set(dayLabel(run.startedAt), (days.get(dayLabel(run.startedAt)) || 0) + 1);
    for (const run of completed) {
        for (const row of run.nodes.values()) {
            const state = observed(run, row);
            totals[state]++;
            if (state !== "Cached" && state !== "Started") continue;
            const key = JSON.stringify([row.id, row.type]);
            if (!nodes.has(key)) nodes.set(key, {
                label:"#" + row.id + " · " + row.label, cached:0, started:0, times:[],
            });
            const node = nodes.get(key);
            if (state === "Cached") node.cached++;
            else {
                node.started++;
                const duration = run.timings.get(row.id)?.duration;
                if (Number.isFinite(duration)) node.times.push(duration);
            }
        }
    }
    const activity = [];
    for (let time = Math.max(firstDay, lastDay - 29 * dayLength); time <= lastDay; time += dayLength) {
        const date = dayLabel(time);
        activity.push([date, days.get(date) || 0]);
    }
    const known = totals.Cached + totals.Started;
    return {
        totals, activity, runs:runs.length, completed:completed.length,
        failed:runs.filter(run => run.state === "Failed").length, activeDays:days.size,
        hitRate:known ? totals.Cached / known : null,
        medianTime:median(completed.map(run => run.duration).filter(Number.isFinite)),
        mostCached:[...nodes.values()].filter(node => node.cached).sort((a,b) => b.cached - a.cached),
        slowest:[...nodes.values()].filter(node => node.times.length)
            .map(node => ({...node, median:median(node.times)})).sort((a,b) => b.median - a.median),
        patterns:findings(runs),
    };
}
