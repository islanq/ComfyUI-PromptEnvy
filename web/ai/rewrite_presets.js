// Saved instructions, shared by the selection menu and Zen.
import { button, element, field, iconSelect, setOptions } from "../shared/components.js";
import { removeFaded } from "../shared/fade.js";
import { icon } from "../shared/icons.js";
import { presetRequest, readRewrite, saveRewrite } from "./rewrite_store.js";
import { createModal, movableGrip, showPrompt } from "../shared/ui.js";

// Set up the menu's own preset controls, share them as tools.saved and load the list.
export function savedPresets(tools, save, remove) {
    const {api, instructions, presets, status} = tools;
    let entries = [];
    const textOf = name => entries.find(entry => entry.name === name)?.instructions || "";

    async function change(action, payload) {
        entries = await presetRequest(api, action, payload);
        setOptions(presets, [["Saved instructions", ""], ...entries.map(entry => [entry.name, entry.name])]);
        tools.menu.listChoices();
        tools.zen?.refreshPresets?.();
    }
    function choose(name) {
        presets.value = name;
        tools.zen?.selectPreset?.(name);
    }
    // Save, update or delete a preset, after asking for its name or a confirmation.
    async function edit(action, name, value, event) {
        try {
            if (action === "delete") {
                if (!name || !await showPrompt({title:"Delete preset", message:"Delete preset " + name + "?", event, action:"Delete", danger:true})) return;
                await change(action, {name});
                return;
            }
            if (!value.trim()) throw Error("Enter instructions first.");
            if (action === "update" && !name) throw Error("Select a saved preset first.");
            const next = window.prompt("Preset name", name || value.trim().slice(0,85));
            if (!next?.trim()) return;
            await change(action, {name:next.trim(), old_name:name, instructions:value.trim()});
            choose(next.trim());
        } catch (error) { status.textContent = error.message; }
    }
    // Presets used to be kept in the browser. Move any that are left to the ComfyUI profile.
    async function load() {
        try {
            const legacy = readRewrite("presets");
            if (Array.isArray(legacy) && legacy.length) {
                await change("migrate", {presets:legacy});
                saveRewrite("presets", []);
            } else await change("list");
        } catch (error) { status.textContent = error.message; }
    }

    remove.textContent = "Delete";
    remove.before(button("Update", () => edit("update", presets.value, instructions.value)));
    save.onclick = () => edit("save", "", instructions.value);
    remove.onclick = event => edit("delete", presets.value, instructions.value, event);
    presets.onchange = () => { instructions.value = textOf(presets.value); };
    tools.saved = {list:() => entries, textOf, change, choose, edit};
    tools.menu.listChoices();
    load();
}

// Ask which preset to replace with these instructions.
export function replacePreset(tools, instructions, selected) {
    const {editorLayout, panel, saved, status} = tools;
    const popup = createModal("Update preset", "pe-update-preset");
    popup.querySelector("header").prepend(icon("arrows-clockwise", "refine"));
    const constrain = movableGrip(popup, popup.querySelector("header"));
    const target = field("select", "Preset to update");
    setOptions(target, saved.list().map(entry => [entry.name, entry.name]));
    popup.append(element("label", {}, "Choose an existing preset", iconSelect("star", target)),
        element("small", {textContent:"Replace the selected preset with the current instructions."}),
        element("footer", {}, button("Cancel", () => popup.close()),
            button("Update preset", () => popup.close("update"), {icon:"check-circle", className:"pe-button-accept"})));
    if (saved.list().some(entry => entry.name === selected)) target.value = selected;
    popup.addEventListener("close", async () => {
        window.removeEventListener("resize", constrain);
        const confirmed = popup.returnValue === "update", name = target.value;
        removeFaded(popup);
        if (!confirmed || !tools.active || tools.active.pending) return;
        try {
            await saved.change("update", {name, old_name:name, instructions:instructions.trim()});
            saved.choose(name);
        } catch (error) { status.textContent = error.message; }
    }, {once:true});
    panel.append(popup);
    popup.showModal();
    editorLayout(popup, "PromptEnvy.updatePreset.layout.v1", false);
    constrain();
    window.addEventListener("resize", constrain);
}
