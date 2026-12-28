// Resolves a prompt whose text or seed comes from other nodes, by queueing only the nodes it depends on.
import { postJSON } from "../shared/requests.js";
import { finishedJob } from "./seed_queue.js";
import { clientValues, linkedSlot, liveDraws, rememberSeed, seedSource, seedWidget } from "./seeds.js";

// Models and reference images affect the condition, not the resolved text.
export const feedsText = input => input.link != null && !["adapter", "image", "image_2"].includes(input.name);

// Submit a separate output job. Only upstream prompt dependencies enter this queue.
export async function queuePreview(app, api, node, draft, clients = [], signal) {
    signal?.throwIfAborted();
    const receivers = [node, ...clients];
    const targets = new Map(receivers.map(receiver => [receiver, previewTarget(receiver)]).filter(([, target]) => target));
    const advance = new Set([...targets.values()].map(target => seedWidget(target.source, "control_after_generate"))
        .filter(control => control?.afterQueued));
    const widgets = [...upstreamNodes(node, clients)].flatMap(n => n.widgets || []);
    for (const w of widgets) {
        await w.beforeQueued?.();
        signal?.throwIfAborted();
    }
    // A preview should show the draw we submit, not the next queued value.
    for (const control of advance) {
        await control.afterQueued();
        signal?.throwIfAborted();
    }
    const {workflow, output} = await app.graphToPrompt();
    signal?.throwIfAborted();
    const id = "envy_preview_" + Date.now();
    const prompt = previewPrompt(output, node, draft, clients, id);
    for (const target of targets.values()) target.expected = target.field.value;
    const jobId = await submit(api, workflow, prompt, signal);
    // Some custom nodes restore a sentinel or prepare another draw in their hook.
    // Track those automatic writes separately from edits made while waiting.
    const unchanged = [...targets.values()].filter(target => target.field.value === target.expected);
    // Run the post-queue hooks for a submitted job even if the editor stopped
    // waiting during submission. Some providers use them to restore widgets.
    for (const w of widgets) if (!advance.has(w)) await w.afterQueued?.();
    for (const target of unchanged) target.expected = target.field.value;
    signal?.throwIfAborted();
    const job = await finishedJob(api, jobId, 164, signal);
    signal?.throwIfAborted();
    return readResults(job, id, node, clients, targets);
}

// Every node that the prompt's text or a client's seed depends on.
function upstreamNodes(node, clients) {
    const upstream = new Set();
    function visit(n) {
        if (!n || upstream.has(n) || n === node) return;
        upstream.add(n);
        n.inputs?.forEach((p, index) => { if (p.link != null) visit(n.getInputNode?.(index)); });
    }
    node.inputs?.forEach((p, index) => {
        if (feedsText(p)) visit(node.getInputNode?.(index));
    });
    for (const client of clients) visit(client.getInputNode?.(linkedSlot(client)));
    return upstream;
}

// The job to queue: one preview output for the prompt, one for each client's seed, and what those need.
// Fills in the draft's connected inputs.
function previewPrompt(output, node, draft, clients, id) {
    const inputs = output[node.id]?.inputs;
    if (!inputs) throw Error("Enable this PromptEnvy node to preview its connected inputs.");
    const prompt = Object.create(null);
    function include(link) {
        if (!Array.isArray(link) || link.length !== 2 || !Number.isInteger(link[1])) return;
        const id = link[0];
        if (prompt[id]) return;
        const entry = output[id];
        if (!entry || String(id) === String(node.id)) throw Error("Invalid or circular preview connection.");
        prompt[id] = entry;
        // A repeater names its source instead of linking to it.
        if (entry.class_type === "EnvySeedRepeater" && !Array.isArray(entry.inputs.seed)) {
            const source = entry.inputs.source;
            if (output[source]?.class_type === "EnvySeed") include([source, 0]);
        }
        Object.values(entry.inputs).forEach(include);
    }
    for (const p of node.inputs || []) {
        if (!feedsText(p)) continue;
        if (inputs[p.name] === undefined) throw Error("Cannot read connected " + p.name);
        draft[p.name] = inputs[p.name];
        include(draft[p.name]);
    }
    prompt[id] = {class_type:"PromptEnvySeedPreview", inputs:draft};
    for (const client of clients) {
        const seed = output[client.id]?.inputs.seed_value;
        if (seed == null) throw Error("Cannot read connected client seed.");
        include(seed);
        prompt[id + "_" + client.id] = {class_type:"PromptEnvySeedPreview",
            inputs:{positive:"", negative:"", seed, cleanup:false, locked:true}};
    }
    return prompt;
}

// Use the same frontend queue hooks as a normal run. Only the preview
// branch is executable. The workflow is metadata for seed providers.
async function submit(api, workflow, prompt, signal) {
    let queued;
    if (typeof api.queuePrompt === "function") {
        queued = await api.queuePrompt(0, {workflow, output:prompt});
    } else {
        const response = await postJSON(api, "/prompt",
            {prompt, client_id:api.clientId, extra_data:{extra_pnginfo:{workflow}}}, {signal});
        queued = await response.json();
        if (!response.ok) throw Error(queued.error?.message || "Could not queue seed preview.");
    }
    if (!queued?.prompt_id) throw Error("Could not queue seed preview.");
    return queued.prompt_id;
}

// Show the seeds the job used, and return the resolved prompt.
function readResults(job, id, node, clients, targets) {
    const metadata = job.outputs[id]?.envy_preview?.[0];
    if (!metadata) throw Error("No seed preview returned. Check the ComfyUI queue.");
    for (const client of clients) {
        const data = job.outputs[id + "_" + client.id]?.envy_preview?.[0];
        if (!data) throw Error("Missing client seed preview.");
        const value = JSON.parse(data).seed;
        clientValues.set(client, value);
        syncPreviewTarget(client, targets.get(client), value);
    }
    const result = JSON.parse(metadata);
    const source = seedSource(node);
    if (!source) syncPreviewTarget(node, targets.get(node), result.seed);
    else if (!liveDraws.has(source)) rememberSeed(source, result.seed);
    return result;
}

// The seed field on another extension's node that feeds this receiver, if a preview can safely write to it.
// Follow pass-through reroutes only. Never rewrite an input of a seed calculation.
function previewTarget(receiver) {
    const slot = linkedSlot(receiver);
    if (slot < 0) return;
    let source = receiver.getInputNode?.(slot);
    const seen = new Set();
    while (source && /^(Reroute|Reroute \(rgthree\))$/.test(source.comfyClass || source.type)) {
        if (seen.has(source)) return;
        seen.add(source);
        source = source.getInputNode?.(0);
    }
    if (!source || ["EnvySeed", "EnvySeedRepeater"].includes(source.comfyClass)) return;
    const field = source.widgets?.find(w => /^(seed|noise_seed|seed_value|seed number)$/i.test(w.name))
        ?? (/seed|primitive|^int$/i.test(source.comfyClass || source.type) ? seedWidget(source, "value") : null);
    if (!field || !Number.isSafeInteger(field.value) || field.disabled ||
        source.inputs?.some(input => input.name === field.name && input.link != null)) return;
    // rgthree uses negative values for random, increment and decrement. Its
    // queue hook writes the actual draw to the prompt and its last-seed UI.
    if (field.value < 0 || typeof source.getSeedToUse === "function") return;
    return {source, field, link:receiver.inputs[slot].link, slot};
}

// Write the seed that was used, unless the field or its wire changed meanwhile.
function syncPreviewTarget(receiver, target, value) {
    if (!target || !Number.isSafeInteger(value)) return;
    const {source, field, slot, link, expected} = target;
    if (receiver.inputs?.[slot]?.link !== link || field.value !== expected ||
        value < (field.options?.min ?? 0) || value > (field.options?.max ?? Number.MAX_SAFE_INTEGER)) return;
    if (field.value !== value) {
        source.graph?.beforeChange?.();
        try {
            field.value = value;
            field.callback?.(value, source.graph?.list_of_graphcanvas?.[0], source);
        } finally { source.graph?.afterChange?.(); }
    }
    source.setDirtyCanvas?.(true, true);
}
