// EnvySeed Repeater nodes: follow a seed, change it by an offset, or step it with each queue.
import { choose, lastSeed, linkedSlot, onRefresh, randomSeed, seedModes, seedSource, seedWidget, sourceLabel, sources } from "./seeds.js";

// What each repeater shows and last received:
// - local: its own seed, kept while it shows a source's.
// - received and executed: the seed it got and the one it sent on, from its last run.
// - source, draw and raw: the source those came from, and that source's last draw and value.
// - last: its last random draw. queuedDraw is true once that is known at queue time.
// - result: the seed it would send on now. key: everything on display, to skip needless redraws.
const repeaters = new WeakMap();
export const repeaterState = node => repeaters.get(node);

const stepModes = ["Increment", "Decrement"];
const offsetModes = ["Offset +", "Offset -"];
// Seeds wrap around at 53 bits, as in seeds.py.
const wrap = value => Number(BigInt.asUintN(53, value));

export const isStepping = mode => stepModes.includes(mode);
export const nextStep = (seed, mode, offset) => wrap(BigInt(seed) + BigInt(offset) * (mode === "Increment" ? 1n : -1n));

export function repeaterSelector(node, name) {
    const combo = node.addWidget("combo", name, "Local", label => choose(node, label), {values:["Local"]});
    combo.label = "Source";
    combo.tooltip = "Follow an Envy Seed or select Local to enter a seed. A wire takes priority.";
    combo.serializeValue = () => String(seedSource(node)?.id ?? "local");
    return {widget:combo};
}

export function setupRepeater(node) {
    const [seed, mode, offset, combo] = ["seed", "mode", "offset", "source"].map(key => seedWidget(node, key));
    const adjusted = node.addWidget("number", "Adjusted seed", 0, null,
        {min:0, max:Number.MAX_SAFE_INTEGER, precision:0, serialize:false});
    adjusted.serialize = false;
    adjusted.disabled = true;
    seed.label = "Seed";
    mode.label = "Mode";
    offset.label = "Offset value";
    const actions = seedModes.map((label, index) => node.addWidget("button", label, null, () => {
        if (index === 2 && !Number.isSafeInteger(state.last)) return;
        seed.value = index === 0 ? -1 : index === 1 ? randomSeed() : state.last;
        refreshRepeater(node);
    }, {serialize:false}));
    const state = {seed, mode, offset, combo, adjusted, actions, local:seed.value};
    mode.serializeValue = () => !seedSource(node) && linkedSlot(node) < 0 ? "Fixed" : mode.value;
    seed.options.min = -1;
    repeaters.set(node, state);
    onRefresh(node, () => refreshRepeater(node));
    for (const field of [seed, mode, offset]) {
        const original = field.callback;
        field.callback = function(...args) {
            original?.apply(this, args);
            if (field === mode) startMode(state);
            state.key = null;
            refreshRepeater(node);
        };
    }
    const previous = node.onExecuted;
    node.onExecuted = function(message, ...args) {
        receive(node, state, message);
        previous?.call(this, message, ...args);
    };
    refreshRepeater(node);
}

// Steps and locks begin from the seed on display.
function startMode({seed, mode, offset, result}) {
    if (isStepping(mode.value)) offset.value = 1;
    if (isStepping(mode.value) || mode.value === "Locked") seed.value = Math.max(0, result ?? seed.value);
}

// Take the seeds reported by a finished run.
function receive(node, state, message) {
    const value = message.envy_received?.[0];
    if (!Number.isSafeInteger(value)) return;
    const source = seedSource(node);
    // A receiver can report its local placeholder or an older queue.
    state.received = value;
    if (!state.queuedDraw && !source && linkedSlot(node) < 0 && state.seed.value === -1)
        state.last = value;
    state.executed = message.envy_adjusted?.[0];
    state.source = source;
    state.draw = lastSeed(source);
    state.raw = seedWidget(source, "seed")?.value;
    state.key = null;
    refreshRepeater(node);
}

export function refreshRepeater(node) {
    const state = repeaters.get(node);
    const {seed, mode, offset} = state;
    const source = seedSource(node), wired = linkedSlot(node) >= 0, local = !source && !wired;
    if (!state.following) state.local = seed.value;
    const received = receivedSeed(state, source, wired);
    if (local && state.following) seed.value = state.local;
    if (mode.options.values) mode.options.values = availableModes(mode.value, wired);
    const result = state.result = adjustedSeed(state, received, local);

    const labels = ["Local", ...sources(node).map(sourceLabel)], label = source ? sourceLabel(source) : "Local";
    const key = JSON.stringify([labels, label, wired, received, seed.value, mode.value, offset.value, result, state.last]);
    if (state.key === key) return;
    state.key = key;
    // Steps and locks keep their own seed, even with a source selected.
    state.following = wired || !(local || isStepping(mode.value) || mode.value === "Locked");
    state.combo.options.values = labels;
    state.combo.value = label;
    showFields(state, wired, local);
    showSeeds(state, received, result);
    const height = node.computeSize?.()[1];
    if (height > node.size?.[1]) node.setSize([node.size[0], height]);
    node.setDirtyCanvas?.(true, true);
}

// The seed arriving from the source or wire, the node's own without either, or undefined until a run reports it.
function receivedSeed(state, source, wired) {
    const raw = seedWidget(source, "seed")?.value, draw = lastSeed(source);
    // Execution can reach the repeater even when the source notification was missed.
    if (source !== state.source || draw !== state.draw || raw !== state.raw) {
        state.received = state.executed = undefined;
        Object.assign(state, {source, draw, raw});
    }
    if (source) return raw === -1 ? state.received ?? draw : raw;
    return wired ? state.received : state.local;
}

// Steps and locks need a seed of their own, so a wire rules them out. Fixed is offered only where it is already set.
function availableModes(current, wired) {
    if (wired) return ["Fixed", "Offset -", "Offset +", "Derived"];
    return [...current === "Fixed" ? ["Fixed"] : [], "Offset -", "Offset +", "Derived", "Increment", "Decrement", "Locked"];
}

// The seed the node would send on. Only the server can derive one.
function adjustedSeed({mode, offset, executed}, received, local) {
    if (mode.value === "Derived" && !local) return executed;
    if (received == null) return;
    const delta = mode.value === "Offset +" ? offset.value : -offset.value;
    return wrap(BigInt(received) + BigInt(offsetModes.includes(mode.value) ? delta : 0));
}

function showFields({mode, offset, combo, adjusted, actions}, wired, local) {
    const offsets = offsetModes.includes(mode.value);
    function hide(field, hidden) {
        field.hidden = hidden;
        field.options.hidden = hidden;
    }
    hide(combo, wired);
    hide(mode, local);
    hide(offset, local || !(offsets || isStepping(mode.value)));
    hide(adjusted, local || !(offsets || mode.value === "Derived"));
    for (const action of actions) hide(action, !local);
}

function showSeeds({seed, mode, offset, adjusted, actions, last, following}, received, result) {
    const canReuse = seed.value === -1 && Number.isSafeInteger(last);
    actions[2].label = canReuse ? "♻️ " + last : seedModes[2];
    actions[2].disabled = !canReuse;
    offset.label = isStepping(mode.value) ? mode.value + " Amount" : "Offset value";
    seed.disabled = following;
    seed.label = following ? (received == null ? "Seed (pending)" : "Seed · " + received) : seed.value === -1 ? "Seed · Random" : "Seed";
    if (following) seed.value = received ?? 0;
    adjusted.label = result == null ? "Adjusted seed (pending)" : "Adjusted · " + result;
    adjusted.value = result ?? 0;
}
