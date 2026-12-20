// Reconcile only missing display events for a completed local TextGen run.
const usesTextGen = values => values.some(v => typeof v === "string" && /\blocal\.textGen\s*\(/.test(v));

export function watchTextGenOutputs(app, api) {
    let current;
    api.addEventListener("execution_start", ({detail}) => {
        const graph = app.rootGraph ?? app.graph;
        current = null;
        if (!detail?.prompt_id || !graph?._nodes?.some(n => n.comfyClass === "PromptEnvy" &&
            usesTextGen((n.widgets ?? []).map(w => w.value)))) return;
        current = {id:detail.prompt_id, graph, seen:new Set(), nodes:new Map(
            graph._nodes.map(n => [String(n.id), n]))};
    });
    api.addEventListener("executed", ({detail}) => {
        if (current && current.id === detail.prompt_id) current.seen.add(String(detail.node));
    });
    api.addEventListener("execution_success", async ({detail}) => {
        const run = current;
        if (!run || run.id !== detail.prompt_id) return;
        for (const delay of [200, 500, 1200]) {
            await new Promise(resolve => setTimeout(resolve, delay));
            if (current !== run) return;
            let job;
            try {
                const response = await api.fetchApi("/history/" + encodeURIComponent(run.id), {cache:"no-store"});
                if (!response.ok) continue;
                job = (await response.json())[run.id];
            } catch { continue; }
            if (current !== run || run.graph !== (app.rootGraph ?? app.graph)) return;
            const prompt = job?.prompt?.[2];
            if (!prompt || !job.outputs) continue;
            const affected = new Set(Object.keys(prompt).filter(id => prompt[id].class_type === "PromptEnvy" &&
                usesTextGen(Object.values(prompt[id].inputs))));
            if (!affected.size) return;
            // Follow links regardless of serialization order.
            const children = new Map();
            for (const [id, entry] of Object.entries(prompt)) {
                for (const link of Object.values(entry.inputs ?? {})) {
                    if (!Array.isArray(link) || link.length !== 2 || !Number.isInteger(link[1])) continue;
                    const parent = String(link[0]);
                    if (!children.has(parent)) children.set(parent, []);
                    children.get(parent).push(id);
                }
            }
            for (const id of affected) for (const child of children.get(id) ?? []) affected.add(child);
            for (const [id, output] of Object.entries(job.outputs)) {
                const node = run.nodes.get(id);
                if (!node || !affected.has(id) || run.seen.has(id) || node.comfyClass !== prompt[id]?.class_type ||
                    run.graph.getNodeById(node.id) !== node) continue;
                if (!output?.images?.length && !output?.text?.length) continue;
                api.dispatchEvent(new CustomEvent("executed", {detail:{
                    prompt_id:run.id, node:id, display_node:id, output, envyRecovered:true
                }}));
            }
            return;
        }
    });
}
