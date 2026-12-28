// Reconcile only missing display events for a completed local TextGen run.
import { queuedJob } from "../shared/requests.js";

const usesTextGen = values => values.some(v => typeof v === "string" && /\blocal\.textGen\s*\(/.test(v));

// ComfyUI can lose track of what to display when a script generates text before the images. Watch those runs, and put
// back the previews, images and text that are missing. Returns a function to call with each workflow this tab queues.
export function watchTextGenOutputs(app, api) {
    // The run in progress, and the last 32 workflows queued here with the nodes that depend on TextGen.
    let current;
    const submissions = new Map();
    const openGraph = () => app.rootGraph ?? app.graph;
    const active = run => current === run && run.graph === openGraph();
    const local = run => submissions.get(run.id)?.graph.deref() === run.graph;

    api.addEventListener("execution_start", ({detail}) => {
        const graph = openGraph();
        current = null;
        if (!graph?._nodes || !detail?.prompt_id) return;
        const mayUseTextGen = graph._nodes.some(node => node.comfyClass === "PromptEnvy" && usesTextGen((node.widgets ?? []).map(w => w.value)));
        if (!submissions.has(detail.prompt_id) && !mayUseTextGen) return;
        // seen holds the nodes whose output event arrived. frames holds the newest preview frame of each node.
        current = {id:detail.prompt_id, graph, workflowId:detail.workflow_id, seen:new Set(), frames:new Map(),
            nodes:new Map(graph._nodes.map(node => [String(node.id), node]))};
    });
    api.addEventListener("executed", ({detail}) => {
        if (current && current.id === detail.prompt_id) current.seen.add(String(detail.node));
    });
    api.addEventListener("b_preview_with_metadata", ({detail}) => {
        const run = current;
        if (run && !run.done && detail.jobId === run.id && active(run) && local(run)) return showFrame(run, detail);
    });
    api.addEventListener("execution_success", ({detail}) => {
        if (current && current.id === detail.prompt_id) return recover(current);
    });

    // Show a sampler's preview frame, unless ComfyUI has already changed the picture.
    async function showFrame(run, {displayNodeId, blob}) {
        const id = String(displayNodeId), node = run.nodes.get(id);
        if (!node || !submissions.get(run.id).affected.has(id) || !(blob instanceof Blob)) return;
        const previous = node.imgs?.[0];
        const frame = new Image();
        const url = URL.createObjectURL(blob);
        run.frames.set(id, frame);
        try {
            frame.src = url;
            await frame.decode();
            if (!active(run) || run.done || run.frames.get(id) !== frame ||
                run.graph.getNodeById(node.id) !== node || node.imgs?.[0] !== previous) return;
            node.imgs = [frame];
            node.setDirtyCanvas?.(true, true);
        } catch { /* Leave the native preview intact on decode failure. */ }
        finally { URL.revokeObjectURL(url); }
    }

    // The finished job can take a moment to reach ComfyUI's history, so look three times.
    async function recover(run) {
        run.done = true;
        for (const delay of [200, 500, 1200]) {
            await new Promise(resolve => setTimeout(resolve, delay));
            if (current !== run) return;
            let job;
            try {
                job = await queuedJob(api, run.id, {cache:"no-store"});
            } catch { continue; }
            if (!active(run)) return;
            if (job?.prompt?.[2] && job.outputs) return restoreOutputs(run, job);
        }
    }

    function restoreOutputs(run, {prompt:[, , prompt, extra], outputs}) {
        const workflowId = extra?.extra_pnginfo?.workflow?.id ?? run.workflowId;
        if (workflowId && run.graph.id && workflowId !== run.graph.id) return;
        const affected = descendants(prompt);
        // Only repair a matching workflow's display.
        const repairable = () => (local(run) || (workflowId && workflowId === run.graph.id)) && app.nodeOutputs;
        for (const [id, output] of Object.entries(outputs)) {
            const node = run.nodes.get(id);
            if (!node || !affected.has(id) || node.comfyClass !== prompt[id]?.class_type ||
                run.graph.getNodeById(node.id) !== node) continue;
            if (!output?.images?.length && !output?.text?.length) continue;
            if (!run.seen.has(id)) api.dispatchEvent(new CustomEvent("executed", {detail:{
                prompt_id:run.id, node:id, display_node:id, output, envyRecovered:true
            }}));
            if (repairable()) repairDisplay(run, id, node, output);
        }
    }

    // ComfyUI can deliver the event but skip committing it to the canvas. Never replay an executed node twice.
    function repairDisplay(run, id, node, output) {
        if (node.comfyClass === "PreviewImage" && output.images?.length && typeof Image !== "undefined") {
            restoreImages(api, node, output.images, run, active);
        }
        const field = output.images?.length ? "images" : "text";
        if (JSON.stringify(app.nodeOutputs[id]?.[field]) === JSON.stringify(output[field])) return;
        app.nodeOutputs[id] = output;
        if (field === "text") node.onExecuted?.(output);
        node.setDirtyCanvas?.(true, true);
        api.dispatchEvent(new CustomEvent("promptenvy-display-restored", {detail:{prompt_id:run.id, node:id}}));
    }

    return (id, graph, output) => {
        if (!output || !graph) return;
        const affected = descendants(output);
        if (!affected.size) return;
        submissions.set(id, {graph:new WeakRef(graph), affected});
        if (submissions.size > 32) submissions.delete(submissions.keys().next().value);
    };
}

// The nodes that use local.textGen in a prompt, and everything that depends on them.
function descendants(prompt) {
    const affected = new Set(Object.keys(prompt).filter(id => prompt[id]?.class_type === "PromptEnvy" &&
        usesTextGen(Object.values(prompt[id].inputs ?? {}))));
    if (!affected.size) return affected;
    // Follow links regardless of serialization order.
    const children = new Map();
    for (const [id, entry] of Object.entries(prompt)) {
        for (const link of Object.values(entry?.inputs ?? {})) {
            if (!Array.isArray(link) || link.length !== 2 || !Number.isInteger(link[1])) continue;
            const parent = String(link[0]);
            if (!children.has(parent)) children.set(parent, []);
            children.get(parent).push(id);
        }
    }
    for (const id of affected) for (const child of children.get(id) ?? []) affected.add(child);
    return affected;
}

export function imageURL(api, {filename, subfolder = "", type = "temp"}) {
    return api.apiURL("/view?" + new URLSearchParams({filename, subfolder, type}));
}

// Load the final images into a Preview Image node that isn't showing them.
async function restoreImages(api, node, images, run, active) {
    const ready = images.every(({filename}, i) => {
        const img = node.imgs?.[i];
        return img?.naturalWidth && new URL(img.src, location.href).searchParams.get("filename") === filename;
    });
    if (ready) return;
    try {
        const loaded = await Promise.all(images.map(async file => {
            const img = new Image();
            img.src = imageURL(api, file);
            await img.decode();
            return img;
        }));
        if (!active(run) || run.graph.getNodeById(node.id) !== node) return;
        node.imgs = loaded;
        node.images = images;
        node.setDirtyCanvas?.(true, true);
        api.dispatchEvent(new CustomEvent("promptenvy-display-restored", {
            detail:{prompt_id:run.id, node:String(node.id)}
        }));
    } catch (error) {
        console.warn("[EnvyPrompt] Preview image decode failed", error);
    }
}
