const lastSeeds = new WeakMap();
const lastButtons = new WeakMap();
const liveDraws = new WeakMap();

function lastButton(node) {
    return lastButtons.get(node) ?? seedWidget(node, seedActions[2]);
}

function rememberSeed(source, value) {
    if (!Number.isSafeInteger(value) || value < 0) return;
    lastSeeds.set(source, value);
    if (seedWidget(source, "seed")?.value !== -1) return;
    const button = lastButton(source);
    if (button) {
        button.envyDraw = value;
        button.label = "♻️ " + value;
        button.disabled = false;
        source.setDirtyCanvas?.(true, true);
    }
}

function resetLast(source) {
    const button = lastButton(source);
    if (!button) return;
    delete button.envyDraw;
    button.label = seedActions[2];
    button.disabled = true;
    source.setDirtyCanvas?.(true, true);
}

const selectedSeeds = new WeakMap();
const editorSeeds = new WeakMap();
const seedControls = new WeakMap();
const seedWidget = (node, key) => node?.widgets?.find(w => w.name === key);
const sourceLabel = n => (seedWidget(n, "identity")?.value || "EnvySeed") + "  #" + n.id;
const sources = node => (node.graph?._nodes || []).filter(n =>
    n.comfyClass === "EnvySeed" && ![2,4].includes(n.mode));
const linkedSlot = node => node.inputs?.findIndex(i =>
    i.name === (node.comfyClass === "EnvyousClient" ? "seed_value" : "seed") && i.link != null) ?? -1;
const seedActions = ["🎲 Randomize each time", "⏸️ New Fixed Random Seed", "♻️ Use Last Seed"];

function randomSeed() {
    const [hi, lo] = crypto.getRandomValues(new Uint32Array(2));
    return (hi & 0x1fffff) * 4294967296 + lo;
}

export function seedSource(node) {
    const index = linkedSlot(node);
    if (index >= 0) {
        const external = node.getInputNode?.(index);
        return external?.comfyClass === "EnvySeed" ? external : null;
    }
    const id = node.properties?.promptEnvySeedId ?? selectedSeeds.get(node);
    if (id === "local") return null;
    const list = sources(node);
    const current = list.find(n => String(n.id) === id) || list[0];
    if (current) selectedSeeds.set(node, String(current.id));
    return current;
}

function setSeed(source, value) {
    if (!Number.isSafeInteger(value) || value < -1) throw Error("Enter -1 or a nonnegative safe integer.");
    const field = seedWidget(source, "seed");
    if (!field) throw Error("Select an available EnvySeed.");

    source.graph?.beforeChange?.();
    field.value = value;
    if (value !== -1) resetLast(source);
    field.callback?.(value);
    source.graph?.afterChange?.();
    source.setDirtyCanvas?.(true, true);
    refreshSeeds(source.graph);
    for (const area of document.querySelectorAll("[data-seed-editor]")) editorSeeds.get(area)?.(source);
}

function act(source, index) {
    const value = index === 0 ? -1 : index === 1 ? randomSeed() : lastSeeds.get(source);
    if (value === undefined) throw Error("Resolve or queue this seed once before using its last value.");
    setSeed(source, value);
}

function choose(node, label) {
    const source = sources(node).find(n => sourceLabel(n) === label);
    node.graph?.beforeChange?.();
    node.properties.promptEnvySeedId = source ? String(source.id) : "local";
    node.graph?.afterChange?.();
    refreshSeeds(node.graph);
}

export function seedSelector(node, name) {
    // Keep the API field in its original workflow slot. Only move display widgets.
    const field = node.addWidget("button", name, "", () => {}, {serialize:true, hidden:true});
    field.hidden = true;
    field.computeSize = () => [0, -4];
    field.serializeValue = () => String(seedSource(node)?.id ?? "local");
    const combo = node.addWidget("combo", "Seed source", "Local", label => choose(node, label),
        {values:["Local"], serialize:false});
    combo.label = "Seed source";
    combo.tooltip = "Choose an EnvySeed broadcast or Local. A direct seed connection takes priority.";

    const number = node.addWidget("number", "Broadcast seed", 0, v => setSeed(seedSource(node), v),
        {min:-1, max:Number.MAX_SAFE_INTEGER, step:10, precision:0, serialize:false});
    number.label = "Seed";
    number.tooltip = "Edit the shared EnvySeed. Use -1 for a new seed each queue.";
    const modes = ["🎲 Random each time", "⏸ New fixed Random", "♻️ Use Last Seed"];
    const mode = node.addWidget("combo", "Broadcast control", modes[0], choice => {
        try { act(seedSource(node), modes.indexOf(choice)); }
        catch (error) { alert(error.message); }
        refreshSeeds(node.graph);
    }, {values:modes, serialize:false});
    mode.label = "Seed Control";
    mode.tooltip = "Randomize every queue, draw a fixed seed once, or keep the last observed seed.";
    for (const w of [combo, number, mode]) w.serialize = false;
    seedControls.set(node, {combo, number, mode, modes});
    return {widget:field};
}

function seedButtons(node, get) {
    return seedActions.map((label, i) => node.addWidget("button", label, null, () => {
        try { act(get(), i); } catch (e) { alert(e.message); }
    }, {serialize:false}));
}

export function setupSeedNode(node) {
    const identity = seedWidget(node, "identity");
    identity.label = "🪪 identity";
    const last = seedButtons(node, () => node)[2];
    lastButtons.set(node, last);
    resetLast(node);
    last.callback = () => {
        if (!last.disabled && Number.isSafeInteger(last.envyDraw)) setSeed(node, last.envyDraw);
    };
    const seed = seedWidget(node, "seed");
    const changed = seed.callback;
    seed.callback = function(...args) {
        if (seed.value !== -1) resetLast(node);
        return changed?.apply(this, args);
    };
    const previous = node.onExecuted;
    node.onExecuted = function(message, ...args) {
        // An older execution can finish after a newer draw has already queued.
        if (!liveDraws.has(node)) rememberSeed(node, message.envy_seed?.[0]);
        previous?.call(this, message, ...args);
    };
}

export function layoutSeeds(node) {
    const controls = seedControls.get(node);
    if (controls) {
        const {combo, number, mode} = controls;
        const widgets = node.widgets;
        const local = seedWidget(node, node.comfyClass === "EnvyousClient" ? "seed_mode" : "seed");
        if (local) {
            for (const w of [combo, number, mode]) widgets.splice(widgets.indexOf(w), 1);
            widgets.splice(widgets.indexOf(local), 0, combo, number, mode);
        }
    }
    const broadcast = seedWidget(node, "broadcast");
    if (broadcast) {
        const callback = broadcast.callback;
        broadcast.callback = function(...args) {
            const result = callback?.apply(this, args);
            refreshNode(node);
            return result;
        };
    }
    refreshNode(node);
}

function refreshNode(node) {
    const controls = seedControls.get(node);
    let dirty = false;
    function hide(w, hidden) {
        if (!w || !!w.hidden === hidden) return;
        w.hidden = hidden;
        if (w.options) w.options.hidden = hidden;
        dirty = true;
    }
    if (node.comfyClass === "PromptEnvy")
        hide(seedWidget(node, "director"), !seedWidget(node, "broadcast")?.value);
    if (controls) {
        const {combo, number, mode, modes} = controls;
        const source = seedSource(node);
        const labels = ["Local", ...sources(node).map(sourceLabel)];
        const value = source ? sourceLabel(source) : "Local";
        const next = seedWidget(source, "seed")?.value ?? 0;
        const action = next === -1 ? modes[0] : modes[2];
        const wired = linkedSlot(node) >= 0;
        hide(combo, wired);
        hide(number, !source);
        hide(mode, !source);
        const client = node.comfyClass === "EnvyousClient";
        for (const key of client ? ["seed_mode","seed_value"] : ["seed","control_after_generate"]) {
            const w = seedWidget(node, key);
            if (w && !w.type?.startsWith("converted-widget")) hide(w, wired || !!source);
        }
        if (combo.value !== value || number.value !== next || mode.value !== action ||
            JSON.stringify(combo.options.values) !== JSON.stringify(labels)) {
            combo.options.values = labels;
            combo.value = value;
            number.value = next;
            mode.value = action;
            dirty = true;
        }
    }
    if (!dirty) return;
    if (node.computeSize && node.size) {
        const h = node.computeSize()[1];
        if (node.size[1] < h) node.setSize([node.size[0], h]);
    }
    node.setDirtyCanvas?.(true, true);
}

function refreshSeeds(graph) {
    for (const node of graph?._nodes || []) {
        if (seedControls.has(node)) refreshNode(node);
        if (repeaters.has(node)) refreshRepeater(node);
    }
}

// Draw only at submission, never when serializing a workflow for saving.
function installQueueDraws(app, api, onQueued) {
    const queue = api.queuePrompt;
    if (typeof queue !== "function") return;
    let sequence = 0;
    const accepted = new WeakMap();
    api.queuePrompt = async function(number, job, ...args) {
        const graph = app.rootGraph ?? app.graph;
        const output = job?.output;
        const draws = [];
        const order = ++sequence;
        if (output) {
            const requested = new Set();
            for (const entry of Object.values(output)) {
                if (entry.class_type === "EnvySeedRepeater") requested.add(String(entry.inputs.source));
                if (["PromptEnvy", "EnvyousClient"].includes(entry.class_type))
                    requested.add(String(entry.inputs.seed_source));
            }
            for (const node of sources({graph})) {
                if (seedWidget(node, "seed")?.value !== -1 || linkedSlot(node) >= 0) continue;
                const identity = seedWidget(node, "identity")?.value;
                const entry = output[node.id];
                // Partial queues may omit a wireless source with no wired consumers.
                if (!entry && !requested.has(String(node.id))) continue;
                if (entry && (entry.class_type !== "EnvySeed" || entry.inputs.identity !== identity ||
                    ![-1, 0].includes(entry.inputs.seed))) continue;
                const seed = randomSeed();
                if (!draws.length) job = {...job, output:{...output}};
                job.output[node.id] = {...entry, class_type:"EnvySeed", inputs:{...entry?.inputs, identity, seed}};
                draws.push({node, seed});
            }
        }
        const targets = args[0]?.partialExecutionTargets;
        const dependencies = targets?.length ? new Set() : null;
        function include(id) {
            id = String(id);
            if (dependencies.has(id)) return;
            dependencies.add(id);
            for (const value of Object.values(output?.[id]?.inputs ?? {})) {
                if (Array.isArray(value) && value.length === 2) include(value[0]);
            }
        }
        if (dependencies) targets.forEach(include);
        const localDraws = [];
        for (const node of graph?._nodes ?? []) {
            const state = repeaters.get(node);
            const entry = output?.[node.id];
            const inputs = entry?.inputs;
            if (!state || entry?.class_type !== "EnvySeedRepeater" || inputs.source !== "local"
                || inputs.mode !== "Fixed" || state.seed.value !== -1 || ![-1, 0].includes(inputs.seed)
                || (dependencies && !dependencies.has(String(node.id)))) continue;
            const seed = randomSeed();
            if (job.output === output) job = {...job, output:{...output}};
            job.output[node.id] = {...entry, inputs:{...inputs, seed}};
            localDraws.push({node, state, seed});
        }
        const steps = (graph?._nodes ?? []).flatMap(node => {
            if (dependencies && !dependencies.has(String(node.id))) return [];
            const inputs = output?.[node.id]?.inputs;
            if (!repeaters.has(node) || !["Increment", "Decrement"].includes(inputs?.mode)
                || !Number.isSafeInteger(inputs.seed)) return [];
            return [{node, ...inputs}];
        });
        const result = await queue.call(this, number, job, ...args);
        if (result?.prompt_id) for (const {node, state, seed} of localDraws) {
            if (order <= (accepted.get(node) ?? 0) || state.seed.value !== -1) continue;
            accepted.set(node, order);
            state.queuedDraw = true;
            state.last = seed;
            refreshRepeater(node);
        }
        if (result?.prompt_id) for (const step of steps) {
            const {node} = step;
            const state = repeaters.get(node);
            if (state.mode.value !== step.mode || state.seed.value !== step.seed) continue;
            const delta = BigInt(step.offset) * (step.mode === "Increment" ? 1n : -1n);
            state.seed.value = Number(BigInt.asUintN(53, BigInt(step.seed) + delta));
            refreshRepeater(node);
        }
        if (result?.prompt_id) onQueued?.(result.prompt_id, graph, output);
        if (result?.prompt_id && draws.length) {
            for (const {node, seed} of draws) {
                if (order <= (accepted.get(node) ?? 0) || seedWidget(node, "seed")?.value !== -1) continue;
                accepted.set(node, order);
                liveDraws.set(node, liveDraws.get(node) ?? 0);
                rememberSeed(node, seed);
            }
            refreshSeeds(graph);
        }
        return result;
    };
}

export function watchSeeds(app, api, onQueued) {
    installQueueDraws(app, api, onQueued);
    setInterval(() => refreshSeeds(app.graph), 600);
    api.addEventListener("promptenvy-seeds", ({detail}) => {
        const graph = app.rootGraph ?? app.graph;
        for (const {id, seed, identity} of detail.draws) {
            const node = graph?.getNodeById?.(Number(id)) ??
                graph?._nodes?.find(n => String(n.id) === id);
            if (node?.comfyClass !== "EnvySeed" || seedWidget(node, "seed")?.value !== -1) continue;
            if (typeof identity === "string" && identity !== seedWidget(node, "identity")?.value) continue;
            liveDraws.set(node, detail.stamp ?? 0);
            rememberSeed(node, seed);
        }
        refreshSeeds(graph);
    });
    api.addEventListener("execution_success", async ({detail}) => {
        const graph = app.rootGraph ?? app.graph;
        const targets = graph?._nodes?.filter(n => n.comfyClass === "EnvySeed" && seedWidget(n, "seed")?.value === -1);
        if (!targets?.length || !detail.prompt_id) return;
        try {
            const job = await seedHistory(api, detail.prompt_id, 8);
            for (const n of targets) {
                const entry = job.prompt?.[2]?.[n.id];
                const value = entry?.inputs?.seed;
                const stamp = entry?.envy_draw_time;
                if (entry?.class_type !== "EnvySeed" || !Number.isSafeInteger(stamp) ||
                    stamp <= (liveDraws.get(n) ?? 0) || seedWidget(n, "seed")?.value !== -1 ||
                    entry.inputs.identity !== seedWidget(n, "identity")?.value) continue;
                liveDraws.set(n, stamp);
                rememberSeed(n, value);
            }
            refreshSeeds(graph);
        } catch { /* No history available for this queue. */ }
    });
}

async function seedHistory(api, id, attempts, signal) {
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

export function seedEditor(node, container, changed) {
    const area = document.createElement("div");
    area.dataset.seedEditor = "";
    editorSeeds.set(area, updated => {
        if (seedSource(node) !== updated) return;
        const input = area.querySelector("input");
        if (input) input.value = seedWidget(updated, "seed").value;
        changed();
    });
    area.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;align-items:center";
    container.append(area);
    function draw() {
        area.replaceChildren();
        const source = seedSource(node);
        if (linkedSlot(node) < 0 && sources(node).length) {
            const select = document.createElement("select");
            select.setAttribute("aria-label", "Seed source");
            for (const label of ["Local", ...sources(node).map(sourceLabel)]) select.add(new Option(label, label));
            select.value = source ? sourceLabel(source) : "Local";
            select.onchange = () => { choose(node, select.value); draw(); changed(); };
            area.append(select);
        }
        area.style.display = source || area.childElementCount ? "flex" : "none";
        if (!source) return;
        const input = document.createElement("input");
        input.type = "number";
        input.min = "-1";
        input.max = String(Number.MAX_SAFE_INTEGER);
        input.style.width = "170px";
        input.setAttribute("aria-label", "Broadcast seed");
        input.value = seedWidget(source, "seed").value;
        input.onchange = () => {
            try { setSeed(source, input.valueAsNumber); }
            catch (e) { alert(e.message); draw(); }
        };
        area.append(input);
        seedActions.forEach((text, i) => {
            const button = document.createElement("button");
            button.textContent = text;
            button.onclick = () => {
                try { act(source, i); } catch (e) { alert(e.message); }
            };
            area.append(button);
        });
    }
    draw();
    return area;
}

const clientValues = new WeakMap();
export const needsSeedJob = client => linkedSlot(client) >= 0 && !seedSource(client);

export function broadcastValue(node, fresh = false) {
    const source = seedSource(node);
    if (!source) return needsSeedJob(node) ? clientValues.get(node) : undefined;
    const seed = seedWidget(source, "seed").value;
    const value = seed === -1 ? (fresh ? randomSeed() : (lastSeeds.get(source) ?? randomSeed())) : seed;
    if (fresh || !lastSeeds.has(source)) rememberSeed(source, value);
    return value;
}

export function externalSeed(node) {
    return linkedSlot(node) >= 0 || !!seedSource(node);
}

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

// Submit a separate output job. Only upstream prompt dependencies enter this queue.
export async function queuePreview(app, api, node, draft, clients = [], signal) {
    signal?.throwIfAborted();
    const upstream = new Set();
    function visit(n) {
        if (!n || upstream.has(n) || n === node) return;
        upstream.add(n);
        n.inputs?.forEach((p, index) => { if (p.link != null) visit(n.getInputNode?.(index)); });
    }
    node.inputs?.forEach((p, index) => {
        if (p.link != null && p.name !== "adapter") visit(node.getInputNode?.(index));
    });
    for (const client of clients) visit(client.getInputNode?.(linkedSlot(client)));
    const targets = new Map();
    const advance = new Set();
    for (const receiver of [node, ...clients]) {
        const target = previewTarget(receiver);
        if (!target) continue;
        targets.set(receiver, target);
        const control = seedWidget(target.source, "control_after_generate");
        if (control?.afterQueued) advance.add(control);
    }
    const widgets = [...upstream].flatMap(n => n.widgets || []);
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
        if (entry.class_type === "EnvySeedRepeater" && !Array.isArray(entry.inputs.seed)) {
            const source = entry.inputs.source;
            if (output[source]?.class_type === "EnvySeed") include([source, 0]);
        }
        Object.values(entry.inputs).forEach(include);
    }
    for (const p of node.inputs || []) {
        if (p.link == null || p.name === "adapter") continue;
        if (inputs[p.name] === undefined) throw Error("Cannot read connected " + p.name);
        draft[p.name] = inputs[p.name];
        include(draft[p.name]);
    }
    const id = "envy_preview_" + Date.now();
    prompt[id] = {class_type:"PromptEnvySeedPreview", inputs:draft};
    for (const client of clients) {
        const seed = output[client.id]?.inputs.seed_value;
        if (seed == null) throw Error("Cannot read connected client seed.");
        include(seed);
        prompt[id + "_" + client.id] = {class_type:"PromptEnvySeedPreview",
            inputs:{positive:"", negative:"", seed, cleanup:false, locked:true}};
    }
    for (const target of targets.values()) target.expected = target.field.value;
    // Use the same frontend queue hooks as a normal run. Only the preview
    // branch is executable. The workflow is metadata for seed providers.
    let queued;
    if (typeof api.queuePrompt === "function") {
        queued = await api.queuePrompt(0, {workflow, output:prompt});
    } else {
        const response = await api.fetchApi("/prompt", {method:"POST", headers:{"Content-Type":"application/json"}, signal,
            body:JSON.stringify({prompt, client_id:api.clientId, extra_data:{extra_pnginfo:{workflow}}})});
        queued = await response.json();
        if (!response.ok) throw Error(queued.error?.message || "Could not queue seed preview.");
    }
    if (!queued?.prompt_id) throw Error("Could not queue seed preview.");
    // Some custom nodes restore a sentinel or prepare another draw in their hook.
    // Track those automatic writes separately from edits made while waiting.
    const unchanged = [...targets.values()].filter(target => target.field.value === target.expected);
    // Run the post-queue hooks for a submitted job even if the editor stopped
    // waiting during submission. Some providers use them to restore widgets.
    for (const w of widgets) if (!advance.has(w)) await w.afterQueued?.();
    for (const target of unchanged) target.expected = target.field.value;
    signal?.throwIfAborted();
    const job = await seedHistory(api, queued.prompt_id, 164, signal);
    signal?.throwIfAborted();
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

const repeaters = new WeakMap();

export function repeaterSelector(node, name) {
    const combo = node.addWidget("combo", name, "Local", label => choose(node, label), {values:["Local"]});
    combo.label = "Source";
    combo.tooltip = "Follow an EnvySeed or select Local to enter a seed. A wire takes priority.";
    combo.serializeValue = () => String(seedSource(node)?.id ?? "local");
    return {widget:combo};
}

export function setupRepeater(node) {
    const seed = seedWidget(node,"seed");
    const mode = seedWidget(node,"mode");
    const offset = seedWidget(node,"offset");
    const combo = seedWidget(node,"source");
    const adjusted = node.addWidget("number", "Adjusted seed", 0, null,
        {min:0, max:Number.MAX_SAFE_INTEGER, precision:0, serialize:false});
    adjusted.serialize = false;
    adjusted.disabled = true;
    seed.label = "Seed";
    mode.label = "Mode";
    offset.label = "Offset value";
    const actions = ["🎲 Random each time", "⏸ New fixed Random", "♻️ Use Last Seed"].map((label, index) =>
        node.addWidget("button", label, null, () => {
            if (index === 2 && !Number.isSafeInteger(state.last)) return;
            seed.value = index === 0 ? -1 : index === 1 ? randomSeed() : state.last;
            refreshRepeater(node);
        }, {serialize:false}));
    const state = {seed, mode, offset, combo, adjusted, actions, local:seed.value};
    mode.serializeValue = () => !seedSource(node) && linkedSlot(node) < 0 ? "Fixed" : mode.value;
    seed.options.min = -1;
    repeaters.set(node,state);
    for (const field of [seed, mode, offset]) {
        const original = field.callback;
        field.callback = function(...args) {
            original?.apply(this,args);
            if (field === mode && ["Increment", "Decrement"].includes(mode.value)) offset.value = 1;
            if (field === mode && ["Increment", "Decrement", "Locked"].includes(mode.value)) {
                seed.value = Math.max(0, state.result ?? seed.value);
            }
            state.key = null;
            refreshRepeater(node);
        };
    }
    const previous = node.onExecuted;
    node.onExecuted = function(message, ...args) {
        const value = message.envy_received?.[0];
        if (Number.isSafeInteger(value)) {
            const source = seedSource(node);
            // A receiver can report its local placeholder or an older queue.
            state.received = value;
            if (!state.queuedDraw && !source && linkedSlot(node) < 0 && seed.value === -1)
                state.last = value;
            state.executed = message.envy_adjusted?.[0];
            state.source = source;
            state.draw = lastSeeds.get(source);
            state.raw = seedWidget(source, "seed")?.value;
            state.key = null;
            refreshRepeater(node);
        }
        previous?.call(this,message,...args);
    };
    refreshRepeater(node);
}

function refreshRepeater(node) {
    const state = repeaters.get(node);
    const {seed, mode, offset, combo, adjusted} = state;
    const source = seedSource(node);
    const wired = linkedSlot(node) >= 0;
    const labels = ["Local", ...sources(node).map(sourceLabel)];
    const label = source ? sourceLabel(source) : "Local";
    const raw = seedWidget(source,"seed")?.value;
    if (!state.following) state.local = seed.value;
    // Execution can reach the repeater even when the source notification was missed.
    const draw = lastSeeds.get(source);
    if (source !== state.source || draw !== state.draw || raw !== state.raw) {
        state.received = state.executed = undefined;
        Object.assign(state, {source, draw, raw});
    }
    const received = source ? (raw === -1 ? (state.received ?? draw) : raw) : wired ? state.received : state.local;
    const local = !source && !wired;
    const stepping = ["Increment", "Decrement"].includes(mode.value);
    const independent = !wired && (local || stepping || mode.value === "Locked");
    if (local && state.following) seed.value = state.local;
    if (mode.options.values) {
        mode.options.values = wired ? ["Fixed", "Offset -", "Offset +", "Derived"]
            : [...(mode.value === "Fixed" ? ["Fixed"] : []), "Offset -", "Offset +", "Derived", "Increment", "Decrement", "Locked"];
    }
    const following = !independent;
    const offsetMode = ["Offset +", "Offset -"].includes(mode.value);
    const derived = mode.value === "Derived";
    const delta = mode.value === "Offset +" ? offset.value : -offset.value;
    const result = derived && !local ? state.executed : received == null ? undefined
        : Number(BigInt.asUintN(53, BigInt(received) + BigInt(offsetMode ? delta : 0)));
    state.result = result;
    const key = JSON.stringify([labels, label, wired, received, seed.value, mode.value, offset.value, result, state.last]);
    if (state.key === key) return;
    state.key = key;
    state.following = following;
    combo.options.values = labels;
    combo.value = label;
    function hide(field, hidden) {
        field.hidden = hidden;
        field.options.hidden = hidden;
    }
    hide(combo, wired);
    hide(mode, local);
    hide(offset, local || !(offsetMode || stepping));
    hide(adjusted, local || !(offsetMode || derived));
    state.actions.forEach(action => hide(action, !local));
    const canReuse = seed.value === -1 && Number.isSafeInteger(state.last);
    state.actions[2].label = canReuse ? "♻️ " + state.last : "♻️ Use Last Seed";
    state.actions[2].disabled = !canReuse;
    offset.label = stepping ? mode.value + " Amount" : "Offset value";
    seed.disabled = following;
    seed.label = following ? (received == null ? "Seed (pending)" : "Seed · " + received) : seed.value === -1 ? "Seed · Random" : "Seed";
    if (following) seed.value = received ?? 0;
    adjusted.label = result == null ? "Adjusted seed (pending)" : "Adjusted · " + result;
    adjusted.value = result ?? 0;
    const height = node.computeSize?.()[1];
    if (height > node.size?.[1]) node.setSize([node.size[0], height]);
    node.setDirtyCanvas?.(true, true);
}
