// Draws random seeds as each job is queued, and picks up the draws other sources report.
import { linkedSlot, liveDraws, randomSeed, refreshSeeds, rememberSeed, seedWidget, sources } from "./seeds.js";
import { isStepping, nextStep, refreshRepeater, repeaterState } from "./seed_repeater.js";

const isRandom = node => seedWidget(node, "seed")?.value === -1;

export function watchSeeds(app, api, onQueued) {
    const mainGraph = () => app.rootGraph ?? app.graph;
    drawWhenQueued(mainGraph, api, onQueued);
    setInterval(() => refreshSeeds(app.graph), 600);
    api.addEventListener("promptenvy-seeds", ({detail}) => showDraws(mainGraph(), detail));
    api.addEventListener("execution_success", ({detail}) => recoverDraws(mainGraph(), api, detail.prompt_id));
}

// Draw only at submission, never when serializing a workflow for saving. Calls onQueued for each accepted job.
function drawWhenQueued(mainGraph, api, onQueued) {
    const queue = api.queuePrompt;
    if (typeof queue !== "function") return;
    // Replies can arrive out of order, so remember which job each node last took its draw from.
    let sequence = 0;
    const accepted = new WeakMap();
    function accept(node, order) {
        if (order <= (accepted.get(node) ?? 0)) return false;
        accepted.set(node, order);
        return true;
    }
    api.queuePrompt = async function(number, job, ...args) {
        const graph = mainGraph(), output = job?.output, order = ++sequence;
        const needed = neededNodes(output, args[0]?.partialExecutionTargets);
        const broadcasts = output ? drawBroadcasts(graph, output) : [];
        const locals = drawRepeaters(graph, output, needed);
        const steps = findSteps(graph, output, needed);
        const draws = [...broadcasts, ...locals];
        if (draws.length) {
            // The caller may queue the same job again, so leave it unchanged.
            job = {...job, output:{...output}};
            for (const {node, entry} of draws) job.output[node.id] = entry;
        }
        const result = await queue.call(this, number, job, ...args);
        if (!result?.prompt_id) return result;

        for (const {node, seed} of locals) {
            const state = repeaterState(node);
            if (state.seed.value !== -1 || !accept(node, order)) continue;
            state.queuedDraw = true;
            state.last = seed;
            refreshRepeater(node);
        }
        for (const step of steps) advance(step);
        onQueued?.(result.prompt_id, graph, output);
        for (const {node, seed} of broadcasts) {
            if (!isRandom(node) || !accept(node, order)) continue;
            liveDraws.set(node, liveDraws.get(node) ?? 0);
            rememberSeed(node, seed);
        }
        if (broadcasts.length) refreshSeeds(graph);
        return result;
    };
}

// The IDs of the nodes that will run, or null when the whole job does.
function neededNodes(output, targets) {
    if (!targets?.length) return null;
    const needed = new Set();
    function include(id) {
        id = String(id);
        if (needed.has(id)) return;
        needed.add(id);
        for (const value of Object.values(output?.[id]?.inputs ?? {})) {
            if (Array.isArray(value) && value.length === 2) include(value[0]);
        }
    }
    targets.forEach(include);
    return needed;
}

// A draw for every random Envy Seed in the job, with the entry that puts it there.
function drawBroadcasts(graph, output) {
    const followed = new Set();
    for (const {class_type, inputs} of Object.values(output)) {
        if (class_type === "EnvySeedRepeater") followed.add(String(inputs.source));
        if (["PromptEnvy", "EnvyousClient"].includes(class_type)) followed.add(String(inputs.seed_source));
    }
    const draws = [];
    for (const node of sources({graph})) {
        if (!isRandom(node) || linkedSlot(node) >= 0) continue;
        const identity = seedWidget(node, "identity")?.value;
        const entry = output[node.id];
        // Partial queues may omit a wireless source with no wired consumers.
        if (!entry && !followed.has(String(node.id))) continue;
        // ComfyUI can raise -1 to 0. Any other seed was put there on purpose.
        if (entry && (entry.class_type !== "EnvySeed" || entry.inputs.identity !== identity ||
            ![-1, 0].includes(entry.inputs.seed))) continue;
        const seed = randomSeed();
        draws.push({node, seed, entry:{...entry, class_type:"EnvySeed", inputs:{...entry?.inputs, identity, seed}}});
    }
    return draws;
}

// The same for repeaters that use a random seed of their own.
function drawRepeaters(graph, output, needed) {
    const draws = [];
    for (const node of graph?._nodes ?? []) {
        const state = repeaterState(node);
        const entry = output?.[node.id];
        const inputs = entry?.inputs;
        if (!state || entry?.class_type !== "EnvySeedRepeater" || inputs.source !== "local"
            || inputs.mode !== "Fixed" || state.seed.value !== -1 || ![-1, 0].includes(inputs.seed)
            || (needed && !needed.has(String(node.id)))) continue;
        const seed = randomSeed();
        draws.push({node, seed, entry:{...entry, inputs:{...inputs, seed}}});
    }
    return draws;
}

// Repeaters whose seed goes up or down after this job, as they were when it was queued.
function findSteps(graph, output, needed) {
    return (graph?._nodes ?? []).flatMap(node => {
        if (needed && !needed.has(String(node.id))) return [];
        const inputs = output?.[node.id]?.inputs;
        // A wired seed or offset is a link here, and only the server knows its value.
        if (!repeaterState(node) || !isStepping(inputs?.mode) || ![inputs.seed, inputs.offset].every(Number.isSafeInteger)) return [];
        return [{node, ...inputs}];
    });
}

// Step a repeater, unless it was edited while the job was being sent.
function advance({node, mode, seed, offset}) {
    const state = repeaterState(node);
    if (state.mode.value !== mode || state.seed.value !== seed) return;
    state.seed.value = nextStep(seed, mode, offset);
    refreshRepeater(node);
}

// Show draws the server made, such as for jobs sent from elsewhere.
function showDraws(graph, {draws, stamp}) {
    for (const {id, seed, identity} of draws) {
        const node = graph?.getNodeById?.(Number(id)) ??
            graph?._nodes?.find(n => String(n.id) === id);
        if (node?.comfyClass !== "EnvySeed" || !isRandom(node)) continue;
        if (typeof identity === "string" && identity !== seedWidget(node, "identity")?.value) continue;
        liveDraws.set(node, stamp ?? 0);
        rememberSeed(node, seed);
    }
    refreshSeeds(graph);
}

// Find a finished job's draws in the history, in case the live message was missed.
async function recoverDraws(graph, api, id) {
    const targets = graph?._nodes?.filter(n => n.comfyClass === "EnvySeed" && isRandom(n));
    if (!targets?.length || !id) return;
    try {
        const job = await finishedJob(api, id, 8);
        for (const node of targets) {
            const entry = job.prompt?.[2]?.[node.id];
            const stamp = entry?.envy_draw_time;
            if (entry?.class_type !== "EnvySeed" || !Number.isSafeInteger(stamp) ||
                stamp <= (liveDraws.get(node) ?? 0) || !isRandom(node) ||
                entry.inputs.identity !== seedWidget(node, "identity")?.value) continue;
            liveDraws.set(node, stamp);
            rememberSeed(node, entry.inputs.seed);
        }
        refreshSeeds(graph);
    } catch { /* No history available for this queue. */ }
}

// Wait for a job to appear in ComfyUI's history with its outputs.
export async function finishedJob(api, id, attempts, signal) {
    for (let i = 0; i < attempts; i++) {
        await new Promise(resolve => setTimeout(resolve, i < 5 ? 200 : 750));
        signal?.throwIfAborted();
        const timeout = AbortSignal.timeout(15000);
        const response = await api.fetchApi("/history/" + encodeURIComponent(id), {
            cache:"no-store", signal:signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        if (!response.ok) throw Error("Cannot read the seed preview job.");
        const job = (await response.json())[id];
        if (job?.status?.status_str === "error") throw Error("Seed preview failed. Check the connected nodes.");
        if (job?.outputs) return job;
    }
    throw Error("Waiting for seed preview timed out. Check the ComfyUI queue.");
}
