import { button, element, field, setOptions } from "./components.js";
import { matchSnippets, snippets } from "./library_store.js";
import { downloadJSON } from "./save_notice.js";
import { createModal, loadUIStyles, openModal } from "./ui.js";

export async function openLibrary(api, enableDragging, insert, initial = "positive") {
    await loadUIStyles();
    let items = [], current, dirty = false;
    const search = field("input", "Search snippets", {type:"search", placeholder:"Search names, categories or text", oninput:render});
    const only = element("input", {type:"checkbox", onchange:render});
    const list = field("select", "Saved snippets", {size:9, onchange:() =>
        discard() ? edit(items.find(item => item.name === list.value)) : render()});
    const file = element("input", {type:"file", accept:".json,.jsonl,.csv,.txt,.md", hidden:true, onchange:importFile});

    const changed = {oninput:() => { dirty = macro.disabled = true; }};
    const name = field("input", "Snippet name", {placeholder:"Name, e.g. studio_light", maxLength:64, ...changed});
    const category = field("input", "Category", {placeholder:"Category", maxLength:80, ...changed});
    const text = field("textarea", "Snippet text", {
        placeholder:"Prompt text, wildcards or {{@another_snippet}}", maxLength:16384, ...changed,
    });
    const favorite = element("input", {type:"checkbox", ...changed});
    const save = button("Save snippet", () => update({action:"save", update:!!current,
        item:{name:name.value.trim(), category:category.value, text:text.value, favorite:favorite.checked}}), {className:"pe-button-accept"});
    const remove = button("Delete", () => {
        if (confirm("Delete " + current.name + "? Workflows using this macro will need updating."))
            update({action:"delete", name:current.name});
    });

    const status = element("p", {role:"status"});
    const side = field("select", "Prompt side");
    setOptions(side, [["Positive", "positive"], ["Negative", "negative"]]);
    side.value = initial;
    const macro = button("Insert macro", () => use("{{@" + current.name + "}}"));

    const dialog = createModal("PromptEnvy Library · Snippets", "pe-panel pe-library", "Close PromptEnvy Library · Snippets");
    const main = element("main", {},
        element("div", {className:"column"}, search, element("label", {}, only, " Favorites only"), list,
            element("div", {className:"tools"}, button("New", () => { if (discard()) { edit(); name.focus(); } }),
                button("Import file", () => file.click()), button("Export JSON", () => downloadJSON(items, "promptenvy-snippets.json", 2))), file),
        element("div", {className:"column"}, name, category, text,
            element("div", {className:"tools"}, element("label", {}, favorite, " Favorite"), save, remove)));
    dialog.append(element("div", {className:"pe-container"}, main), status, element("footer", {}, side,
        button("Insert text", () => use(text.value)), button("Append text", () => use(text.value, true)), macro));
    const discard = () => !dirty || confirm("Discard unsaved snippet changes?");
    dialog.querySelector(".pe-button-close").onclick = () => { if (discard()) dialog.close(); };
    dialog.oncancel = event => { if (!discard()) event.preventDefault(); };

    function render() {
        setOptions(list, matchSnippets(items, search.value, only.checked).map(item =>
            [(item.favorite ? "★ " : "") + item.name + (item.category ? " · " + item.category : ""), item.name]));
        list.value = current?.name ?? "";
    }
    function edit(item) {
        current = item;
        name.readOnly = !!item;
        name.value = item?.name ?? "";
        text.value = item?.text ?? "";
        category.value = item?.category ?? "";
        favorite.checked = item?.favorite ?? false;
        dirty = false;
        remove.disabled = macro.disabled = !item;
        status.textContent = item ? "Macro: {{@" + item.name + "}}" : "Save a snippet to use it as a macro.";
        render();
    }
    async function update(data) {
        try {
            main.inert = true;
            const result = await snippets(api, data);
            items = result.items;
            if (data.action === "import") {
                render();
                status.textContent = "Imported " + result.changed + " snippets. Existing names were skipped.";
            } else edit(items.find(item => item.name === data.item?.name));
        } catch (error) { status.textContent = error.message; }
        finally { main.inert = false; }
    }
    async function importFile() {
        const source = file.files[0];
        if (!source) return;
        file.value = "";
        try {
            if (source.size > 8388608) throw new Error("Choose a file up to 8 MiB.");
            const content = new TextDecoder("utf-8", {fatal: true}).decode(await source.arrayBuffer());
            await update({action: "import", filename: source.name, content});
        } catch (error) { status.textContent = error.message; }
    }
    function use(value, append = false) {
        if (!text.value.trim() || !discard()) return;
        dialog.close();
        insert(side.value, value, append);
    }
    edit();
    openModal(dialog, enableDragging);
    update({action: "list"});
}

export function insertSnippet(field, value, append) {
    if (append) {
        const separator = !field.value.trim() || /[,\n]\s*$/.test(field.value) ? "" : ", ";
        field.setRangeText(separator + value, field.value.length, field.value.length, "end");
    } else {
        field.setRangeText(value, field.selectionStart, field.selectionEnd, "end");
    }
    field.focus();
    field.dispatchEvent(new Event("input", {bubbles: true}));
}
