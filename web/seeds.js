const lastSeeds = new WeakMap();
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
    const combo = node.addWidget("combo", name, "Local", label => choose(node, label),
        {values:["Local"], serialize:true});
    combo.label = "Seed source";
    combo.tooltip = "Choose an EnvySeed broadcast or Local. A direct seed connection takes priority.";
    combo.serializeValue = () => String(seedSource(node)?.id ?? "local");
    const number = node.addWidget("number", "Broadcast seed", 0, v => setSeed(seedSource(node), v),
        {min:-1, max:Number.MAX_SAFE_INTEGER, step:10, precision:0, serialize:false});
    const buttons = seedButtons(node, () => seedSource(node));
    for (const field of [number, ...buttons]) field.serialize = false;
    seedControls.set(node, {combo, number, buttons});
    for (const field of [combo, number, ...buttons]) field.hidden = true;
    return {widget:combo};
}

function seedButtons(node, get) {
    return seedActions.map((label, i) => node.addWidget("button", label, null, () => {
        try { act(get(), i); } catch (e) { alert(e.message); }
    }, {serialize:false}));
}

export function setupSeedNode(node) {
    const identity = seedWidget(node, "identity");
    identity.label = "🪪 identity";
    seedButtons(node, () => node);
    const previous = node.onExecuted;
    node.onExecuted = function(message, ...args) {
        if (Number.isSafeInteger(message.envy_seed?.[0])) lastSeeds.set(node, message.envy_seed[0]);
        previous?.call(this, message, ...args);
    };
}

function refreshSeeds(graph) {
    if (!graph?._nodes) return;
    for (const node of graph._nodes) {
        const controls = seedControls.get(node);
        if (!controls) continue;
        const {combo, number, buttons} = controls;
        const list = sources(node), source = seedSource(node);
        const labels = ["Local", ...list.map(sourceLabel)];
        const value = source ? sourceLabel(source) : "Local";
        const hidden = !list.length || linkedSlot(node) >= 0;
        const next = seedWidget(source, "seed")?.value ?? 0;
        if (combo.hidden === hidden && combo.value === value && number.value === next &&
            JSON.stringify(combo.options.values) === JSON.stringify(labels)) continue;
        combo.options.values = labels;
        combo.value = value;
        combo.hidden = hidden;
        for (const w of [number, ...buttons]) w.hidden = !source;
        number.value = next;
        const client = node.comfyClass === "EnvyousClient";
        for (const key of client ? ["seed_mode","seed_value"] : ["seed","control_after_generate"]) {
            const w = seedWidget(node, key);
            if (w && linkedSlot(node) < 0) w.hidden = !!source;
        }
        if (source && node.computeSize && node.size) {
            const h = node.computeSize()[1];
            if (node.size[1] < h) node.setSize([node.size[0], h]);
        }
        node.setDirtyCanvas?.(true, true);
    }
}

export function watchSeeds(app, api) {
    setInterval(() => refreshSeeds(app.graph), 600);
    api.addEventListener("execution_success", async ({detail}) => {
        const graph = app.graph;
        const targets = graph?._nodes?.filter(n => n.comfyClass === "EnvySeed");
        if (!targets?.length || !detail.prompt_id) return;
        try {
            const job = await seedHistory(api, detail.prompt_id, 8);
            for (const n of targets) {
                const entry = job.prompt?.[2]?.[n.id];
                const value = entry?.inputs?.seed;
                if (entry?.class_type === "EnvySeed" && Number.isSafeInteger(value) && value >= 0)
                    lastSeeds.set(n, value);
            }
        } catch { /* No history available for this queue. */ }
    });
}

async function seedHistory(api, id, attempts) {
    for (let i = 0; i < attempts; i++) {
        await new Promise(resolve => setTimeout(resolve, i < 5 ? 200 : 750));
        const response = await api.fetchApi("/history/" + encodeURIComponent(id), {cache:"no-store"});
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
    lastSeeds.set(source, value);
    return value;
}

export function externalSeed(node) {
    return linkedSlot(node) >= 0 || !!seedSource(node);
}

// Submit a separate output job. Only upstream prompt dependencies enter this queue.
export async function queuePreview(app, api, node, draft, clients = []) {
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
    const widgets = [...upstream].flatMap(n => n.widgets || []);
    for (const w of widgets) await w.beforeQueued?.();
    const {output} = await app.graphToPrompt();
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
    const response = await api.fetchApi("/prompt", {method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({prompt, client_id:api.clientId})});
    const queued = await response.json();
    if (!response.ok || !queued.prompt_id) throw Error(queued.error?.message || "Could not queue seed preview.");
    for (const w of widgets) await w.afterQueued?.();
    const job = await seedHistory(api, queued.prompt_id, 164);
    const metadata = job.outputs[id]?.envy_preview?.[0];
    if (!metadata) throw Error("No seed preview returned. Check the ComfyUI queue.");
    for (const client of clients) {
        const data = job.outputs[id + "_" + client.id]?.envy_preview?.[0];
        if (!data) throw Error("Missing client seed preview.");
        clientValues.set(client, JSON.parse(data).seed);
    }
    const result = JSON.parse(metadata);
    const source = seedSource(node);
    if (source) lastSeeds.set(source, result.seed);
    return result;
}
