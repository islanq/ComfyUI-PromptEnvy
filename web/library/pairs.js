import { button, element, field, iconButton, setOptions } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { importPairs, parsePairs, readPairs, writePairs } from "./library_store.js";
import { downloadJSON } from "../shared/save_notice.js";
import { createModal, loadUIStyles, openModal, showPrompt } from "../shared/ui.js";

export async function openPairs(enableDragging, templates) {
    await loadUIStyles();
    const current = {positive:templates.positive.value, negative:templates.negative.value};
    let pairs = [];
    const name = field("input", "Pair name", {maxLength:100, placeholder:"Name for current templates"});
    const save = button("Save current templates", () => update(items => {
        const title = name.value.trim();
        if (!title) throw new Error("Enter a pair name.");
        const index = items.findIndex(pair => pair.name === title);
        if (index >= 0 && !confirm("Replace saved pair “" + title + "”?")) return;
        items[index < 0 ? items.length : index] = {name:title, ...current};
        return {selected:title, message:"Saved current templates."};
    }), {icon:"floppy-disk", className:"pe-button-accept"});
    const list = field("select", "Saved pairs", {size:8, onchange:show});
    const remove = button("Delete", async event => {
        if (await showPrompt({title:"Delete pair", message:"Delete pair “" + list.value + "”?", event, action:"Delete", danger:true})) update(items => {
            const index = items.findIndex(pair => pair.name === list.value);
            if (index < 0) return;
            items.splice(index, 1);
            return {message:"Pair deleted."};
        });
    }, {icon:"trash", kind:"remove"});
    const file = element("input", {type:"file", accept:".json", hidden:true, onchange:importFile});
    const download = iconButton("export", "Export JSON", () => {
        try { downloadJSON(readPairs(), "promptenvy-pairs.json"); }
        catch (error) { status.textContent = error.message; }
    });
    const positive = field("textarea", "Pair positive", {readOnly:true});
    const negative = field("textarea", "Pair negative", {readOnly:true});
    const status = element("p", {role:"status"});
    const apply = button("Replace both templates", () => {
        for (const [side, area] of [["positive",positive], ["negative",negative]]) {
            templates[side].value = area.value;
            templates[side].dispatchEvent(new Event("input", {bubbles:true}));
        }
        dialog.close();
    }, {icon:"swap", kind:"write"});

    const dialog = createModal("Prompt pairs", "pe-panel pe-library pe-pairs", "Close Prompt pairs");
    dialog.querySelector("header").prepend(icon("cards", "write"));
    dialog.append(element("div", {className:"pe-container"}, element("main", {},
        element("div", {className:"column"}, name, save, list,
            element("div", {className:"tools"}, remove, iconButton("download-simple", "Import JSON", () => file.click()), download), file),
        element("div", {className:"column"}, element("div", {className:"pe-library-side"}, icon("plus-circle", "write"), "Positive template"), positive,
            element("div", {className:"pe-library-side"}, icon("minus-circle", "remove"), "Negative template"), negative))),
    element("footer", {}, status, apply));

    function show() {
        const pair = pairs.find(item => item.name === list.value) || current;
        positive.value = pair.positive;
        negative.value = pair.negative;
        apply.disabled = remove.disabled = pair === current;
        status.textContent = "Pairs are saved in this browser. Applying changes only the editor draft.";
    }
    function render(items, selected = "") {
        pairs = items;
        setOptions(list, [["Current templates", ""], ...items.map(item => [item.name, item.name])]);
        list.value = selected;
        download.disabled = !items.length;
        show();
    }
    function update(change) {
        try {
            const items = readPairs();
            const result = change(items);
            if (!result) return;
            writePairs(items);
            render(items, result.selected);
            status.textContent = result.message + " Stored in this browser’s local storage · promptenvy.pairs.v1.";
        } catch (error) { status.textContent = error.message; }
    }
    async function importFile() {
        const source = file.files[0];
        if (!source) return;
        file.value = "";
        try {
            if (source.size > 8 * 1024 * 1024) throw new Error("Choose a JSON file up to 8 MiB.");
            const incoming = parsePairs(await source.text());
            update(items => {
                const added = importPairs(items, incoming);
                return {selected:added[0]?.name, message:`Imported ${added.length}. Skipped ${incoming.length - added.length} duplicate names.`};
            });
        } catch (error) { status.textContent = error.message; }
    }
    openModal(dialog, enableDragging);
    try { render(readPairs()); }
    catch (error) { render([]); status.textContent = error.message; }
}
