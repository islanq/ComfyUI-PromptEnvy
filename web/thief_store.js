// What a Thief can see, and the rules for reading it. Keep window and node code in thief.js, thief_rules.js and thief_readout.js.
export const field = (node, name) => node.widgets?.find(widget => widget.name === name);

export function widgetRules(node) {
    let config;
    try { config = JSON.parse(field(node, "rules")?.value || "{}"); } catch { config = {}; }
    return {
        regex: config?.regex === true,
        match: Array.isArray(config?.match) ? config.match.map(String) : [],
        replace: Array.isArray(config?.replace) ? config.replace.map(rule => ({
            pattern: String(rule.pattern ?? ""), replacement: String(rule.replacement ?? ""),
        })) : [],
    };
}

// Walk instantiated subgraphs, not the registry of possibly unused definitions.
function thiefNodes(graph, path = [], active = new Set()) {
    if (!graph || active.has(graph)) return [];
    active.add(graph);
    const result = [];
    for (const node of graph._nodes ?? []) {
        const parts = [...path, String(node.id)];
        if (node.comfyClass === "EnvyThief") result.push({node, path:parts.join(":")});
        result.push(...thiefNodes(node.subgraph ?? node._subgraph, parts, active));
    }
    active.delete(graph);
    return result;
}

function namedThieves(entries, name) {
    const exact = entries.filter(entry => entry.path === name || String(entry.node.id) === name);
    const matches = exact.length ? exact : entries.filter(entry =>
        String(entry.node.properties?.["Name or ID"] ?? "").trim() === name);
    // Shared subgraph definitions expose the same underlying node more than once.
    return [...new Set(matches.map(entry => entry.node))];
}

const privateName = /password|secret|api[_\s-]*key|authorization|access[_\s-]*token|credential/i;

function capturedWidgets(thief) {
    const input = thief.inputs?.findIndex(input => input.name === "source" && input.link != null) ?? -1;
    const watched = input < 0 ? null : thief.getInputNode?.(input);
    return watched ? (watched.widgets ?? [])
        .filter(widget => widget.type !== "button" && !privateName.test(widget.name))
        .map(widget => ({name:widget.name, value:widget.value})) : null;
}

function serializeSnapshot(data) {
    try {
        return JSON.stringify(data, (key, value) =>
            privateName.test(key) ? "[hidden]" : typeof value === "bigint" ? String(value) : value);
    } catch { return JSON.stringify({error:"A Thief source contains widget values that cannot be saved as JSON."}); }
}

// An error here is passed on to the reader. Throwing would keep the workflow from being queued.
export function thiefSnapshot(...args) {
    try { return captureSnapshot(...args); }
    catch (error) { return JSON.stringify({error:"Could not read the Thief source: " + error.message}); }
}

function captureSnapshot(node, rootGraph = node.graph?.rootGraph ?? node.graph, inputName = "source") {
    const fail = error => JSON.stringify({error});
    const slot = node.inputs?.findIndex(input => input.name === inputName && input.link != null) ?? -1;
    let thief = slot < 0 ? null : node.getInputNode?.(slot);
    if (slot < 0) {
        const name = String(field(node, "thief")?.value ?? "").trim();
        const all = thiefNodes(rootGraph);
        if (!name) {
            const seen = new Set();
            const sources = [];
            for (const entry of all) {
                if (seen.has(entry.node)) continue;
                seen.add(entry.node);
                const widgets = capturedWidgets(entry.node);
                if (widgets) sources.push({thief:entry.path, widgets});
            }
            return sources.length ? serializeSnapshot({sources}) : fail("No connected Thieves were found in this workflow.");
        }
        // Explicit execution paths take priority over local names and IDs.
        const path = name.includes(":") ? all.filter(entry => entry.path === name).map(entry => entry.node) : [];
        const local = namedThieves((node.graph?._nodes ?? []).filter(item => item.comfyClass === "EnvyThief")
            .map(item => ({node:item, path:String(item.id)})), name);
        const matches = path.length ? [...new Set(path)] : local.length ? local : namedThieves(all, name);
        if (matches.length !== 1) return fail(matches.length
            ? "More than one Thief matches. Use a unique Name or ID or a full node path such as 12:34."
            : "No matching Thief in this workflow. Enter its Name or ID, node number, or full node path.");
        [thief] = matches;
    }
    if (thief?.comfyClass !== "EnvyThief") return fail("Connect Envy Thief to the source input.");
    const widgets = capturedWidgets(thief);
    return widgets ? serializeSnapshot({widgets}) : fail("Connect a node output to the selected Thief.");
}

// Everything a Thief's source holds as formatted JSON, or nothing when it isn't connected.
export function thiefReadout(node) {
    const slot = node.inputs?.findIndex(input => input.name === "source") ?? -1;
    const source = slot >= 0 ? node.getInputNode(slot) : null;
    if (!source) return;
    const link = node.getInputLink?.(slot) ?? node.graph?.links?.[node.inputs[slot].link];
    const widgets = (source.widgets ?? []).filter(widget => widget.type !== "button").map(widget => ({
        name: widget.name,
        value: privateName.test(widget.name) ? "[hidden]" : widget.value,
    }));
    const snapshot = {
        thief: node.properties?.["Name or ID"] || String(node.id),
        source: {id:source.id, title:source.title, type:source.comfyClass ?? source.type},
        connectedOutput: link?.origin_slot ?? null,
        widgets,
        inputs: (source.inputs ?? []).map(({name, type, link}) => ({name, type, link})),
        outputs: (source.outputs ?? []).map(({name, type, links}) => ({name, type, links})),
    };
    const seen = new WeakSet();
    return JSON.stringify(snapshot, (key, value) => {
        if (privateName.test(key)) return "[hidden]";
        if (typeof value === "bigint") return String(value);
        if (value && typeof value === "object") {
            if (seen.has(value)) return "[repeated reference]";
            seen.add(value);
        }
        return value;
    }, 2);
}
