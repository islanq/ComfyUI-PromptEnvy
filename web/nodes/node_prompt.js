// Everything added to the main PromptEnvy node: suggestions, buttons, labels and hiding the negative prompt.
import { api } from "../../../scripts/api.js";
import { app } from "../../../scripts/app.js";
import { autocomplete } from "../editor/autocomplete.js";
import { closePreview, configurePrePreview, openEditor } from "../editor/editor.js";
import { workflowNodes } from "../director/client_store.js";
import { attachHistory } from "../history/history.js";
import { openInspector } from "../inspector/inspector.js";
import { insertSnippet, openLibrary } from "../library/library.js";
import { macroData } from "../library/library_store.js";
import { rememberPicks } from "../library/memory_store.js";
import { addNodeIcon } from "./node_icons.js";
import { onTextBox } from "./node_text.js";
import { addMenuItem, hideEditorValue, refreshAfter, textBox } from "./node_widgets.js";
import { apply, names, negativeSetting, widget } from "./prompt_node.js";
import { openPromptInput, trackCanvasPromptSelection } from "../editor/quick_prompt.js";
import { keepUnusedSeed, layoutSeeds } from "./seeds.js";
import { announceSetting } from "../settings_store.js";
import { enableDragging } from "../shared/windows.js";

// [widget, label, tooltip, icon, icon color]
const controls = [
    ["seed", "Seed", "Controls wildcard and choice selection. Use the same seed and inputs to repeat a prompt."],
    ["control_after_generate", "Seed Control", "Keep the seed fixed, increment or decrement it, or randomize it for the next generation. The seed stays the same while nothing in the prompt is random."],
    ["locked", "Locked", "Use the current text literally, skipping expansion and cleanup. Restore templates in Resolve & Preview to recover the originals."],
    ["broadcast", "Broadcast", "Share the seed, variables and base adapter with Envyous Clients using this Director name."],
    ["director", "Director", "Enter the same name on each client. Enable only one broadcaster per name."],
    ["macros", "Snippets", "Save, search and insert reusable text or a macro in either prompt.", "books", "write"],
    ["Prompt history", "Prompt History", "Review, rate or restore previous runs. Enable Record executed prompts in PromptEnvy settings to collect them.",
        "clock-counter-clockwise", "keep"],
    ["Seed & cache inspector", "Seed & Cache Inspector", "Start monitoring and queue two runs to compare seeds, inputs and cached nodes.",
        "fingerprint", "refine"],
    ["Edit Prompt", "Edit Prompt", "Edit the node’s text without opening Resolve & Preview.", "pencil-simple", "write"],
    ["Resolve / Preview", "Resolve & Preview", "Preview or lock resolved text, manage recipes and edit Director variables.", "eye", "main"],
];

const negativeOutputs = ["negative", "negative_clean"];
const isNegativeOutput = slot => negativeOutputs.includes(slot?.name);

export function setupPromptNode(node) {
    const removed = node.onRemoved;
    node.onRemoved = function(...args) {
        closePreview(node);
        return removed?.apply(this, args);
    };
    for (const key of names) {
        onTextBox(node, key, field => {
            autocomplete(field, node, key);
            trackCanvasPromptSelection(node, key, field);
        });
    }
    attachHistory(node, app, api, apply, enableDragging);
    const recorded = node.onExecuted;
    node.onExecuted = function(message, ...args) {
        for (const picks of message?.promptenvy_picks || []) rememberPicks(api, picks);
        return recorded?.call(this, message, ...args);
    };
    node.addWidget("button", "Seed & cache inspector", null, () => openInspector(enableDragging, api, app), {serialize:false});
    node.addWidget("button", "Edit Prompt", null, () => openPromptInput(node), {serialize:false});
    node.addWidget("button", "Resolve / Preview", null, () => openEditor(node), {serialize:false});
    const cleanup = widget(node, "cleanup");
    if (cleanup) hideEditorValue(cleanup);
    labelControls(node);
    announceToggles(node);
    addMenuItem(node, () => ({content:"Pre-preview cleanup…", callback:() => configurePrePreview(node)}));
    fixOldWidgetOrder(node);
    layoutSeeds(node);
    keepUnusedSeed(node);
    setupNegativePrompt(node);
}

// The Snippets button. It is saved in the "macros" widget slot, and sends the snippets a prompt uses to the server.
export function libraryButton(node, name) {
    const library = node.addWidget("button", name, "", () => {
        openLibrary(api, enableDragging, (side, value, append) => {
            const target = widget(node, side), field = textBox(target);
            if (field) insertSnippet(field, value, append);
            else apply(node, {[side]: target.value + (target.value ? ", " : "") + value},
                node.properties.promptEnvyOriginal);
        });
    }, {serialize: true});
    library.label = "Snippets";
    library.serializeValue = () => macroData(api, {
        positive: widget(node, "positive").value,
        negative: widget(node, "negative").value,
        locked: widget(node, "locked").value,
    });
    return {widget: library};
}

function labelControls(node) {
    for (const [key, label, tooltip, icon, kind] of controls) {
        const field = widget(node, key);
        if (!field) continue;
        field.label = label;
        if (icon) addNodeIcon(field, icon, kind);
        field.tooltip = tooltip;
        if (field.options) field.options.tooltip = tooltip;
    }
}

// Report Locked and Broadcast in the server console when the user switches them, not when a workflow loads.
function announceToggles(node) {
    const fields = [widget(node, "locked"), widget(node, "broadcast")].filter(Boolean);
    const known = new Map(fields.map(field => [field, field.value]));
    for (const field of fields) {
        const previous = field.callback;
        field.callback = function(enabled, ...args) {
            const result = previous?.call(this, enabled, ...args);
            if (known.get(field) !== enabled && !app.configuringGraph && !node.graph?.configuring) announceSetting(field.label, field.label, enabled);
            known.set(field, enabled);
            return result;
        };
    }
    const configure = node.configure;
    if (configure) node.configure = function(...args) {
        const result = configure.apply(this, args);
        for (const field of fields) known.set(field, field.value);
        return result;
    };
}

// In older workflows, the Snippets placeholder and Broadcast occupied
// each other's slots. Only Broadcast can contain a boolean.
function fixOldWidgetOrder(node) {
    const saved = node.widgets.filter(field => field.serialize !== false);
    const broadcast = saved.findIndex(field => field.name === "broadcast");
    const macros = saved.findIndex(field => field.name === "macros");
    const configure = node.configure;
    if (broadcast < 0 || macros < 0 || !configure) return;
    node.configure = function(info, ...args) {
        const values = info?.widgets_values;
        if (Array.isArray(values) && typeof values[macros] === "boolean" && typeof values[broadcast] !== "boolean") {
            const migrated = values.slice();
            [migrated[broadcast], migrated[macros]] = [values[macros], values[broadcast]];
            info = {...info, widgets_values:migrated};
        }
        return configure.call(this, info, ...args);
    };
}

const negativeRefreshers = new WeakMap();

// Show or hide the negative prompt on every node, and in an open editor, after the setting changes.
export function refreshNegativePrompts(graph) {
    for (const node of workflowNodes(graph)) negativeRefreshers.get(node)?.();
    document.dispatchEvent(new Event("promptenvy-negative"));
}

// Hide the negative prompt unless the setting is on. Its outputs go too, except connected ones, so links stay in view.
function setupNegativePrompt(node) {
    const field = widget(node, "negative");
    if (!field) return;

    const hiddenOutputs = new Set();
    hideNegativeOutputs(node, hiddenOutputs);

    function refresh(loaded = false) {
        const hidden = !app.ui?.settings.getSettingValue(negativeSetting);
        const previousHeight = node.computeSize()[1];
        const unchanged = !!field.hidden === hidden;
        const previousOutputs = hiddenOutputs.size;
        hiddenOutputs.clear();
        for (const slot of node.outputs ?? [])
            if (hidden && isNegativeOutput(slot) && !slot.links?.length) hiddenOutputs.add(slot.name);
        placeNegativeOutputs(node, hiddenOutputs);
        if (unchanged && hiddenOutputs.size === previousOutputs) return;
        field.hidden = hidden;
        field.options ??= {};
        field.options.hidden = hidden;
        const minimum = node.computeSize()[1];
        // A loaded node already has its saved size.
        const change = loaded ? 0 : minimum - previousHeight;
        node.setSize([node.size[0], Math.max(minimum, node.size[1] + change)]);
        node.setDirtyCanvas?.(true, true);
    }

    refreshAfter(node, "configure", () => refresh(true));
    refreshAfter(node, "onConnectionsChange", () => refresh());
    refreshAfter(node, "onResize", () => placeNegativeOutputs(node, hiddenOutputs));
    negativeRefreshers.set(node, refresh);
    refresh();
}

// An output with its own position leaves its row, so the others close up. Put the hidden ones behind the first output.
function placeNegativeOutputs(node, hiddenOutputs) {
    for (const slot of node.outputs ?? [])
        if (isNegativeOutput(slot)) slot.pos = hiddenOutputs.has(slot.name) ? [node.size[0] - 9, 14] : undefined;
}

// Don't draw or click the hidden negative outputs, and don't leave room for them.
// They stay on the node, so output numbers in saved workflows and API links don't change.
// Nodes 2.0 always shows every output.
function hideNegativeOutputs(node, hiddenOutputs) {
    const computeSize = node.computeSize;
    node.computeSize = function(...args) {
        const size = computeSize.apply(this, args);
        if (!hiddenOutputs.size || globalThis.LiteGraph?.vueNodesMode) return size;
        const {inputs = [], outputs = []} = this;
        const rows = Math.max(inputs.filter(input => !input.widget).length, outputs.filter(output => !hiddenOutputs.has(output.name)).length);
        size[1] -= Math.max(0, outputs.length - rows) * (globalThis.LiteGraph?.NODE_SLOT_HEIGHT ?? 20);
        return size;
    };

    const hit = node.getSlotInPosition;
    if (hit) node.getSlotInPosition = function(...args) {
        const found = hit.apply(this, args);
        return hiddenOutputs.has(found?.output?.name) ? null : found;
    };

    const wrapped = new WeakSet();
    const drawSlots = node.drawSlots;
    if (drawSlots) node.drawSlots = function(...args) {
        for (const slot of node.outputs ?? []) {
            if (!isNegativeOutput(slot) || wrapped.has(slot) || typeof slot.draw !== "function") continue;
            const draw = slot.draw;
            Object.defineProperty(slot, "draw", {configurable:true, writable:true, value:function(...args) {
                if (!hiddenOutputs.has(slot.name)) return draw.apply(this, args);
            }});
            wrapped.add(slot);
        }
        return drawSlots.apply(this, args);
    };
}
