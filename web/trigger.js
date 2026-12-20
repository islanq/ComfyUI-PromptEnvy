export function triggerBranch(output, id) {
    const target = output[id];
    if (target?.class_type !== "EnvyTrigger" || !Array.isArray(target.inputs.source))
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
            node.addWidget("button", "Queue branch", null, async () => {
                try { await queue(node); }
                catch (error) {
                    app.extensionManager.toast.add({severity:"error", summary:"EnvyTrigger",
                        detail:error.message || String(error), life:5000});
                }
            }, {serialize:false});
        },
    };
}
