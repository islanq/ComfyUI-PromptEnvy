import {createModal, loadUIStyles, showPrompt} from "./ui.js";
import {savedAt} from "./save_notice.js";

const key = "PromptEnvy.Stash";
export const stashConfirmSetting = "PromptEnvy.Stash.ConfirmDelete";

function load() {
    return JSON.parse(localStorage.getItem(key) || "[]");
}

function save(entries, announce = true) {
    localStorage.setItem(key, JSON.stringify(entries));
    if (announce) savedAt("Stash saved in browser local storage · " + key);
}

export function stashSelection(text) {
    save([text, ...load()]);
}

export function attachStash(editor, row, templates, previews, checkpoint, drag, settings) {
    const fields = new Set([...Object.values(templates), ...Object.values(previews)]);
    let target = templates.positive;
    editor.addEventListener("focusin", event => {
        if (fields.has(event.target)) target = event.target;
    });
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Stash";
    button.style.marginInlineStart = "auto";
    // Keep Stash in the seed row even when the seed controls redraw.
    row.style.flex = "1";
    const bar = document.createElement("div");
    bar.style.cssText = "display:flex;align-items:center;gap:8px";
    row.before(bar);
    bar.append(row, button);

    const stylesReady = loadUIStyles();
    button.onclick = async () => {
        await stylesReady;
        if (!editor.open || editor.querySelector(".pe-stash")) return;
        const field = target;
        const position = field.selectionEnd;
        const original = field.value;
        const panel = createModal("Stash", "pe-editor pe-stash");
        panel.insertAdjacentHTML("beforeend", '<p role="status"></p><div data-stash-entries></div>');
        const status = panel.querySelector("p");
        const list = panel.querySelector("[data-stash-entries]");
        panel.addEventListener("close", () => panel.remove(), {once:true});
        editor.append(panel);
        panel.showModal();
        drag(panel);

        function render() {
            let entries;
            try { entries = load(); }
            catch (error) { status.textContent = "Could not read Stash. " + error.message; return; }
            const editable = !field.disabled && !field.readOnly && !field.closest("details")?.hidden;
            status.textContent = !entries.length ? "Select text in a prompt and choose Add to stash."
                : editable ? "Insert into " + field.getAttribute("aria-label") + " at the saved cursor."
                : "Focus an editable prompt before opening Stash to insert text.";
            list.replaceChildren();
            entries.forEach((text, index) => {
                const card = document.createElement("article");
                card.innerHTML = `<textarea aria-label="Stashed text ${index + 1}"></textarea>
                    <nav><button class="pe-button-primary" type="button">Insert at cursor</button><button class="pe-button-danger" type="button">Delete</button></nav>`;
                const input = card.querySelector("textarea");
                const [insert, remove] = card.querySelectorAll("button");
                input.value = text;
                input.onchange = () => {
                    const next = entries.slice();
                    next[index] = input.value;
                    try { save(next, false); entries = next; }
                    catch (error) { status.textContent = "Could not save the edit. " + error.message; }
                };
                insert.disabled = !editable;
                insert.onclick = () => {
                    if (field.value !== original || field.disabled || field.readOnly) {
                        status.textContent = "The target prompt changed. Reopen Stash from the prompt.";
                        return;
                    }
                    if (Object.values(previews).includes(field)) checkpoint();
                    field.setRangeText(input.value, position, position, "end");
                    field.dispatchEvent(new Event("input", {bubbles:true}));
                    panel.close();
                    field.focus();
                };
                remove.onclick = async event => {
                    if (settings.getSettingValue(stashConfirmSetting) !== false &&
                        !await showPrompt({title:"Delete stash entry", message:"Delete this stash entry?",
                            event, action:"Delete", danger:true})) return;
                    if (!panel.open || !remove.isConnected) return;
                    try { save(entries.filter((_, i) => i !== index), false); render(); }
                    catch (error) { status.textContent = "Could not delete the entry. " + error.message; }
                };
                list.append(card);
            });
        }
        render();
    };
}
