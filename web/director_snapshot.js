// Director settings saved with a recorded run, and restoring them to the graph.
export function queuedDirector(job, source) {
    const graph = job.prompt[2];
    const fields = graph[source]?.inputs;
    if (fields?.broadcast !== true) return;
    const director = (fields.director ?? "Main").trim();
    const settings = JSON.parse(fields.variables || "[]");
    const clients = [];
    for (const node of Object.values(graph)) {
        const input = node.inputs;
        if (node.class_type !== "EnvyousClient" || input?.mode !== "Envyous Client" ||
            (input.director ?? "Main").trim() !== director) continue;
        const result = JSON.parse(input.snapshot);
        if (result.error) throw new Error("Unresolved client " + input.name);
        clients.push({name:input.name, template:input.template, family:input.family ?? "",
            seed_mode:input.seed_mode, seed_value:input.seed_value, seed:result.seed, resolved:result.text});
    }
    const snapshot = {version:1, director, clients, family:settings.family ?? "",
        definitions:settings.definitions ?? (Array.isArray(settings) ? settings : []),
        values:settings.values ?? {}, mappings:settings.mappings ?? []};
    const saved = job.prompt[3]?.extra_pnginfo?.workflow?.nodes?.find(n => String(n.id) === source)
        ?.properties?.promptEnvyOriginal;
    if (fields.locked && saved) snapshot.original = {positive:saved.positive, negative:saved.negative};
    return snapshot;
}

export function restoreDirector(node, entry, apply, pinValues) {
    const saved = entry.context.snapshot;
    const field = (target, key) => target.widgets?.find(w => w.name === key);
    const group = target => String(field(target, "director")?.value ?? "Main").trim();
    const active = (node.graph?._nodes || []).filter(n => ![2,4].includes(n.mode) &&
        ["PromptEnvy", "EnvyousClient"].includes(n.comfyClass) && group(n) === saved.director);
    if (!active.includes(node) || active.some(n => n !== node && n.comfyClass === "PromptEnvy" &&
        field(n,"broadcast")?.value)) throw new Error("Open this snapshot on the sole active director for " + saved.director);
    const clients = active.filter(n => n.comfyClass === "EnvyousClient" && field(n,"mode")?.value === "Envyous Client");
    const edits = [];
    function stage(target, key, value) {
        const widget = field(target, key);
        if (!widget || target.inputs?.some(input => input.name === key && input.link != null))
            throw new Error("Missing or wired widget · " + key + ". Nothing restored.");
        edits.push({target, widget, value});
    }
    for (const item of saved.clients) {
        const matches = clients.filter(n => String(field(n,"name")?.value).trim() === item.name);
        if (matches.length !== 1) throw new Error("Expected one active client named " + item.name + ". Nothing restored.");
        for (const key of ["template","family","seed_mode","seed_value"]) stage(matches[0], key, item[key]);
    }
    for (const key of ["positive","negative","seed","locked","cleanup","broadcast"])
        if (!field(node,key) || node.inputs?.some(i => i.name === key && i.link != null))
            throw new Error("Missing or wired director widget · " + key + ". Nothing restored.");
    if (!confirm("Restore " + saved.director + " at seed " + entry.seed + "? This replaces the main prompts, variables, LoRA mappings and " +
        saved.clients.length + " matching clients. Other nodes and model loaders stay unchanged.")) return false;
    const original = {positive:entry.templates.positive, negative:entry.templates.negative,
        cleanup:entry.cleanup, recipe:entry.recipe || "", seed:entry.seed, locked:false, ...saved.original};
    const main = entry.locked ? {...original, positive:entry.positive, negative:entry.negative, locked:true} : original;
    node.graph.beforeChange?.();
    try {
        for (const {target,widget,value} of edits) {
            widget.value = value;
            widget.callback?.(value, null, target);
            target.setDirtyCanvas(true,true);
        }
        node.properties.promptEnvyVariables = structuredClone(saved.definitions);
        if (pinValues) for (const item of node.properties.promptEnvyVariables)
            item.locked = saved.values[item.name];
        node.properties.promptEnvyMappings = structuredClone(saved.mappings);
        node.properties.promptEnvyFamily = saved.family;
        delete node.properties.promptEnvyAssignments;
        apply(node, {...main,broadcast:true}, entry.locked ? original : undefined, false);
    } finally { node.graph.afterChange?.(); }
    return true;
}
