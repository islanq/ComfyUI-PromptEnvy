import { button, element, field, iconButton, iconSelect, iconToggle, isOn, searchBox, setOptions, setToggle } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { matchSnippets, snippets } from "./library_store.js";
import { downloadJSON, readChosenFile } from "../shared/save_notice.js";
import { confirmClose, createModal, loadUIStyles, openModal, showPrompt } from "../shared/ui.js";

export async function openLibrary(api, enableDragging, insert, initial = "positive") {
    await loadUIStyles();
    let items = [], current, dirty = false;
    const search = field("input", "Search snippets", {type:"search", placeholder:"Search names, categories or text", oninput:render});
    const only = iconToggle("star", "Favorites only", render);
    const list = field("select", "Saved snippets", {size:9, onchange:() =>
        discard() ? edit(items.find(item => item.name === list.value)) : render()});
    const file = element("input", {type:"file", accept:".json,.jsonl,.csv,.txt,.md", hidden:true, onchange:importFile});

    const changed = {oninput:() => { dirty = macro.disabled = true; }};
    const name = field("input", "Snippet name", {placeholder:"Name, e.g. studio_light", maxLength:64, ...changed});
    const category = field("input", "Category", {placeholder:"Category", maxLength:80, ...changed});
    const text = field("textarea", "Snippet text", {
        placeholder:"Prompt text, wildcards or {{@another_snippet}}", maxLength:16384, ...changed,
    });
    const favorite = iconToggle("star", "Favorite", changed.oninput);
    const save = button("Save snippet", () => update({action:"save", update:!!current,
        item:{name:name.value.trim(), category:category.value, text:text.value, favorite:isOn(favorite)}}), {icon:"floppy-disk", className:"pe-button-accept"});
    const remove = button("Delete", async event => {
        if (await showPrompt({title:"Delete snippet", message:"Delete " + current.name + "? Workflows using this macro will need updating.",
            event, action:"Delete", danger:true})) update({action:"delete", name:current.name});
    }, {icon:"trash", kind:"remove"});

    const status = element("p", {role:"status"});
    const side = field("select", "Prompt side");
    setOptions(side, [["Positive", "positive"], ["Negative", "negative"]]);
    side.value = initial;
    const macro = button("Insert macro", () => use("{{@" + current.name + "}}"), {icon:"brackets-curly", kind:"direct", title:"Insert a link that follows later changes to this snippet"});

    const dialog = createModal("Snippets", "pe-panel pe-library", "Close Snippets");
    dialog.querySelector("header").prepend(icon("books", "write"));
    const main = element("main", {},
        element("div", {className:"column"}, element("div", {className:"pe-library-row"}, searchBox(search), only), list,
            element("div", {className:"tools"}, button("New", () => { if (discard()) { edit(); name.focus(); } }, {icon:"plus-circle", kind:"write"}),
                iconButton("download-simple", "Import file", () => file.click()),
                iconButton("export", "Export JSON", () => downloadJSON(items, "promptenvy-snippets.json", 2))), file),
        element("div", {className:"column"}, element("div", {className:"pe-library-row"}, name, favorite), category, text,
            element("div", {className:"tools"}, save, remove)));
    dialog.append(element("div", {className:"pe-container"}, main), status, element("footer", {}, iconSelect("text-align-left", side),
        button("Insert text", () => use(text.value), {icon:"text-t", kind:"write"}),
        button("Append text", () => use(text.value, true), {icon:"text-indent", kind:"write"}), macro));
    const discard = () => !dirty || confirm("Discard unsaved snippet changes?");
    confirmClose(dialog, discard);

    function render() {
        setOptions(list, matchSnippets(items, search.value, isOn(only)).map(item =>
            [(item.favorite ? "★ " : "") + item.name + (item.category ? " · " + item.category : ""), item.name]));
        list.value = current?.name ?? "";
    }
    function edit(item) {
        current = item;
        name.readOnly = !!item;
        name.value = item?.name ?? "";
        text.value = item?.text ?? "";
        category.value = item?.category ?? "";
        setToggle(favorite, item?.favorite);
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
        try {
            const chosen = await readChosenFile(file);
            if (chosen) await update({action: "import", ...chosen});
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
