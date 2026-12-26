import { button, element, field, setOptions } from "./components.js";
import { dryRunRecipe, flattenRecipe, operations, readRecipes, recipeEntries, recipeLabel, recipeProblem, renameRecipe, storageKey, writeRecipes } from "./recipe_store.js";
import { downloadJSON } from "./save_notice.js";
import { createModal, loadUIStyles, openModal } from "./ui.js";

const storageError = "Browser storage unavailable. Export JSON to keep your recipe.";
const regexHelp = String.raw`Remove line breaks with pattern \r?\n and an empty replacement. To keep a capture group, use pattern (cat)\d+ and replacement \1. This turns cat42 into cat.`;

export async function openRecipes(api, enableDragging, sample, connected = false, {prePreview = false} = {}) {
    await loadUIStyles();
    let catalog = new Map(), draft = {steps:[]}, timer, version = 0, drag;

    const saved = field("select", "Saved recipes", {onchange:() => {
        if (saved.value) load(catalog.get(saved.value), saved.value);
        else create();
    }});
    const name = field("input", "Recipe name", {maxLength:80});
    const save = button("Save", saveDraft);
    const rename = button("Rename", renameSaved);
    const duplicate = button("Duplicate", () => {
        name.value = (name.value.trim() || (draft.parts ? "Bundle" : "Recipe")) + " copy";
        saveDraft();
    });
    const remove = button("Delete", () => {
        if (!saved.value || !confirm("Delete saved item " + saved.value + "?")) return;
        catalog.delete(saved.value);
        name.value = "";
        persist();
    });
    const file = element("input", {type:"file", accept:".json", hidden:true, onchange:importFile});
    const download = button("Export JSON", () =>
        downloadJSON(draft, (name.value.trim() || (draft.parts ? "bundle" : "recipe")) + ".json"));
    const mode = element("b");
    const operation = element("select");
    const add = button("Add step", () => {
        const type = operation.value;
        if (draft.parts) draft.parts.push({name:type, steps:JSON.parse(catalog.get(type)).steps});
        else draft.steps.push(type === "clamp" ? {type,a:"0",b:"2"} : {type});
        render();
    });
    const steps = element("div", {className:"steps"});
    const trace = element("div", {className:"trace"});
    const status = element("div", {role:"status"});
    const side = field("select", "Dry run sample", {onchange:preview});
    setOptions(side, [["Test positive", "positive"], ["Test negative", "negative"]]);

    const dialog = createModal("Recipes & bundles", "pe-panel pe-recipes", "Close Recipes & bundles");
    dialog.dataset.layout = "PromptEnvy.pe-recipes.layout.v1";
    dialog.append(
        element("nav", {}, saved, name, save, rename, duplicate, remove,
            button("Import JSON", () => file.click()), file, download),
        element("main", {},
            element("section", {}, mode, element("div", {className:"row"}, operation, add), steps),
            element("section", {}, element("b", {textContent:"Dry run"}), " · ", element("small", {textContent:
                connected ? "Template sample only · upstream inputs are unavailable until execution" :
                prePreview ? "Template before resolution and each change" : "Resolved prompt and each change"}), trace)),
        status,
        element("footer", {}, button("New recipe", create), button("New bundle", () => load('{"parts":[]}')),
            element("small", {textContent:"Chain saved items in each prompt header."}), side),
    );

    function catalogView() {
        setOptions(saved, [["Load recipe or bundle…", ""],
            ...Array.from(catalog, ([title, raw]) => [recipeLabel(title, JSON.parse(raw)), title])]);
        saved.value = catalog.has(name.value) ? name.value : "";
        rename.disabled = remove.disabled = !saved.value;
    }

    function persist(renamed) {
        try {
            writeRecipes(catalog, renamed);
            status.textContent = "Saved in browser storage · " + storageKey + ". Choose it in a prompt header.";
        } catch { status.textContent = storageError; }
        catalogView();
        render();
    }

    function preview() {
        const ticket = ++version;
        clearTimeout(timer);
        const pipeline = flattenRecipe(draft);
        const problem = recipeProblem(draft);
        save.disabled = duplicate.disabled = download.disabled = !pipeline.length || !!problem;
        trace.textContent = problem || (prePreview ? "Cleaning template…" : "Resolving…");
        if (problem) return;
        timer = setTimeout(async () => {
            try {
                const result = await dryRunRecipe(api, sample, side.value, pipeline, prePreview);
                if (ticket === version) showTrace(pipeline, result);
            } catch (error) {
                if (ticket === version) trace.textContent = error.message;
            }
        }, 220);
    }

    function showTrace(pipeline, result) {
        const values = result.trace[side.value];
        trace.replaceChildren(...values.map((value, i) => {
            const step = pipeline[i - 1];
            return element("article", {},
                element("b", {textContent:i ? i + ". " + operations[step.type][0] : "Before cleanup"}),
                element("pre", {textContent:step?.enabled === false ? "Disabled" :
                    value === values[i - 1] ? "Unchanged" : value || "(empty)"}));
        }), element("pre", {textContent:"Final · " + (result[side.value] || "(empty)")}));
    }

    function render() {
        const items = draft.parts || draft.steps;
        name.placeholder = name.ariaLabel = draft.parts ? "Bundle name" : "Recipe name";
        mode.textContent = draft.parts ? "Bundle · runs top to bottom" : "Recipe steps";
        const previous = operation.value;
        const choices = draft.parts ? [...catalog].filter(([, raw]) => !JSON.parse(raw).parts).map(([title]) => [title, title]) :
            Object.entries(operations).map(([type, [title]]) => [title, type]);
        setOptions(operation, choices);
        if (choices.some(([, value]) => value === previous)) operation.value = previous;
        operation.ariaLabel = draft.parts ? "Bundle recipe" : "Cleanup step";
        operation.title = draft.parts ? "Choose a saved recipe" : "Choose a step";
        add.textContent = draft.parts ? "Add recipe" : "Add step";
        add.disabled = items.length >= 24 || !choices.length;
        steps.replaceChildren(...items.map((item, index) => stepCard(items, item, index)));
        if (!items.length) steps.textContent = !draft.parts ? "Add steps to build a reusable recipe." :
            choices.length ? "Add saved recipes in execution order." : "Create and save a recipe first.";
        preview();
    }

    function stepCard(items, item, index) {
        const [title, ...labels] = draft.parts ? [item.name] : operations[item.type];
        function move(from, to) {
            if (!Number.isInteger(from) || from === to) return;
            items.splice(to, 0, items.splice(from, 1)[0]);
            render();
        }
        const enabled = element("input", {type:"checkbox", checked:item.enabled !== false, onchange:() => {
            item.enabled = enabled.checked;
            preview();
        }});
        return element("article", {
            draggable:true, title:item.type === "regex" ? regexHelp : "",
            ondragstart:event => { drag = index; event.dataTransfer.setData("text/plain", title); },
            ondragend:() => { drag = undefined; },
            ondragover:event => event.preventDefault(),
            ondrop:event => { event.preventDefault(); move(drag, index); drag = undefined; },
        }, element("div", {className:"row"}, element("label", {}, enabled, " " + title),
            button("↑", () => move(index, index - 1), {title:"Move up", ariaLabel:"Move up", disabled:!index}),
            button("↓", () => move(index, index + 1), {title:"Move down", ariaLabel:"Move down", disabled:index === items.length - 1}),
            button("Remove", () => { items.splice(index, 1); render(); })),
        ...draft.parts ? [element("small", {textContent:item.steps.map(step => operations[step.type][0]).join(" → ")})] : [],
        ...labels.map((label, i) => ruleField(item, label, i ? "b" : "a")));
    }

    function ruleField(item, label, key) {
        const input = field(item.type === "order" ? "textarea" : "input", label, {
            placeholder:label, value:item[key] ?? "", oninput:() => { item[key] = input.value; preview(); },
        });
        if (item.type !== "order") input.type = "text";
        if (item.type === "regex") {
            input.placeholder = key === "b" ? "Leave empty to remove line breaks" : String.raw`\r?\n`;
            input.title = regexHelp;
        }
        if (item.type === "weights") input.inputMode = "decimal";
        if (item.type !== "weights" && item.type !== "ban") return input;
        input.placeholder = item.type === "weights" ? "1.2" : key === "b" ? "mist" : "mist, blur";
        return element("label", {className:"caption"}, label, input);
    }

    function load(raw, title = "") {
        try {
            const entries = recipeEntries(raw, title);
            if (entries.length > 1) {
                for (const [label, entry] of entries) {
                    if (!catalog.has(label)) catalog.set(label, JSON.stringify(entry));
                }
                persist();
                status.textContent = "Imported separate positive and negative recipes. Existing names were skipped.";
            }
            [name.value, draft] = entries[0];
            catalogView();
            render();
        } catch (error) { status.textContent = error.message; }
    }

    function create() {
        load('{"steps":[]}');
    }

    function saveDraft() {
        const title = name.value.trim();
        if (!title) { status.textContent = "Enter a " + name.placeholder.toLowerCase() + " first."; return; }
        if (catalog.has(title) && !confirm("Replace saved item " + title + "?")) return;
        catalog.set(title, JSON.stringify(draft));
        persist();
    }

    function renameSaved() {
        const old = saved.value;
        const item = JSON.parse(catalog.get(old));
        const title = prompt("Rename " + (item.parts ? "bundle" : "recipe"), old)?.trim();
        if (title == null || title === old) return;
        if (!title || title.length > 80 || catalog.has(title)) {
            status.textContent = "Choose an unused name between 1 and 80 characters.";
            return;
        }
        catalog = renameRecipe(catalog, old, title);
        name.value = title;
        persist({from:recipeLabel(old, item), to:recipeLabel(title, item)});
    }

    async function importFile() {
        const source = file.files[0];
        file.value = "";
        if (!source) return;
        if (source.size > 65536) { status.textContent = "Choose a recipe under 64 KiB."; return; }
        load(await source.text(), source.name.replace(/\.json$/i, ""));
    }

    dialog.addEventListener("close", () => { clearTimeout(timer); version++; });
    openModal(dialog, enableDragging);
    try { catalog = readRecipes(); }
    catch { status.textContent = storageError; }
    create();
}
