export function triggerBranch(output, id) {
    const target = output[id];
    if (!["EnvyTrigger", "EnvyGo"].includes(target?.class_type) || !Array.isArray(target.inputs.source))
        throw Error("Connect an enabled node output to EnvyTrigger first.");
    const branch = Object.create(null);
    function include(key) {
        if (branch[key]) return;
        const node = output[key];
        if (!node) throw Error("Missing trigger dependency #" + key);
        branch[key] = node;
        for (const input of Object.values(node.inputs)) {
            if (Array.isArray(input) && input.length === 2 && Number.isInteger(input[1])) include(input[0]);
        }
        const seed = node.class_type === "EnvySeedRepeater" ? node.inputs.source : node.inputs.seed_source;
        if (output[seed]?.class_type === "EnvySeed") include(seed);
    }
    include(id);
    branch[id] = {...target, class_type:"EnvyTriggerOutput"};
    return branch;
}

export function triggers(app, api) {
    const graph = () => app.rootGraph ?? app.graph;
    const nodes = () => graph()._nodes.filter(n => n.comfyClass === "EnvyTrigger");
    const identity = n => String(n.widgets.find(w => w.name === "trigger_id")?.value ?? "").trim() || String(n.id);
    async function queue(node) {
        if (node.graph !== graph()) throw Error("Place EnvyTrigger in the root workflow.");
        // Let ComfyUI associate the partial run and its UI events with the real output.
        const slot = node.inputs?.findIndex(input => input.name === "source") ?? -1;
        const source = slot < 0 ? null : node.getInputNode(slot);
        if (source && typeof app.queuePrompt === "function") {
            const isPreview = n => (n.comfyClass ?? n.type) === "PreviewImage";
            const direct = isPreview(source) || source.constructor.nodeData?.output_node || source.nodeData?.output_node;
            const port = node.getInputLink?.(slot)?.origin_slot;
            // Some Preview Image nodes have no socket to connect after them.
            // Only include previews sharing the exact socket, never sibling saves.
            const targets = direct ? [source] : Number.isInteger(port)
                ? (source.getOutputNodes?.(port) ?? []).filter(isPreview) : [];
            const ids = targets.filter(n => !n.mode).map(n => String(n.id));
            if (ids.length) return app.queuePrompt(0, 1, ids);
            if (direct) throw Error("Enable the connected output node first.");
        }
        const {workflow, output} = await app.graphToPrompt();
        return api.queuePrompt(0, {workflow, output:triggerBranch(output, node.id)});
    }
    return {
        ids: () => nodes().map(identity),
        async run(id) {
            const matches = nodes().filter(n => identity(n) === String(id));
            if (matches.length !== 1) throw Error("Expected one EnvyTrigger with ID " + id);
            return queue(matches[0]);
        },
        attach(node) {
            const go = node.comfyClass === "EnvyGo";
            let submitting = false;
            let button;
            const execute = async () => {
                if (submitting) return;
                submitting = true;
                if (button) button.disabled = true;
                try { await queue(node); }
                catch (error) {
                    app.extensionManager.toast.add({severity:"error", summary:go ? "Envy GO" : "EnvyTrigger",
                        detail:error.message || String(error), life:5000});
                } finally {
                    submitting = false;
                    if (button) button.disabled = false;
                }
            };
            if (!go || !node.addDOMWidget) {
                node.addWidget("button", go ? "GO" : "Queue branch", null, execute, {serialize:false});
                return;
            }
            button = document.createElement("button");
            button.type = "button";
            button.textContent = "GO";
            button.title = "Queue the connected branch";
            button.style.cssText = "width:100%;height:100%;box-sizing:border-box;border:2px solid #86efac;border-radius:12px;background:linear-gradient(#39da77,#18984a);color:#072b16;font:900 32px system-ui;letter-spacing:.08em;cursor:pointer";
            button.onclick = execute;
            node.addDOMWidget("GO", "button", button, {
                serialize:false, getMinHeight:() => 64, getMaxHeight:() => 64,
            });
            node.setSize(node.computeSize());
        },
    };
}
