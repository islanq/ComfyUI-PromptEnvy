import { button, element, field, setOptions } from "./components.js";
import { downloadJSON } from "./save_notice.js";
import { createModal, loadUIStyles, openModal } from "./ui.js";
import { vocabularyRequest } from "./wording_store.js";

export function preferenceButtons(api, container, option, side, refresh) {
    if (!option.source) return;
    const message = element("small");
    const tools = element("div", {className:"pe-word-actions"});
    for (const [kind, label] of [["prefer", "Prefer"], ["hide", "Hide"]]) {
        if (option.kind === kind) continue;
        tools.append(button(label, async () => {
            for (const child of tools.children) child.disabled = true;
            try {
                await vocabularyRequest(api, "save", [{source:option.source,target:option.target,side,kind}]);
                if (tools.isConnected) refresh();
            } catch (error) {
                message.textContent = error.message;
                for (const child of tools.children) child.disabled = false;
            }
        }, {title:label + " " + option.label + " for " + side + " prompts"}));
    }
    container.append(tools, message);
}

export async function openVocabulary(api, enableDragging, initialSide, changed) {
    await loadUIStyles();
    let rules = [], busy = false, dirty = false;
    const side = field("select", "Vocabulary side");
    setOptions(side, [["Positive", "positive"], ["Negative", "negative"]]);
    side.value = initialSide;
    const source = field("input", "Original phrase", {placeholder:"Original phrase", maxLength:96, required:true});
    const target = field("input", "Alternative phrase", {placeholder:"Alternative phrase", maxLength:96, required:true});
    const kind = field("select", "Preference");
    setOptions(kind, [["Prefer", "prefer"], ["Synonym", "synonym"], ["Hide", "hide"]]);
    const save = element("button", {className:"pe-button-primary", textContent:"Save rule"});
    const form = element("form", {onsubmit:event => {
        event.preventDefault();
        update("save", [{source:source.value,target:target.value,kind:kind.value,side:side.value}]);
    }}, side, source, target, kind, save);
    const status = element("p", {role:"status", textContent:"Loading…"});
    const search = field("input", "Search vocabulary", {type:"search", placeholder:"Search both sides", oninput:filter});
    const list = field("select", "Saved rules", {size:7, onchange:() => {
        const item = rules[list.value];
        remove.disabled = !item || busy;
        if (!item) return;
        side.value = item.side;
        source.value = item.source;
        target.value = item.target;
        kind.value = item.kind;
    }});
    const remove = button("Remove rule", () => update("remove", [rules[list.value]]));
    const upload = button("Import JSON", () => file.click());
    const download = button("Export JSON", () => downloadJSON(rules, "promptenvy-vocabulary.json", 2));
    const file = element("input", {type:"file", accept:".json", hidden:true, onchange:importFile});

    const dialog = createModal("Personal vocabulary", "pe-panel pe-vocab", "Close Personal vocabulary");
    dialog.dataset.layout = "PromptEnvy.pe-vocab.layout.v1";
    dialog.append(
        element("p", {textContent:"Rules suggest a change in one direction only. Saving the same pair updates its preference."}),
        form, status, search, list, element("nav", {}, remove, upload, download, file),
    );
    const close = dialog.querySelector(".pe-button-close");

    function filter() {
        const term = search.value.trim().toLowerCase();
        setOptions(list, rules.map((item, i) => [[item.side, item.kind, item.source + " → " + item.target].join(" · "), i])
            .filter(([label]) => label.toLowerCase().includes(term)));
        list.selectedIndex = -1;
        remove.disabled = true;
        download.disabled = !rules.length;
    }
    async function update(operation, items) {
        if (busy) return;
        busy = save.disabled = upload.disabled = remove.disabled = close.disabled = true;
        try {
            const result = await vocabularyRequest(api, operation, items);
            rules = result.rules;
            dirty ||= !!result.changed;
            filter();
            status.textContent = operation === "import" ?
                `Imported ${result.changed}. Skipped ${items.length-result.changed} existing pairs.` :
                `${rules.length} saved rules. Select a rule to change its preference or remove it.`;
        } catch (error) { status.textContent = error.message; }
        finally {
            busy = save.disabled = upload.disabled = close.disabled = false;
            remove.disabled = list.selectedIndex < 0;
        }
    }
    async function importFile() {
        const input = file.files[0];
        file.value = "";
        if (!input) return;
        try {
            if (input.size > 800000) throw new Error("Choose a vocabulary file under 800 KB.");
            await update("import", JSON.parse(await input.text()));
        } catch (error) { status.textContent = error.message; }
    }
    dialog.oncancel = event => { if (busy) event.preventDefault(); };
    dialog.addEventListener("close", () => { if (dirty) changed(); });
    openModal(dialog, enableDragging);
    update("list");
}
