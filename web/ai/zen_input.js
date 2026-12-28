// Zen's left side: the selected text, and the instructions for changing it.
import { button, element, field, iconSelect, setOptions } from "../shared/components.js";
import { replacePreset } from "./rewrite_presets.js";
import { readRewrite, rewriteTemplates } from "./rewrite_store.js";
import { referencePanel } from "./vision.js";

// The selected text can be edited before it is sent, or applied without running AI.
export function sourceEditor(tools, zen) {
    const {active, debug, results, status} = tools;
    const box = zen.querySelector(".pe-zen-input > textarea");
    const selected = active.original.slice(active.start, active.end);
    box.value = active.text ?? selected;
    const apply = button("Apply text", () => { if (!tools.active?.pending) tools.applySelection(box.value); }, {
        icon:"check-circle", className:"pe-zen-plain", title:"Replace the original selection with this edited text without running AI"});
    const caption = box.previousElementSibling;
    caption.querySelector("small").textContent = active.side + (active.preview ? " preview" : " template");
    caption.append(apply);
    box.oninput = () => {
        if (!tools.active) return;
        // Replies to the earlier text no longer apply.
        active.text = box.value;
        tools.controller?.abort();
        active.pending = false;
        active.review = null;
        results.replaceChildren();
        debug.reset();
        status.textContent = "";
        zen.render();
    };
    return {box, render() {
        box.disabled = !!active.pending;
        apply.disabled = !!active.pending || box.value === selected;
    }};
}

// The template list, instructions, reference images and preset buttons. Calls edited when the instructions change.
export function instructionEditor(tools, zen, editingCustom, edited) {
    const {active, api, instructions, models, saved, status} = tools;
    const place = zen.querySelector(".pe-zen-instructions"), command = place.querySelector("textarea");
    const picker = field("select", "Rewrite template");
    place.querySelector(".pe-zen-caption").append(iconSelect("pencil-simple", picker));
    setOptions(picker, Object.keys(rewriteTemplates).map(name => [name, name]));
    const savedGroup = element("optgroup", {label:"Saved instructions"});
    picker.append(savedGroup);
    const listSaved = () => savedGroup.replaceChildren(...saved.list().map(({name}) => new Option(name, "saved:" + name)));
    listSaved();
    picker.onchange = () => {
        command.value = rewriteTemplates[picker.value] ?? saved.textOf(picker.value.slice(6));
        edited();
        if (picker.value === "Custom") command.focus();
    };
    command.oninput = () => {
        picker.value = "Custom";
        edited();
    };

    // Start from what was being written in the menu, or else from the default for a selection.
    picker.value = editingCustom ? "Custom" : active.mode || "Rewrite";
    picker.onchange();
    if (picker.value === "Custom") command.value = instructions.value;
    const initial = readRewrite("defaultInstruction");
    if (!editingCustom && active.start !== active.end && initial?.text) {
        picker.value = rewriteTemplates[initial.mode] === initial.text ? initial.mode : "Custom";
        command.value = initial.text;
    }
    zen.references = referencePanel(zen, place, api, picker, active.start === active.end, models);

    let selectedPreset;
    const remove = button("Delete preset", event => {
        if (!tools.active.pending) saved.edit("delete", selectedPreset, command.value, event);
    }, {icon:"trash", kind:"remove"});
    place.querySelector(".pe-zen-presets").append(
        button("Save preset", () => {
            if (!tools.active.pending) saved.edit("save", "", command.value);
        }, {icon:"floppy-disk"}),
        button("Update preset", () => {
            if (tools.active.pending) return;
            if (!command.value.trim()) return command.focus();
            if (!saved.list().length) { status.textContent = "No saved presets to update."; return; }
            replacePreset(tools, command.value, selectedPreset);
        }, {icon:"arrows-clockwise"}),
        remove,
        button("Set as default", () => {
            if (!command.value.trim() && !zen.systemPrompt()?.trim()) return command.focus();
            saveDefault(status, picker.value, command.value);
        }, {icon:"push-pin", title:"Use these instructions for future text selections in Zen on this browser."}));
    function notePreset() {
        selectedPreset = picker.value.startsWith("saved:") ? picker.value.slice(6) : "";
        remove.hidden = !selectedPreset;
    }
    notePreset();
    picker.addEventListener("change", notePreset);
    zen.selectPreset = name => {
        picker.value = "saved:" + name;
        notePreset();
    };
    zen.refreshPresets = () => {
        const previous = picker.value;
        listSaved();
        picker.value = [...picker.options].some(option => option.value === previous) ? previous : "Custom";
        notePreset();
    };
    return {picker, command};
}

function saveDefault(status, mode, text) {
    const key = "PromptEnvy.Rewrite.defaultInstruction";
    try {
        localStorage.setItem(key, JSON.stringify({mode, text}));
        status.textContent = "Default instruction saved in browser local storage · " + key;
    } catch {
        status.textContent = "Could not save default instruction. Check browser storage.";
    }
}
