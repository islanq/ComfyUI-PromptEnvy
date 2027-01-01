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

// Hide the negative prompt and its outputs unless the setting is on or something connected uses them.
function setupNegativePrompt(node) {
    const field = widget(node, "negative");
    if (!field) return;

    hideNegativeOutputs(node, field);
    function inUse() {
        const connected = test => node.outputs?.some(output => test(output) && output.links?.length);
        const hasText = String(field.value ?? "").trim() || node.properties?.promptEnvyOriginal?.negative?.trim();
        return Boolean(node.inputs?.some(input => input.name === "negative" && input.link != null)
            || connected(isNegativeOutput)
            // These outputs carry the negative text or its LoRAs too.
            || hasText && connected(output => ["lora_stack", "adapter"].includes(output.name)));
    }

    function refresh() {
        const hidden = !(app.ui?.settings.getSettingValue(negativeSetting) || inUse());
        placeNegativeOutputs(node, hidden);
        if (!!field.hidden === hidden) return;
        const previousHeight = node.computeSize()[1];
        field.hidden = hidden;
        field.options ??= {};
        field.options.hidden = hidden;
        const minimum = node.computeSize()[1];
        node.setSize([node.size[0], Math.max(minimum, node.size[1] + minimum - previousHeight)]);
        node.setDirtyCanvas?.(true, true);
    }

    refreshAfter(node, "configure", refresh);
    refreshAfter(node, "onConnectionsChange", refresh);
    refreshAfter(node, "onResize", () => placeNegativeOutputs(node, field.hidden));
    const changed = field.callback;
    field.callback = function(...args) {
        const result = changed?.apply(this, args);
        refresh();
        return result;
    };
    negativeRefreshers.set(node, refresh);
    refresh();
}

// An output with its own position leaves its row, so the others close up. Put the hidden ones behind the first output.
function placeNegativeOutputs(node, hidden) {
    for (const slot of node.outputs ?? []) if (isNegativeOutput(slot)) slot.pos = hidden ? [node.size[0] - 9, 14] : undefined;
}

// Don't draw or click the negative outputs while the prompt is hidden, and don't leave room for them.
// They stay on the node, so output numbers in saved workflows and API links don't change.
// Nodes 2.0 always shows every output.
function hideNegativeOutputs(node, field) {
    const computeSize = node.computeSize;
    node.computeSize = function(...args) {
        const size = computeSize.apply(this, args);
        if (!field.hidden || globalThis.LiteGraph?.vueNodesMode) return size;
        const {inputs = [], outputs = []} = this;
        const rows = Math.max(inputs.filter(input => !input.widget).length, outputs.filter(output => !isNegativeOutput(output)).length);
        size[1] -= Math.max(0, outputs.length - rows) * (globalThis.LiteGraph?.NODE_SLOT_HEIGHT ?? 20);
        return size;
    };

    const hit = node.getSlotInPosition;
    if (hit) node.getSlotInPosition = function(...args) {
        const found = hit.apply(this, args);
        return field.hidden && isNegativeOutput(found?.output) ? null : found;
    };

    const wrapped = new WeakSet();
    const drawSlots = node.drawSlots;
    if (drawSlots) node.drawSlots = function(...args) {
        for (const slot of node.outputs ?? []) {
            if (!isNegativeOutput(slot) || wrapped.has(slot) || typeof slot.draw !== "function") continue;
            const draw = slot.draw;
            Object.defineProperty(slot, "draw", {configurable:true, writable:true, value:function(...args) {
                if (!field.hidden) return draw.apply(this, args);
            }});
            wrapped.add(slot);
        }
        return drawSlots.apply(this, args);
    };
}
