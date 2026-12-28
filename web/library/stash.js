import { button, element, emptyState, field as labelled, iconButton } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { loadStash, saveStash, stashConfirmSetting } from "./stash_store.js";
import { createModal, loadUIStyles, openModal, showPrompt } from "../shared/ui.js";

export function attachStash(editor, trigger, templates, previews, checkpoint, drag, settings) {
    const fields = new Set([...Object.values(templates), ...Object.values(previews)]);
    let target = templates.positive;
    editor.addEventListener("focusin", event => {
        if (fields.has(event.target)) target = event.target;
    });
    trigger.onclick = open;

    const stylesReady = loadUIStyles();
    async function open() {
        await stylesReady;
        if (!editor.open || editor.querySelector(".pe-stash")) return;
        const field = target;
        const position = field.selectionEnd;
        const original = field.value;
        const status = element("p", {role:"status"});
        const list = element("div", {className:"pe-panel-scroll"});
        const panel = createModal("Stash", "pe-panel pe-stash");
        panel.dataset.layout = "PromptEnvy.pe-modal.pe-editor.pe-stash.layout.v1";
        panel.querySelector("header").prepend(icon("archive", "keep"));
        panel.append(status, list);

        function render() {
            let entries;
            try { entries = loadStash(); }
            catch (error) { status.textContent = "Could not read Stash. " + error.message; return; }
            const editable = !field.disabled && !field.readOnly && !field.closest("details")?.hidden;
            status.textContent = !entries.length ? ""
                : editable ? "Insert into " + field.getAttribute("aria-label") + " at the saved cursor."
                : "Focus an editable prompt before opening Stash to insert text.";
            list.replaceChildren(...entries.length ? entries.map((text, index) => card(text, index)) :
                [emptyState("archive", "keep", "Nothing stashed yet",
                    "Stash holds text you want out of the way but not lost. Select text in a prompt, then choose Add to stash.")]);

            function card(text, index) {
                const input = labelled("textarea", "Stashed text " + (index + 1), {value:text, onchange:() => {
                    const next = entries.slice();
                    next[index] = input.value;
                    try { saveStash(next); entries = next; }
                    catch (error) { status.textContent = "Could not save the edit. " + error.message; }
                }});
                const insert = button("Insert at cursor", () => {
                    if (field.value !== original || field.disabled || field.readOnly) {
                        status.textContent = "The target prompt changed. Reopen Stash from the prompt.";
                        return;
                    }
                    if (Object.values(previews).includes(field)) checkpoint();
                    field.setRangeText(input.value, position, position, "end");
                    field.dispatchEvent(new Event("input", {bubbles:true}));
                    panel.close();
                    field.focus();
                }, {icon:"text-t", kind:"write", disabled:!editable});
                const remove = iconButton("trash", "Delete", async event => {
                    if (settings.getSettingValue(stashConfirmSetting) !== false &&
                        !await showPrompt({title:"Delete stash entry", message:"Delete this stash entry?",
                            event, action:"Delete", danger:true})) return;
                    if (!panel.open || !remove.isConnected) return;
                    try { saveStash(entries.filter((_, i) => i !== index)); render(); }
                    catch (error) { status.textContent = "Could not delete the entry. " + error.message; }
                }, {kind:"remove"});
                return element("article", {}, input, element("nav", {}, insert, remove));
            }
        }
        openModal(panel, drag, editor);
        render();
    }
}
