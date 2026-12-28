import { api } from "../../../scripts/api.js";
import { app } from "../../../scripts/app.js";
import { autocomplete } from "./autocomplete.js";
import { button, element } from "../shared/components.js";
import { openEditor } from "./editor.js";
import { icon } from "../shared/icons.js";
import { wordingCounts } from "../history/history_store.js";
import { attachRewrite } from "../ai/rewrite.js";
import { names, widget } from "../nodes/prompt_node.js";
import { createModal, loadUIStyles, openModal } from "../shared/ui.js";
import { editorLayout, enableDragging } from "../shared/windows.js";

const sideIcons = {positive:["plus-circle", "write"], negative:["minus-circle", "remove"]};
const canvasPromptSelections = new WeakMap();
// Text each node's editor was closed on without saving.
const discarded = new WeakMap();

export function trackCanvasPromptSelection(node, name, field) {
    if (!(field instanceof HTMLTextAreaElement)) return;
    function remember() {
        canvasPromptSelections.set(node, {name, field, value:field.value,
            start:field.selectionStart, end:field.selectionEnd});
    }
    for (const event of ["focus", "select", "selectionchange", "input", "pointerup", "keyup"])
        field.addEventListener(event, () => {
            if (document.activeElement === field) remember();
        });
    field.addEventListener("blur", () => {
        if (field.selectionStart !== field.selectionEnd) remember();
    });
}

function canvasPromptSelection(node) {
    const saved = canvasPromptSelections.get(node);
    if (!saved) return null;
    const {name, field} = saved;
    const current = widget(node, name);
    if (!current || current.hidden || field.disabled || field.readOnly ||
            node.inputs?.some(input => input.name === name && input.link != null)) return null;
    const focused = document.activeElement === field;
    const value = focused ? field.value : saved.value;
    const start = focused ? field.selectionStart : saved.start;
    const end = focused ? field.selectionEnd : saved.end;
    const original = String(current.value ?? "");
    if (start >= end || end > value.length || original.replace(/\r\n?/g, "\n") !== value) return null;

    // The DOM normalizes CRLF to LF. Map its selection back to the stored prompt.
    function storedOffset(offset) {
        for (const match of original.matchAll(/\r\n/g)) {
            if (match.index >= offset) break;
            offset++;
        }
        return offset;
    }
    return {name, original, start:storedOffset(start), end:storedOffset(end)};
}

export async function openPromptInput(node) {
    let selection = canvasPromptSelection(node);
    await loadUIStyles();
    if (!node.graph || document.querySelector("dialog:is(.pe-quick-prompt,.pe-editor)[open]")) return;

    const panel = createModal("Edit prompt", "pe-quick-prompt");
    const fields = element("div", {className:"pe-quick-fields"});
    const status = element("p", {role:"status"});
    const bringBack = button("Bring back unsaved text", () => {
        for (const {name, value} of discarded.get(node)) {
            const {text} = drafts.find(draft => draft.name === name);
            text.value = value;
            text.dispatchEvent(new Event("input", {bubbles:true}));
        }
        bringBack.hidden = true;
        editable[0].text.focus();
    }, {icon:"arrow-u-up-left"});
    const save = button("Save prompt", null, {type:"submit", icon:"floppy-disk", className:"pe-button-accept"});
    panel.querySelector("header").prepend(icon("pencil-simple", "write"));
    panel.append(element("form", {onsubmit:event => {
        event.preventDefault();
        if (saveChanges()) panel.close();
    }}, fields, status, element("footer", {}, bringBack, button("Save & open preview", () => {
        if (!saveChanges()) return;
        panel.close();
        openEditor(node);
    }, {icon:"eye", kind:"keep"}), save)));
    const hasLink = name => node.inputs?.some(input => input.name === name && input.link != null);
    const drafts = [];
    if (selection && (widget(node, selection.name)?.value !== selection.original || hasLink(selection.name))) selection = null;
    for (const name of selection ? [selection.name] : names) {
        const current = widget(node, name);
        if (!current || (name === "negative" && current.hidden)) continue;
        const original = String(current.value ?? "");
        const text = element("textarea", {id:"pe-quick-" + name, spellcheck:false, readOnly:!!hasLink(name),
            value:selection ? original.slice(selection.start, selection.end) : original});
        fields.append(element("div", {className:"pe-quick-field"},
            element("div", {className:"pe-quick-field-heading"}, element("label", {htmlFor:text.id},
                icon(...sideIcons[name]), (name === "positive" ? "Positive prompt" : "Negative prompt") +
                    (selection ? " · Selected text" : "") + (text.readOnly ? " · Connected input" : ""))), text));
        if (!text.readOnly) autocomplete(text, node, name);
        drafts.push({name, current, text, original, initial:text.value});
    }
    if (!drafts.length) return;
    const editable = drafts.filter(({text}) => !text.readOnly);
    save.disabled = !editable.length;
    bringBack.hidden = !discarded.get(node)?.every(({name, initial}) =>
        editable.some(draft => draft.name === name && draft.initial === initial));
    if (editable.length) {
        const templates = Object.fromEntries(editable.map(({name, text}) => [name, text]));
        attachRewrite(panel, templates, {}, api, undefined,
            (text, choices) => wordingCounts(api, app, text, choices), editorLayout, app.ui.settings, {quick:true,
                surrounding:selection ? {[selection.name]:{before:selection.original.slice(0, selection.start),
                    after:selection.original.slice(selection.end)}} : {}});
    }
    if (widget(node, "locked")?.value)
        status.textContent = "This node is locked. Saved text will be used literally until you unlock it.";
    else if (save.disabled)
        status.textContent = "Edit the connected prompt at its source.";

    const changed = () => editable.filter(({text, initial}) => text.value !== initial);
    let saved = false;
    panel.addEventListener("close", () => {
        const edits = changed();
        if (saved) discarded.delete(node);
        else if (edits.length) discarded.set(node, edits.map(({name, initial, text}) => ({name, initial, value:text.value})));
    });

    function saveChanges() {
        const edits = changed();
        if (!node.graph) {
            status.textContent = "This node is no longer in the workflow.";
            return false;
        }
        if (edits.some(({name, current, original}) =>
                hasLink(name) || widget(node, name) !== current || String(current.value ?? "") !== original)) {
            status.textContent = "The node’s prompt or connection changed. Close and reopen this editor.";
            return false;
        }
        if (edits.length) {
            const graph = node.graph;
            graph.beforeChange?.();
            try {
                delete node.properties.promptEnvyApiSources;
                for (const {current, text, original} of edits) {
                    const value = selection
                        ? original.slice(0, selection.start) + text.value + original.slice(selection.end)
                        : text.value;
                    current.value = value;
                    current.callback?.(value, app.canvas, node);
                }
            } finally {
                graph.afterChange?.();
            }
            node.setDirtyCanvas?.(true, true);
        }
        return saved = true;
    }

    openModal(panel, enableDragging);
    (drafts.find(({text}) => !text.readOnly) || drafts[0]).text.focus();
}
