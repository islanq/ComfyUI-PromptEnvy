// The small menu shown beside selected text: launch an instruction, stash the text or open Zen.
import { element, iconButton } from "../shared/components.js";
import { readRewrite, saveRewrite } from "./rewrite_store.js";
import { stashSelection } from "../library/stash_store.js";
import { styleClose } from "../shared/ui.js";

export function selectionMenu(tools) {
    const {actions, panel, zenButton} = tools;
    const menu = element("div", {className:"pe-mini"});
    menu.innerHTML = `<select aria-label="Instruction mode"><option>Quick Actions</option><option>User</option></select>
        <select aria-label="Instruction preset"></select>
        <button></button>`;
    const [mode, choice] = menu.querySelectorAll("select");
    const dismiss = menu.querySelector("button");
    const stash = iconButton("archive", "Add to stash", () => moveToStash(tools), {kind:"keep"});
    const launch = iconButton("rocket-launch", "Launch", () => {
        if (!tools.active || tools.active.pending) return;
        zenButton.click();
        tools.zen?.launch(choice.value);
    }, {kind:"write"});
    const open = iconButton("flower-lotus", "Open Zen", () => zenButton.click(), {kind:"direct"});
    for (const [control, name] of [[stash, "Stash"], [launch, "Launch"], [open, "Zen"]])
        control.append(element("span", {className:"pe-label", textContent:name}));
    dismiss.before(stash, launch, open);
    styleClose(dismiss, "Close selection menu");
    dismiss.onclick = tools.close;
    panel.prepend(menu);
    mode.value = readRewrite("miniMode") || "Quick Actions";
    mode.onchange = () => {
        saveRewrite("miniMode", mode.value);
        listChoices();
    };
    choice.onchange = () => saveRewrite("mini." + mode.value, choice.value);

    // List the built-in actions or the saved presets, and pick the one used last.
    function listChoices() {
        const items = mode.value === "User" ? tools.saved.list().map(p => new Option(p.name, "saved:" + p.name)) :
            actions.map(b => new Option(b.textContent, b.textContent));
        choice.replaceChildren(...items);
        if (!items.length) choice.add(new Option("Save a preset in Zen", ""));
        const previous = readRewrite("mini." + mode.value);
        if (items.some(item => item.value === previous)) choice.value = previous;
        launch.disabled = !items.length;
    }
    return {menu, stash, listChoices};
}

function moveToStash(tools) {
    const {active, status} = tools;
    if (!active || active.pending) return;
    const {field, preview, original} = active;
    if (field.value !== original || field.disabled || field.readOnly) return;
    const start = field.selectionStart, end = field.selectionEnd;
    if (start === end) return;
    try { stashSelection(original.slice(start, end)); }
    catch (error) { status.textContent = "Could not save to Stash. " + error.message; return; }
    tools.close();
    if (preview) tools.checkpoint();
    field.setRangeText("", start, end, "end");
    field.dispatchEvent(new Event("input", {bubbles:true}));
    field.focus();
}
