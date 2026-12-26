import { button, element, field } from "./components.js";
import { bundledTags, normalize, personalId, personalWords, saveWords, searchTags, uniqueWords } from "./dictionary.js";
import { savedAt } from "./save_notice.js";
import { createModal, loadUIStyles, openModal } from "./ui.js";

export async function editWords(settings, enableDragging, format) {
    await loadUIStyles();
    let tags;
    const search = field("input", "Search bundled tags", {type:"search", placeholder:"Search bundled tags…", oninput:render});
    const picks = element("div", {className:"pe-picks", textContent:"Loading bundled tags…"});
    const text = element("textarea", {id:"pe-words", spellcheck:false, placeholder:"Add a word or phrase",
        value:personalWords().join("\n"), oninput:render});
    const status = element("p", {role:"status"});
    const save = button("Save dictionary", async () => {
        try {
            await saveWords(settings, uniqueWords(text.value));
            savedAt("Saved in the active ComfyUI profile · comfy.settings.json · " + personalId);
            dialog.close();
        } catch (error) {
            status.textContent = error instanceof RangeError ? error.message :
                "Could not save the dictionary. Your changes are still here.";
        }
    }, {className:"pe-button-primary"});

    const dialog = createModal("Personal dictionary", "pe-panel pe-panel-small pe-dictionary", "Close Personal dictionary");
    dialog.dataset.layout = "PromptEnvy.pe-modal.pe-editor.pe-lists.pe-dictionary.layout.v1";
    dialog.append(search, picks,
        element("label", {htmlFor:text.id, textContent:"Your words · one per line or comma-separated"}),
        text, status, element("footer", {}, save));
    const initial = text.value;
    const discard = () => text.value === initial || confirm("Discard dictionary changes?");
    dialog.querySelector(".pe-button-close").onclick = () => { if (discard()) dialog.close(); };
    dialog.oncancel = event => { if (!discard()) event.preventDefault(); };

    function render() {
        const words = uniqueWords(text.value);
        status.textContent = words.size + " personal terms · Select a bundled tag to add it.";
        if (!tags) return;
        picks.replaceChildren(...Array.from(searchTags(tags, normalize(search.value.trim())), ({key, tag}) =>
            button(format(tag), () => {
                text.value = [text.value.trim(), tag].filter(Boolean).join("\n");
                text.scrollTop = text.scrollHeight;
                render();
            }, {disabled:words.has(key)})));
        if (!picks.childElementCount) picks.textContent = "No matching bundled tags.";
    }

    openModal(dialog, enableDragging);
    render();
    try {
        tags = await bundledTags();
        render();
    } catch {
        picks.textContent = "Bundled tags unavailable. You can still add your own words.";
    }
}
