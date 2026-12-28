// Where a collapsed adapter sits on the side of the node it serves. attached.js draws it.

// The side each adapter attaches to.
const sides = {EnvyLoadAdapter:"left", EnvyAdaptationLoader:"right"};
// Nodes with an adapter socket to attach to.
const hosts = ["PromptEnvy", "EnvyousClient", "EnvyIdentityEdit", "EnvyLoadAdapter"];
const titleHeight = 30, spacing = 28;

export const tabLayouts = ["Vertical", "Horizontal"];
let layout = tabLayouts[0];
export function setTabLayout(value) { layout = tabLayouts.includes(value) ? value : tabLayouts[0]; }
export const vertical = () => layout === "Vertical";

// How tall each vertical tab was last drawn, so the next one goes below it.
const heights = new WeakMap();
export function setTabHeight(node, height) { heights.set(node, height); }

// Drop an adapter further away than this to detach it.
const reach = 60;

const slotNamed = (slots, name) => slots?.findIndex(slot => slot.name === name) ?? -1;

// The node this adapter is connected to and the slot it uses there, or null.
function hostOf(node) {
    if (!node.graph) return null;
    const left = sides[node.comfyClass] === "left";
    const found = left ? node.getOutputNodes?.(0) : [node.getInputNode?.(slotNamed(node.inputs, "adapter"))];
    const host = found?.find(other => hosts.includes(other?.comfyClass));
    if (!host) return null;
    const slot = slotNamed(left ? host.inputs : host.outputs, "adapter");
    return slot < 0 || (left && host.getInputNode(slot) !== node) ? null : {host, slot, left};
}

export const hostNode = node => hostOf(node)?.host;
// Whether the adapter is attached now, and on which side.
export const attachedSide = node =>
    node.properties?.promptEnvyAttached && node.flags?.collapsed && hostOf(node) ? sides[node.comfyClass] : "";

const collapsedWidth = node => node._collapsed_width ?? 80;
const shownWidth = node => node.renderingSize?.[0] ?? (node.flags?.collapsed ? collapsedWidth(node) : node.size[0]);

function dock(node, {host, slot, left}) {
    const row = host.flags?.collapsed ? host.pos[1] - titleHeight / 2 : (left ? host.getInputPos(slot) : host.getOutputPos(slot))[1];
    // Several loaders on one output stack downwards.
    const loaders = left ? [] : host.getOutputNodes(slot).filter(attachedSide);
    const above = loaders.slice(0, Math.max(0, loaders.indexOf(node)))
        .reduce((sum, other) => sum + (vertical() ? (heights.get(other) ?? titleHeight) + 4 : spacing), 0);
    return [left ? host.pos[0] - shownWidth(node) : host.pos[0] + shownWidth(host),
        row + titleHeight / 2 + above];
}

// Where each attached adapter was last put.
const placed = new WeakMap();

// Attach the adapter and remember where it was, relative to its host.
export function attach(node) {
    const found = hostOf(node);
    if (!found) return;
    node.properties.promptEnvyAttached = [node.pos[0] - found.host.pos[0], node.pos[1] - found.host.pos[1]];
    placed.delete(node);
    if (!node.flags.collapsed) node.collapse(true);
}

// Put an expanded adapter back where it was before it was attached.
export function release(node) {
    const offset = node.properties.promptEnvyAttached, host = hostNode(node);
    delete node.properties.promptEnvyAttached;
    if (host && Array.isArray(offset)) node.pos = [host.pos[0] + offset[0], host.pos[1] + offset[1]];
}

const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Keep an attached adapter beside its host. Call it whenever ComfyUI draws. `held` is whether a mouse button is down.
export function follow(node, held) {
    if (!attachedSide(node)) return;
    const target = dock(node, hostOf(node)), last = placed.get(node);
    if (last && apart(node.pos, last) > 1) {
        if (held) return;
        if (apart(node.pos, target) > reach) {
            placed.delete(node);
            delete node.properties.promptEnvyAttached;
            return;
        }
    }
    if (apart(node.pos, target) > .5) node.pos = target;
    placed.set(node, target);
}

const shown = {model:"Model", clip:"CLIP", vae:"VAE", condition:"Condition"};
// What an adapter's tab lists: the inputs it adds, or the outputs in use. Each has a slot type for its color.
export function tabParts(node) {
    const slots = sides[node.comfyClass] === "left" ? node.inputs.filter(slot => slot.link != null)
        : node.outputs.filter(slot => slot.links?.length);
    const negative = node.widgets?.find(field => field.name === "side")?.value === "negative";
    return slots.filter(slot => shown[slot.name]).map(slot =>
        ({name:slot.name, label:slot.name === "condition" && negative ? "Negative" : shown[slot.name], type:slot.type}));
}
