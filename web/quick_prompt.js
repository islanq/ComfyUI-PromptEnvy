import { api } from "../../scripts/api.js";
import { app } from "../../scripts/app.js";
import { autocomplete } from "./autocomplete.js";
import { openEditor } from "./editor.js";
import { wordingCounts } from "./history_store.js";
import { attachRewrite } from "./local_ai.js";
import { names, widget } from "./prompt_node.js";
import { createModal, loadUIStyles } from "./ui.js";
import { editorLayout, enableDragging } from "./windows.js";

const canvasPromptSelections = new WeakMap();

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
    const form = document.createElement("form");
    form.innerHTML = `<div class="pe-quick-fields"></div>
        <p role="status"></p>
        <footer>
            <button type="button" data-preview>Save &amp; open preview</button>
            <button class="pe-button-primary" type="submit">Save prompt</button>
        </footer>`;
    panel.append(form);

    const fields = form.querySelector(".pe-quick-fields");
    const status = form.querySelector("[role=status]");
    const save = form.querySelector('[type="submit"]');
    const hasLink = name => node.inputs?.some(input => input.name === name && input.link != null);
    const drafts = [];
    if (selection && (widget(node, selection.name)?.value !== selection.original || hasLink(selection.name))) selection = null;
    for (const name of selection ? [selection.name] : names) {
        const current = widget(node, name);
        if (!current || (name === "negative" && current.hidden)) continue;
        const group = document.createElement("div");
        group.className = "pe-quick-field";
        const heading = document.createElement("div");
        heading.className = "pe-quick-field-heading";
        const label = document.createElement("label");
        label.htmlFor = "pe-quick-" + name;
        label.textContent = (name === "positive" ? "Positive prompt" : "Negative prompt") +
            (selection ? " · Selected text" : "");
        const text = document.createElement("textarea");
        text.id = label.htmlFor;
        const original = String(current.value ?? "");
        text.value = selection ? original.slice(selection.start, selection.end) : original;
        text.spellcheck = false;
        text.readOnly = !!hasLink(name);
        if (text.readOnly) label.append(" · Connected input");
        heading.append(label);
        group.append(heading, text);
        fields.append(group);
        if (!text.readOnly) autocomplete(text, node, name);
        drafts.push({name, current, text, original, initial:text.value});
    }
    if (!drafts.length) return;
    const editable = drafts.filter(({text}) => !text.readOnly);
    save.disabled = !editable.length;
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

    function saveChanges() {
        const edits = drafts.filter(({text, initial}) => !text.readOnly && text.value !== initial);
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
        return true;
    }

    form.onsubmit = event => {
        event.preventDefault();
        if (saveChanges()) panel.close();
    };
    form.querySelector("[data-preview]").onclick = () => {
        if (!saveChanges()) return;
        panel.close();
        openEditor(node);
    };
    panel.addEventListener("close", () => panel.remove(), {once:true});
    document.body.append(panel);
    panel.showModal();
    enableDragging(panel);
    (drafts.find(({text}) => !text.readOnly) || drafts[0]).text.focus();
}
