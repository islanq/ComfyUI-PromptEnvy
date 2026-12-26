import {loadUIStyles} from "./ui.js";
import {openWidgetRules, widgetRules} from "./thief_rules.js";

const field = (node, name) => node.widgets?.find(widget => widget.name === name);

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

export function thiefSnapshot(node, rootGraph = node.graph?.rootGraph ?? node.graph, inputName = "source") {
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

function hide(widget) {
    widget.hidden = true;
    (widget.options ??= {}).hidden = true;
    widget.computeSize = () => [0, -4];
}

export function setupThiefReceiver(node, rootGraph = () => node.graph?.rootGraph ?? node.graph, enableDragging) {
    if (node.comfyClass === "EnvyThiefReadWidget") {
        const snapshot = field(node, "snapshot");
        if (snapshot) {
            hide(snapshot);
            snapshot.serializeValue = () => {
                const slot = node.inputs?.findIndex(input =>
                    input.name === "data" && input.link != null) ?? -1;
                const source = slot < 0 ? null : node.getInputNode?.(slot);
                return source?.comfyClass === "EnvyThief"
                    ? thiefSnapshot(node, rootGraph(), "data")
                    : "";
            };
        }
    }
    if (node.comfyClass === "EnvyThiefReceiver") {
        const snapshot = field(node, "snapshot");
        hide(snapshot);
        snapshot.serializeValue = () => thiefSnapshot(node, rootGraph());
        return;
    }
    if (!["EnvyThiefWidget", "EnvyThiefReadWidget"].includes(node.comfyClass)) return;
    let nameInput, typeInput, rulesButton;
    const update = () => {
        const type = field(node, "data_type")?.value;
        const output = node.outputs?.[0];
        if (!output) return;
        output.type = type === "JSON" ? "STRING" : type;
        output.name = field(node, "widget_name")?.value || "value";
        if (nameInput) nameInput.value = field(node, "widget_name").value;
        if (typeInput) typeInput.value = type;
        if (rulesButton) {
            const config = widgetRules(node);
            rulesButton.textContent = config.regex || config.replace.length ? "Rules •" : "Rules";
            nameInput.placeholder = config.regex ? "^.*_name$" : "widget_name";
        }
        node.setDirtyCanvas?.(true, true);
    };
    for (const name of ["widget_name", "data_type"]) {
        const widget = field(node, name);
        const callback = widget.callback;
        widget.callback = function(...args) {
            const result = callback?.apply(this, args);
            update();
            return result;
        };
    }
    if (node.comfyClass === "EnvyThiefReadWidget" && node.addDOMWidget) {
        loadUIStyles();
        for (const name of ["widget_name", "data_type", "rules"]) {
            const item = field(node, name);
            if (item) hide(item);
        }
        const row = document.createElement("div");
        row.className = "pe-thief-reader";
        nameInput = document.createElement("input");
        nameInput.type = "text";
        nameInput.placeholder = "widget_name";
        nameInput.setAttribute("aria-label", "Widget name");
        typeInput = document.createElement("select");
        typeInput.setAttribute("aria-label", "Output type");
        for (const value of ["INT", "FLOAT", "STRING", "BOOLEAN", "JSON"]) typeInput.add(new Option(value, value));
        const change = (name, value) => {
            node.graph?.beforeChange?.();
            const widget = field(node, name);
            widget.value = value;
            widget.callback?.(value);
            node.graph?.afterChange?.();
        };
        nameInput.oninput = () => change("widget_name", nameInput.value);
        typeInput.onchange = () => change("data_type", typeInput.value);
        rulesButton = document.createElement("button");
        rulesButton.type = "button";
        rulesButton.title = "Regex matching rules and string replacements";
        rulesButton.setAttribute("aria-label", "Regex and replacement rules");
        rulesButton.onclick = () => openWidgetRules(node, update, enableDragging);
        row.append(nameInput, typeInput, rulesButton);
        node.addDOMWidget("Widget", "custom", row, {
            serialize:false, getMinHeight:() => 28, getMaxHeight:() => 28,
        });
        node.setSize?.([Math.max(node.size[0], 280), node.computeSize()[1]]);
    }
    const configured = node.onConfigure;
    node.onConfigure = function(...args) {
        const result = configured?.apply(this, args);
        update();
        return result;
    };
    update();
}
