import {savedAt} from "./save_notice.js";

const key = "PromptEnvy.Stash";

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

export function attachStash(editor, row, templates, previews, checkpoint, drag) {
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

    button.onclick = () => {
        const field = target;
        const position = field.selectionEnd;
        const original = field.value;
        const panel = document.createElement("dialog");
        panel.className = "pe-editor pe-stash";
        panel.setAttribute("aria-label", "Stash");
        panel.innerHTML = `<style>
            .pe-editor.pe-stash {width:min(620px,92vw);height:min(680px,86dvh);resize:both;overflow:auto}
            .pe-stash article {display:grid;gap:6px;margin:8px 0 14px}
            .pe-stash textarea {width:100%;min-height:76px;box-sizing:border-box}
            .pe-stash nav {display:flex;gap:6px}
        </style><header><strong>Stash</strong><button type="button">Close</button></header>
        <p role="status"></p><div data-stash-entries></div>`;
        const status = panel.querySelector("p");
        const list = panel.querySelector("[data-stash-entries]");
        panel.querySelector("header button").onclick = () => panel.close();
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
                    <nav><button type="button">Insert at cursor</button><button type="button">Delete</button></nav>`;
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
                remove.onclick = () => {
                    try { save(entries.filter((_, i) => i !== index), false); render(); }
                    catch (error) { status.textContent = "Could not delete the entry. " + error.message; }
                };
                list.append(card);
            });
        }
        render();
    };
}
