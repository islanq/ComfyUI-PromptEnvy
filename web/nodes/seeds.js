// Seed sources and the seed controls on nodes. Keep DOM code in seed_editor.js.
// Draws for each queue are in seed_queue.js, text previews in seed_preview.js and repeaters in seed_repeater.js.

// The last value drawn by each Envy Seed, and its button that brings that value back.
const lastSeeds = new WeakMap();
const lastButtons = new WeakMap();
// When each Envy Seed's latest draw was made, on the server's clock. Older reports can still arrive afterwards.
export const liveDraws = new WeakMap();
// The EnvySeed each node follows until one is chosen on it.
const selectedSeeds = new WeakMap();
const seedControls = new WeakMap();
// Seeds that clients received through a wire, known only after a preview.
export const clientValues = new WeakMap();
// Redraws a node's seed controls after a source changes.
const refreshers = new WeakMap();

let seedEdited = () => {};
// Call back with an Envy Seed after its value changes. seed_editor.js uses this to redraw open editors.
export function onSeedEdited(callback) { seedEdited = callback; }

export const seedWidget = (node, key) => node?.widgets?.find(w => w.name === key);
export const sourceLabel = n => (seedWidget(n, "identity")?.value || "EnvySeed") + "  #" + n.id;
// The EnvySeeds in this node's graph that aren't muted (2) or bypassed (4).
export const sources = node => (node.graph?._nodes || []).filter(n =>
    n.comfyClass === "EnvySeed" && ![2,4].includes(n.mode));
export const linkedSlot = node => node.inputs?.findIndex(i =>
    i.name === (node.comfyClass === "EnvyousClient" ? "seed_value" : "seed") && i.link != null) ?? -1;
// On nodes these are plain text, so an emoji stands in for an icon.
export const seedActions = ["🎲 Randomize each time", "⏸️ New Fixed Random Seed", "♻️ Use Last Seed"];
// The same three actions, as named on nodes that follow a seed.
export const seedModes = ["🎲 Random each time", "⏸ New fixed Random", "♻️ Use Last Seed"];

// A random whole number of up to 53 bits, the largest that JavaScript keeps exact.
export function randomSeed() {
    const [hi, lo] = crypto.getRandomValues(new Uint32Array(2));
    return (hi & 0x1fffff) * 4294967296 + lo;
}

export const lastSeed = source => lastSeeds.get(source);
const lastButton = node => lastButtons.get(node) ?? seedWidget(node, seedActions[2]);

export function rememberSeed(source, value) {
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

// The EnvySeed a node follows: the wired one, the chosen one, or else the first in the graph.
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

export const externalSeed = node => linkedSlot(node) >= 0 || !!seedSource(node);
// Whether a client's seed comes from another node, so only a queued job can tell its value.
export const needsSeedJob = client => linkedSlot(client) >= 0 && !seedSource(client);

// The seed a node receives, or undefined when it isn't known. A fresh one draws again if the source is random.
export function broadcastValue(node, fresh = false) {
    const source = seedSource(node);
    if (!source) return needsSeedJob(node) ? clientValues.get(node) : undefined;
    const seed = seedWidget(source, "seed").value;
    const value = seed === -1 ? (fresh ? randomSeed() : (lastSeeds.get(source) ?? randomSeed())) : seed;
    if (fresh || !lastSeeds.has(source)) rememberSeed(source, value);
    return value;
}

export function setSeed(source, value) {
    if (!Number.isSafeInteger(value) || value < -1) throw Error("Enter -1 or a nonnegative safe integer.");
    const field = seedWidget(source, "seed");
    if (!field) throw Error("Select an available Envy Seed.");

    source.graph?.beforeChange?.();
    field.value = value;
    if (value !== -1) resetLast(source);
    field.callback?.(value);
    source.graph?.afterChange?.();
    source.setDirtyCanvas?.(true, true);
    refreshSeeds(source.graph);
    seedEdited(source);
}

// Run one of the seedActions by its index.
export function act(source, index) {
    const value = index === 0 ? -1 : index === 1 ? randomSeed() : lastSeeds.get(source);
    if (value === undefined) throw Error("Resolve or queue this seed once before using its last value.");
    setSeed(source, value);
}

// Follow the EnvySeed with this label, or use the node's own seed.
export function choose(node, label) {
    const source = sources(node).find(n => sourceLabel(n) === label);
    node.graph?.beforeChange?.();
    node.properties.promptEnvySeedId = source ? String(source.id) : "local";
    node.graph?.afterChange?.();
    refreshSeeds(node.graph);
}

// The widget that saves which seed a node follows, with controls to change that seed from here.
export function seedSelector(node, name) {
    // Keep the API field in its original workflow slot. Only move display widgets.
    const field = node.addWidget("button", name, "", () => {}, {serialize:true, hidden:true});
    field.hidden = true;
    field.computeSize = () => [0, -4];
    field.serializeValue = () => String(seedSource(node)?.id ?? "local");
    const combo = node.addWidget("combo", "Seed source", "Local", label => choose(node, label),
        {values:["Local"], serialize:false});
    combo.label = "Seed source";
    combo.tooltip = "Choose an Envy Seed broadcast or Local. A direct seed connection takes priority.";

    const number = node.addWidget("number", "Broadcast seed", 0, v => setSeed(seedSource(node), v),
        {min:-1, max:Number.MAX_SAFE_INTEGER, step:10, precision:0, serialize:false});
    number.label = "Seed";
    number.tooltip = "Edit the shared Envy Seed. Use -1 for a new seed each queue.";
    const mode = node.addWidget("combo", "Broadcast control", seedModes[0], choice => {
        try { act(seedSource(node), seedModes.indexOf(choice)); }
        catch (error) { alert(error.message); }
        refreshSeeds(node.graph);
    }, {values:[...seedModes], serialize:false});
    mode.label = "Seed Control";
    mode.tooltip = "Randomize every queue, draw a fixed seed once, or keep the last observed seed.";
    for (const w of [combo, number, mode]) w.serialize = false;
    seedControls.set(node, {combo, number, mode});
    onRefresh(node, () => refreshNode(node));
    return {widget:field};
}

// Add the action buttons to an Envy Seed and keep its last draw up to date.
export function setupSeedNode(node) {
    const identity = seedWidget(node, "identity");
    identity.label = "🪪 identity";
    const buttons = seedActions.map((label, i) => node.addWidget("button", label, null, () => {
        try { act(node, i); } catch (e) { alert(e.message); }
    }, {serialize:false}));
    const last = buttons[2];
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

// Whether a new seed could change a PromptEnvy node's results. Unsure counts as yes, such as for a connected text.
function seedMatters(node) {
    const linked = name => node.inputs?.some(input => input.name === name && input.link != null);
    const used = name => node.outputs?.some(output => output.name === name && output.links?.length);
    // These pass the seed itself on to other nodes.
    if (linked("seed") || seedWidget(node, "broadcast")?.value || used("metadata") || used("info")) return true;
    if (["positive", "negative", "locked"].some(linked)) return true;
    if (seedWidget(node, "locked")?.value) return false;
    if (["input_1", "caption", "inputs"].some(linked)) return true;
    // Choices, scripts, snippets and local variables all use braces.
    return ["positive", "negative"].some(key =>
        /__|\{|```/.test(String(seedWidget(node, key)?.value ?? "").replace(/\{\{[A-Za-z_]\w*\}\}/g, "")));
}

// ComfyUI runs every later node again when the seed changes, so leave it alone when nothing uses it.
export function keepUnusedSeed(node) {
    const control = seedWidget(node, "control_after_generate");
    // ComfyUI changes the seed in one of these, depending on its "Widget control mode" setting.
    for (const key of ["beforeQueued", "afterQueued"]) {
        const change = control?.[key];
        if (change) control[key] = function(...args) {
            if (seedMatters(node)) return change.apply(this, args);
        };
    }
}

// Put the seed controls above the node's own seed, once all of its widgets exist.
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
    for (const field of [seedWidget(node, "broadcast"), seedWidget(node, "mode"), seedWidget(node, "seed_mode")].filter(Boolean)) {
        const callback = field.callback;
        field.callback = function(...args) {
            const result = callback?.apply(this, args);
            refreshNode(node);
            return result;
        };
    }
    refreshNode(node);
}

export function onRefresh(node, refresh) { refreshers.set(node, refresh); }

export function refreshSeeds(graph) {
    for (const node of graph?._nodes || []) refreshers.get(node)?.();
}

// Show the fields that apply now, and grow the node if they need more room.
function refreshNode(node) {
    const controls = seedControls.get(node);
    let dirty = false;
    if (node.comfyClass === "PromptEnvy")
        dirty = setHidden(seedWidget(node, "director"), !seedWidget(node, "broadcast")?.value);
    if (node.comfyClass === "EnvyousClient") for (const key of ["director", "family"])
        dirty = setHidden(seedWidget(node, key), standalone(node)) || dirty;
    if (controls) {
        const source = seedSource(node);
        dirty = hideUnused(node, controls, source) || dirty;
        dirty = showSource(node, controls, source) || dirty;
    }
    if (!dirty) return;
    if (node.computeSize && node.size) {
        const h = node.computeSize()[1];
        if (node.size[1] < h) node.setSize([node.size[0], h]);
    }
    node.setDirtyCanvas?.(true, true);
}

// Returns whether the widget changed.
function setHidden(w, hidden) {
    if (!w || !!w.hidden === hidden) return false;
    w.hidden = hidden;
    if (w.options) w.options.hidden = hidden;
    return true;
}

const standalone = client => seedWidget(client, "mode")?.value === "Standalone";

// Fields of a client's own seed that its mode ignores.
function ignored(node, field) {
    if (node.comfyClass !== "EnvyousClient") return false;
    if (field.name === "seed_mode") return standalone(node);
    return !standalone(node) && ["derived", "inherit"].includes(seedWidget(node, "seed_mode")?.value);
}

// A wire replaces every seed field, and a source replaces the node's own.
function hideUnused(node, {combo, number, mode}, source) {
    const wired = linkedSlot(node) >= 0;
    const own = (node.comfyClass === "EnvyousClient" ? ["seed_mode", "seed_value"] : ["seed", "control_after_generate"])
        .map(key => seedWidget(node, key)).filter(w => w && !w.type?.startsWith("converted-widget"));
    const changes = [setHidden(combo, wired), setHidden(number, !source), setHidden(mode, !source),
        ...own.map(w => setHidden(w, wired || !!source || ignored(node, w)))];
    return changes.includes(true);
}

// Copy the source's name and value into the controls. Returns whether anything changed.
function showSource(node, {combo, number, mode}, source) {
    const labels = ["Local", ...sources(node).map(sourceLabel)];
    const value = source ? sourceLabel(source) : "Local";
    const seed = seedWidget(source, "seed")?.value ?? 0;
    const action = seed === -1 ? seedModes[0] : seedModes[2];
    if (combo.value === value && number.value === seed && mode.value === action &&
        JSON.stringify(combo.options.values) === JSON.stringify(labels)) return false;
    combo.options.values = labels;
    combo.value = value;
    number.value = seed;
    mode.value = action;
    return true;
}
