import { button, element, field, iconButton, iconSelect, setLabel, setOptions, toolbar } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { dryRunRecipe, flattenRecipe, operations, readRecipes, recipeEntries, recipeLabel, recipeProblem, renameRecipe, storageKey, writeRecipes } from "./recipe_store.js";
import { downloadJSON } from "../shared/save_notice.js";
import { changes, countChanges, credits } from "../shared/text_diff.js";
import { createModal, loadUIStyles, openModal, showPrompt } from "../shared/ui.js";

const storageError = "Browser storage unavailable. Export JSON to keep your recipe.";
const regexHelp = String.raw`Remove line breaks with pattern \r?\n and an empty replacement. To keep a capture group, use pattern (cat)\d+ and replacement \1. This turns cat42 into cat.`;

export async function openRecipes(api, enableDragging, sample, connected = false, {prePreview = false, negative = true} = {}) {
    await loadUIStyles();
    let catalog = new Map(), draft = {steps:[]}, timer, version = 0, drag;
    // view is the step on show, such as "2" or "2.1" inside a bundle. Otherwise "before" or "result".
    let view = "result", values, parts = [];

    const saved = field("select", "Saved recipes", {onchange:() => {
        if (saved.value) load(catalog.get(saved.value), saved.value);
        else create();
    }});
    const name = field("input", "Recipe name", {maxLength:80});
    const save = button("Save", saveDraft, {icon:"floppy-disk", className:"pe-button-accept"});
    const rename = iconButton("pencil-simple", "Rename", renameSaved, {kind:"refine"});
    const duplicate = iconButton("copy", "Duplicate", () => {
        name.value = (name.value.trim() || (draft.parts ? "Bundle" : "Recipe")) + " copy";
        saveDraft();
    }, {kind:"keep"});
    const remove = iconButton("trash", "Delete", async event => {
        if (!saved.value || !await showPrompt({title:"Delete saved item", message:"Delete saved item " + saved.value + "?",
            event, action:"Delete", danger:true})) return;
        catalog.delete(saved.value);
        name.value = "";
        persist();
    }, {kind:"remove"});
    const file = element("input", {type:"file", accept:".json", hidden:true, onchange:importFile});
    const download = iconButton("export", "Export JSON", () =>
        downloadJSON(draft, (name.value.trim() || (draft.parts ? "bundle" : "recipe")) + ".json"), {kind:"direct"});
    const mode = element("b", {className:"pe-panel-title"});
    const operation = element("select");
    const add = button("Add step", () => {
        const type = operation.value;
        if (draft.parts) draft.parts.push({name:type, steps:JSON.parse(catalog.get(type)).steps});
        else draft.steps.push(type === "clamp" ? {type,a:"0",b:"2"} : {type});
        render();
    });
    const steps = element("div", {className:"steps"});
    const views = element("div");
    const caption = element("div", {className:"pe-recipe-caption", ariaLive:"polite"});
    const text = element("pre", {className:"pe-recipe-text"});
    const status = element("div", {role:"status"});
    const side = field("select", "Dry run sample", {onchange:preview});
    setOptions(side, [["Test positive", "positive"], ...negative ? [["Test negative", "negative"]] : []]);

    const dialog = createModal("Recipes & bundles", "pe-panel pe-recipes", "Close Recipes & bundles");
    dialog.dataset.layout = "PromptEnvy.pe-recipes.layout.v1";
    dialog.querySelector("header").prepend(icon("cooking-pot", "refine"));
    dialog.append(
        element("nav", {}, iconSelect("archive", saved), name, save, rename, duplicate, remove,
            iconButton("download-simple", "Import JSON", () => file.click(), {kind:"write"}), file, download),
        element("main", {},
            element("section", {}, mode, element("div", {className:"row"}, operation, add), steps),
            element("section", {}, element("div", {className:"row"}, element("b", {className:"pe-panel-title"}, icon("eye", "keep"), "Preview"),
                iconSelect("text-align-left", side)), views, caption, text,
                element("small", {textContent:"Point at a step to see what it changes. " + (
                    connected ? "Uses your template, because connected inputs are only known when the workflow runs." :
                    prePreview ? "Uses your template before it is resolved." : "Uses your resolved prompt.") + " Your prompt is not edited."}))),
        status,
        element("footer", {}, button("New recipe", create, {icon:"plus-circle", kind:"write"}), button("New bundle", () => load('{"parts":[]}'), {icon:"stack-plus", kind:"direct"}),
            element("small", {textContent:"Chain saved items in each prompt header."})),
    );
    const main = dialog.querySelector("main");
    const viewOf = target => target?.closest?.("[data-view]")?.dataset.view;
    for (const type of ["pointerover", "focusin", "input"]) main.addEventListener(type, event => {
        const next = viewOf(event.target);
        if (next && next !== view) show(next);
    });
    main.addEventListener("pointerleave", () => show(viewOf(main.querySelector(":focus")) ?? "result"));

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
        text.ariaBusy = "true";
        if (problem) return fail(problem);
        timer = setTimeout(async () => {
            try {
                const result = await dryRunRecipe(api, sample, side.value, pipeline, prePreview);
                if (ticket === version) showTrace(result.trace[side.value]);
            } catch (error) {
                // The server counts every step in a bundle. Use the numbers on the cards.
                if (ticket === version) fail(error.message.replace(/^Step (\d+)/, (all, step) =>
                    "Step " + (outline().flatMap(part => part.steps ?? [part]).find(part => part.end === Number(step))?.key ?? step)));
            }
        }, 220);
    }

    function fail(message) {
        values = null;
        text.ariaBusy = "false";
        views.replaceChildren();
        caption.textContent = "";
        text.textContent = message;
    }

    // Each card, and each step inside a bundle, with its first and last text in values.
    function outline() {
        let end = 0;
        const part = (key, title, on, start, card) => ({key, title, on, start, end, card});
        return (draft.parts || draft.steps).map((item, card) => {
            const key = String(card + 1), on = item.enabled !== false, start = end;
            if (!draft.parts) {
                end++;
                return part(key, operations[item.type][0], on, start, card);
            }
            const steps = on ? item.steps.map((step, i) => {
                end++;
                return part(key + "." + (i + 1), operations[step.type][0], step.enabled !== false, end - 1, card);
            }) : [];
            return {...part(key, item.name, on, start, card), steps};
        });
    }

    function showTrace(trace) {
        values = trace;
        parts = outline().flatMap(part => [part, ...part.steps ?? []]);
        for (const part of parts) {
            part.runs = changes(values[part.start], values[part.end]);
            const count = countChanges(part.runs);
            part.note = !part.on ? "Off" : !count ? "No change" : count + (count === 1 ? " change" : " changes");
            const note = steps.querySelector('[data-note="' + part.key + '"]');
            if (note) note.textContent = part.note;
        }
        const cards = parts.filter(part => !part.key.includes("."));
        views.replaceChildren(toolbar("Preview text", {Views:[
            viewButton("before", "Before"),
            ...cards.map(part => colored(viewButton(part.key, part.key, {ariaLabel:"Step " + part.key + ", " + part.title + ", " + part.note}), part.card)),
            viewButton("result", "Result"),
        ]}));
        text.ariaBusy = "false";
        show(view);
    }

    function viewButton(key, label, props) {
        const el = button(label, () => show(key), props);
        el.dataset.view = key;
        return el;
    }

    function colored(el, card) {
        el.style.setProperty("--step", "var(--pe-step-" + (card % 8 + 1) + ")");
        return el;
    }

    function show(next) {
        view = next;
        if (!values) return;
        const part = parts.find(part => part.key === view);
        const shown = part || view === "before" ? view : "result";
        for (const el of main.querySelectorAll("[data-view]")) {
            if (el.type === "button") el.ariaPressed = String(el.dataset.view === shown);
            else el.toggleAttribute("data-current", el.dataset.view === shown.split(".")[0]);
        }
        caption.textContent = part ? "After step " + part.key + " · " + part.title + " · " + part.note :
            shown === "before" ? "Before any steps" : "Result after every step";
        if (part) text.replaceChildren(...part.runs.map(([kind, run]) => kind === "same" ? run :
            colored(element(kind === "cut" ? "del" : "ins", {textContent:kind === "cut" ? run.replace(/\r?\n/g, "↵") : run.replace(/\r?\n/g, "↵\n")}), part.card)));
        else if (shown === "before") text.textContent = values[0];
        else text.replaceChildren(...credits(values).map(([step, run]) => {
            const from = step && parts.find(part => !part.steps && part.end === step);
            return from ? colored(element("ins", {textContent:run, title:"Step " + from.key + " · " + from.title}), from.card) : run;
        }));
        if (!text.textContent) text.textContent = "(empty)";
    }

    function render() {
        const items = draft.parts || draft.steps;
        name.placeholder = name.ariaLabel = draft.parts ? "Bundle name" : "Recipe name";
        mode.replaceChildren(icon("list-checks", "write"), (draft.parts ? "Bundle" : "Recipe steps") + " · runs top to bottom");
        const previous = operation.value;
        const choices = draft.parts ? [...catalog].filter(([, raw]) => !JSON.parse(raw).parts).map(([title]) => [title, title]) :
            Object.entries(operations).map(([type, [title]]) => [title, type]);
        setOptions(operation, choices);
        if (choices.some(([, value]) => value === previous)) operation.value = previous;
        operation.ariaLabel = draft.parts ? "Bundle recipe" : "Cleanup step";
        operation.title = draft.parts ? "Choose a saved recipe" : "Choose a step";
        setLabel(add, "plus-circle", draft.parts ? "Add recipe" : "Add step", "write");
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
            view = String(to + 1);
            render();
        }
        const enabled = element("input", {type:"checkbox", checked:item.enabled !== false, onchange:() => {
            item.enabled = enabled.checked;
            preview();
        }});
        const number = String(index + 1);
        const note = key => {
            const el = element("small");
            el.dataset.note = key;
            return el;
        };
        const card = element("article", {
            draggable:true, title:item.type === "regex" ? regexHelp : "",
            ondragstart:event => { drag = index; event.dataTransfer.setData("text/plain", title); },
            ondragend:() => { drag = undefined; },
            ondragover:event => event.preventDefault(),
            ondrop:event => { event.preventDefault(); move(drag, index); drag = undefined; },
        }, element("div", {className:"row"}, icon("dots-six-vertical"), element("span", {className:"pe-step-number", textContent:number}),
            element("label", {}, enabled, title), note(number),
            iconButton("arrow-fat-up", "Move up", () => move(index, index - 1), {disabled:!index}),
            iconButton("arrow-fat-down", "Move down", () => move(index, index + 1), {disabled:index === items.length - 1}),
            iconButton("trash", "Remove", () => { items.splice(index, 1); view = "result"; render(); }, {kind:"remove"})),
        ...draft.parts ? [element("div", {className:"row"}, ...item.steps.map((step, i) =>
            viewButton(number + "." + (i + 1), number + "." + (i + 1) + " " + operations[step.type][0], {className:"pe-check"})))] : [],
        ...labels.map((label, i) => ruleField(item, label, i ? "b" : "a")));
        card.dataset.view = number;
        return colored(card, index);
    }

    function ruleField(item, label, key) {
        const input = field(item.type === "order" ? "textarea" : "input", label, {
            value:item[key] ?? "", oninput:() => { item[key] = input.value; preview(); },
        });
        if (item.type !== "order") input.type = "text";
        if (item.type === "regex") {
            input.placeholder = key === "b" ? "Leave empty to remove line breaks" : String.raw`\r?\n`;
            input.title = regexHelp;
        }
        if (item.type === "weights") input.inputMode = "decimal";
        if (item.type === "weights") input.placeholder = "1.2";
        if (item.type === "ban") input.placeholder = key === "b" ? "mist" : "mist, blur";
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
