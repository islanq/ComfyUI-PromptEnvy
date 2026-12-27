// The nodes in a recorded run, what changed since an earlier run, and the rows shown for them.

// Name a workflow by its ID, or by its nodes and wires when it has none. Settings don't change the name.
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

const isLink = (graph, value) => Array.isArray(value) && value.length === 2 && Number.isInteger(value[1]) &&
    Object.hasOwn(graph, value[0]);

// The nodes of a queued job, by ID. Inputs are kept only as signatures.
export function summarize(graph) {
    return new Map(Object.entries(graph).map(([id, node]) => [id, summarizeNode(graph, id, node)]));
}

function summarizeNode(graph, id, node) {
    const fields = node.inputs || {};
    const client = node.class_type === "EnvyousClient";
    const director = node.class_type === "PromptEnvy";
    const snapshot = client ? parseObject(fields.snapshot) : {};
    return {id, label:client ? fields.name : node._meta?.title || node.class_type, type:node.class_type,
        inputs:inputSignatures(fields, snapshot, client, director),
        parents:new Set(Object.values(fields).filter(value => isLink(graph, value)).map(([parent]) => String(parent))),
        client, director, group:String(fields.director ?? "Main").trim(), directed:client && fields.mode === "Envyous Client",
        name:fields.name, refs:client ? [...String(fields.template).matchAll(/\{\{([A-Za-z_]\w*)\}\}/g)].map(m => m[1]) : [],
        seed:seedLabels(graph, fields, snapshot, client).join(", "), error:snapshot.error};
}

// A client counts as changed when its resolved text or seed does. A Director's variables are compared one by one.
function inputSignatures(fields, snapshot, client, director) {
    const inputs = new Map();
    for (const [key, value] of Object.entries(fields)) {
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
    return inputs;
}

function seedLabels(graph, fields, snapshot, client) {
    const seeds = [];
    if (client) seeds.push(seedLabel(snapshot.seed) + " · " +
        (fields.mode === "Standalone" ? "standalone" : fields.seed_mode));
    for (const [key, value] of Object.entries(fields)) {
        if (!/^(noise_)?seed$/.test(key)) continue;
        if (isLink(graph, value)) {
            // Only a client's second output is a seed that the queued job already shows.
            const [parent, slot] = value, upstream = graph[parent];
            const resolved = upstream.class_type === "EnvyousClient" && slot === 1 ?
                seedLabel(parseObject(upstream.inputs.snapshot).seed) : "Unknown";
            seeds.push(resolved + " ← #" + parent);
        } else seeds.push(seedLabel(value));
    }
    return seeds;
}

// Keep the nodes that a partial run could reach, and add those created while it ran.
export function scopeRun(run, targets) {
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

// What each node's inputs changed since the previous run, by node ID.
export function compareNodes(nodes, previous) {
    const changed = new Map([...nodes.values()].map(row => [row.id, previous ? ownChanges(row, previous.get(row.id)) : []]));
    // Propagate only through real graph edges. Director references are already resolved
    // at queue time and don't force invalidation of other client branches.
    const affected = withDownstream(nodes, [...nodes.keys()].filter(id => changed.get(id).length));
    if (previous) addChangedReferences(nodes, changed);
    for (const row of nodes.values())
        for (const id of row.parents) if (affected.has(id)) changed.get(row.id).push("upstream #" + id);
    return changed;
}

function ownChanges(row, old) {
    if (old?.type !== row.type) return [old ? "Node replaced" : "New node"];
    const keys = new Set([...old.inputs.keys(), ...row.inputs.keys()]);
    const changes = [...keys].filter(key => old.inputs.get(key) !== row.inputs.get(key));
    if (row.seed !== old.seed && old.seed) changes.push("previous seed " + old.seed);
    return changes;
}

// These nodes and every node after them.
function withDownstream(nodes, ids) {
    const children = new Map();
    for (const row of nodes.values()) for (const id of row.parents) {
        if (!children.has(id)) children.set(id, []);
        children.get(id).push(row.id);
    }
    const found = new Set(ids);
    // A set visits what is added to it during the loop.
    for (const id of found) for (const child of children.get(id) || []) found.add(child);
    return found;
}

// Note the {{variables}} and clients that changed in each client's template.
function addChangedReferences(nodes, changed) {
    const directors = new Map(), clients = new Map();
    for (const row of nodes.values()) {
        if (row.director) directors.set(row.group, row);
        if (row.directed) clients.set(JSON.stringify([row.group, row.name]), row);
    }
    for (const row of nodes.values()) {
        if (!row.directed) continue;
        const director = directors.get(row.group);
        for (const ref of new Set(row.refs)) {
            const client = clients.get(JSON.stringify([row.group, ref]));
            if (client ? changed.get(client.id).includes("resolved text") :
                director && changed.get(director.id).includes("{{" + ref + "}}"))
                changed.get(row.id).push("{{" + ref + "}}");
        }
    }
}

// Whether a node ran, was cached, or was never reported.
export function observed(run, row) {
    return run.failed === row.id ? "Failed" : run.started.has(row.id) ? "Started" :
        run.cached.has(row.id) ? "Cached" : "Unknown";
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
