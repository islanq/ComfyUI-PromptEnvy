const field = (node, name) => node.widgets?.find(widget => widget.name === name);

export function thiefSnapshot(node) {
    const fail = error => JSON.stringify({error});
    const slot = node.inputs?.findIndex(input => input.name === "source" && input.link != null) ?? -1;
    let thief = slot < 0 ? null : node.getInputNode?.(slot);
    if (slot < 0) {
        const name = String(field(node, "thief")?.value ?? "").trim();
        const thieves = (node.graph?._nodes ?? []).filter(item => item.comfyClass === "EnvyThief");
        const exact = thieves.find(item => name && String(item.id) === name);
        const matches = exact ? [exact] : thieves.filter(item => name &&
            String(item.properties?.["Name or ID"] ?? "").trim() === name);
        if (matches.length !== 1) return fail("Enter one unique Thief name or node ID, or connect a Thief to source.");
        [thief] = matches;
    }
    if (thief?.comfyClass !== "EnvyThief") return fail("Connect Envy Thief to the source input.");
    const input = thief.inputs?.findIndex(input => input.name === "source" && input.link != null) ?? -1;
    const watched = input < 0 ? null : thief.getInputNode?.(input);
    if (!watched) return fail("Connect a node output to the selected Thief.");
    const privateName = /password|secret|api[_\s-]*key|authorization|access[_\s-]*token|credential/i;
    try {
        return JSON.stringify({widgets:(watched.widgets ?? [])
            .filter(widget => widget.type !== "button" && !privateName.test(widget.name))
            .map(widget => ({name:widget.name, value:widget.value}))}, (key, value) =>
            privateName.test(key) ? "[hidden]" : typeof value === "bigint" ? String(value) : value);
    } catch { return fail("The selected node contains widget values that cannot be saved as JSON."); }
}

export function setupThiefReceiver(node) {
    if (node.comfyClass !== "EnvyThiefWidget") return;
    const update = () => {
        const type = field(node, "data_type")?.value;
        const output = node.outputs?.[0];
        if (!output) return;
        output.type = type === "JSON" ? "STRING" : type;
        output.name = field(node, "widget_name")?.value || "value";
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
    const configured = node.onConfigure;
    node.onConfigure = function(...args) {
        const result = configured?.apply(this, args);
        update();
        return result;
    };
    update();
}
