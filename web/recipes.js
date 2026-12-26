import { downloadFile } from "./save_notice.js";
import {createModal, loadUIStyles} from "./ui.js";
const operations = {
    spacing: ["Normalize spacing"],
    template_spacing: ["Trim and normalize spaces · keep line breaks"],
    dedupe: ["Remove duplicate tags"],
    weights: ["Normalize weights", "Target weight (blank keeps existing values)"],
    clamp: ["Clamp weights", "Minimum", "Maximum"],
    ban: ["Remove tags", "Tags to remove (comma-separated)", "Always keep (comma-separated)"],
    replace: ["Find and replace", "Find", "Replace with"],
    regex: ["Regex replacement", "Pattern", "Replacement"],
    order: ["Order tag groups", "One group per line, comma-separated"],
    underscores: ["Underscores to spaces"],
    comments: ["Remove # comment lines"],
};

function decodeRecipe(raw) {
    const value = JSON.parse(raw);
    for (const side of ["positive", "negative"]) {
        if (!Array.isArray(value?.[side]) || value[side].length > 24 ||
            value[side].some(s => !s || !Object.hasOwn(operations, s.type) ||
                typeof (s.enabled ?? true) !== "boolean" || typeof (s.a ?? "") !== "string" ||
                typeof (s.b ?? "") !== "string")) throw new Error("Invalid recipe steps");
    }
    return {positive: value.positive, negative: value.negative};
}

const storageKey = "PromptEnvy.recipes.v1";

function flattenRecipe(entry) {
    return entry.parts ? entry.parts.flatMap(part => part.enabled === false ? [] : part.steps) : entry.steps;
}

export function recipeEntries(raw, title) {
    const value = JSON.parse(raw);
    if (value.positive && value.negative) {
        const {positive, negative} = decodeRecipe(raw);
        if (JSON.stringify(positive) === JSON.stringify(negative)) return [[title, {steps:positive}]];
        return [[title + " · Positive", {steps:positive}], [title + " · Negative", {steps:negative}]];
    }
    const parts = value.parts ?? [{steps:value.steps}];
    if (!Array.isArray(parts) || parts.length > 24) throw new Error("Invalid bundle");
    for (const part of parts) {
        if (value.parts && (typeof part.name !== "string" || typeof (part.enabled ?? true) !== "boolean"))
            throw new Error("Invalid bundle member");
        decodeRecipe(JSON.stringify({positive:part.steps, negative:[]}));
    }
    if (flattenRecipe(value).length > 24) throw new Error("Maximum 24 active steps per bundle");
    return [[title, value.parts ? {parts} : {steps:value.steps}]];
}

function readRecipes() {
    const result = new Map();
    for (const [name, raw] of JSON.parse(localStorage.getItem(storageKey) || "[]")) {
        for (const [title, entry] of recipeEntries(raw, name)) {
            let label = title;
            while (result.has(label)) label += " copy";
            result.set(label, JSON.stringify(entry));
        }
    }
    return result;
}

export function recipeSelectors(dialog, source, assignments, changed) {
    const basic = [{type:"dedupe"}];
    const plan = source.recipe ? decodeRecipe(source.recipe) : {
        positive: source.cleanup ? basic : [], negative: source.cleanup ? basic : [],
    };
    const enabled = dialog.querySelector('[data-action="cleanup"]');
    function syncCleanup() {
        enabled.parentElement.hidden = !(plan.positive.length || plan.negative.length);
        enabled.checked = source.cleanup;
    }
    enabled.onchange = () => {
        source.recipe = JSON.stringify(plan);
        source.cleanup = enabled.checked;
        changed(null);
    };
    syncCleanup();
    const controls = [];
    const flatten = chain => chain.flatMap(item => item.paused ? [] : item.steps);
    for (const [index, side] of ["positive","negative"].entries()) {
        const header = dialog.querySelectorAll("summary")[index];
        const select = document.createElement("select");
        select.className = "pe-plan";
        select.title = "Add cleanup steps, recipes or bundles to this prompt in execution order.";
        select.setAttribute("aria-label", side + " cleanup");
        select.onclick = event => event.stopPropagation();
        const strip = document.createElement("span");
        strip.className = "pe-chain";
        strip.setAttribute("aria-label", side + " chain order");
        strip.onclick = event => event.stopPropagation();
        header.append(select, strip);
        let chain, dragging;
        const choices = new Map();

        function commit(next) {
            if (select.disabled) return;
            const steps = flatten(next);
            const raw = JSON.stringify({...plan, [side]:steps});
            const allSteps = next.flatMap(item => item.steps);
            if (allSteps.length > 24 || raw.length > 65536) {
                dialog.querySelector('[role="status"]').textContent =
                    "Chain unchanged. Use up to 24 steps per prompt (including paused items) and 64 KiB total.";
                return;
            }
            chain = next;
            plan[side] = steps;
            const hasSteps = !!(plan.positive.length || plan.negative.length);
            source.cleanup = hasSteps && (enabled.parentElement.hidden || enabled.checked);
            source.recipe = hasSteps ? raw : "";
            syncCleanup();
            render();
            changed(side);
        }

        function move(from, to) {
            if (!Number.isInteger(from) || from === to || to < 0 || to >= chain.length) return;
            const next = chain.slice();
            next.splice(to, 0, next.splice(from, 1)[0]);
            commit(next);
        }

        function render() {
            assignments[side] = chain;
            strip.replaceChildren();
            chain.forEach((entry, i) => {
                const chip = document.createElement("span");
                chip.className = "pe-chip";
                chip.draggable = true;
                chip.classList.toggle("pe-paused", !!entry.paused);
                const label = document.createElement("span");
                label.textContent = (i + 1) + " · " + entry.title;
                chip.title = entry.title + " · " + entry.steps.length + " steps";
                chip.append(label);
                function action(symbol, title, handler) {
                    const button = document.createElement("button");
                    button.type = "button";
                    button.textContent = symbol;
                    button.title = title + " " + entry.title;
                    button.setAttribute("aria-label", button.title);
                    button.onclick = event => { event.preventDefault(); handler(); };
                    chip.append(button);
                }
                action(entry.paused ? "▶" : "Ⅱ", entry.paused ? "Resume" : "Pause", () =>
                    commit(chain.map((item, n) => n === i ? {...item, paused:!item.paused} : item)));
                if (i) action("←", "Move earlier", () => move(i, i - 1));
                if (i + 1 < chain.length) action("→", "Move later", () => move(i, i + 1));
                action("×", "Remove", () => commit(chain.filter((_, n) => n !== i)));
                chip.ondragstart = event => { dragging = i; event.dataTransfer.setData("text/plain", entry.title); };
                chip.ondragend = () => { dragging = undefined; };
                chip.ondragover = event => event.preventDefault();
                chip.ondrop = event => {
                    event.preventDefault();
                    move(dragging, i);
                    dragging = undefined;
                };
                strip.append(chip);
            });
        }

        function updateChoices(catalog, rename) {
            choices.clear();
            select.replaceChildren(new Option("+ Add cleanup", ""));
            select.add(new Option("Clear chain", "off"));
            function option(title, id, steps) {
                if (!steps.length) return;
                choices.set(id, {title, steps});
                select.add(new Option(title, id));
            }
            option("Basic cleanup", "basic", basic);
            for (const [name, raw] of catalog) {
                const entry = JSON.parse(raw);
                option((entry.parts ? "Bundle · " : "Recipe · ") + name, "saved:" + name, flattenRecipe(entry));
            }
            if (!chain) {
                const previous = assignments[side];
                const same = steps => JSON.stringify(steps) === JSON.stringify(plan[side]);
                if (Array.isArray(previous) && previous.every(p => p && Array.isArray(p.steps)) && same(flatten(previous))) {
                    chain = previous.slice();
                } else {
                    const match = [choices.get(previous), ...choices.values()].find(item => item && same(item.steps));
                    chain = plan[side].length ? [match || {title:"Workflow steps", steps:plan[side]}] : [];
                }
            }
            if (rename) chain = chain.map(item => item.title === rename.from ? {...item, title:rename.to} : item);
            render();
        }
        select.onchange = () => {
            const id = select.value;
            select.value = "";
            if (id === "off") commit([]);
            else if (choices.has(id)) commit([...chain, choices.get(id)]);
        };
        controls.push(updateChoices);
    }
    function refresh(event) {
        let catalog = new Map();
        try { catalog = readRecipes(); } catch { /* Keep embedded steps available. */ }
        for (const update of controls) update(catalog, event?.detail);
    }
    refresh();
    document.addEventListener("promptenvy-recipes", refresh);
    dialog.addEventListener("close", () => document.removeEventListener("promptenvy-recipes", refresh), {once:true});
}

export async function cleanBeforePreview(api, text, plan, dryRun = false, signal = AbortSignal.timeout(10000)) {
    const response = await api.fetchApi("/promptenvy/pre-preview", {
        method:"POST", headers:{"Content-Type":"application/json"}, signal,
        body:JSON.stringify({positive:text.positive ?? "", negative:text.negative ?? "",
            recipe:JSON.stringify(plan), dryRun}),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || "Could not run pre-preview cleanup.");
    return result;
}

export async function openPrePreviewSettings(api, enableDragging, saved, sample, apply, {negative:showNegative = true, run} = {}) {
    await loadUIStyles();
    if (document.querySelector(".pe-pre-preview[open]")) return;
    const dialog = createModal("Pre-preview cleanup", "pe-pre-preview");
    dialog.insertAdjacentHTML("beforeend", `<p>Clean the template text before wildcard, script and seed resolution. Assign a recipe or bundle to either prompt.</p>
        <label>Positive template <select></select></label>
        <label>Negative template <select></select></label>
        <p role="status"></p>
        <footer>
            <button type="button" data-manage>Manage recipes</button>
            <button type="button" data-run>Run now</button>
            <button class="pe-button-primary" type="button" data-save>Save settings</button>
        </footer>`);
    const sides = ["positive", "negative"];
    const [positive, negative] = dialog.querySelectorAll("select");
    negative.closest("label").hidden = !showNegative;
    const selects = {positive, negative};
    const status = dialog.querySelector("[role=status]");
    const choices = {};
    let draft = {...saved};

    function refresh() {
        const options = [null, {title:"Trim and normalize spaces", steps:[{type:"template_spacing"}]}];
        try {
            for (const [name, raw] of readRecipes()) {
                const entry = JSON.parse(raw);
                const steps = flattenRecipe(entry);
                if (steps.length) options.push({title:(entry.parts ? "Bundle · " : "Recipe · ") + name, steps});
            }
        } catch {
            status.textContent = "Could not read saved recipes. Built-in spacing cleanup is still available.";
        }
        for (const side of sides) {
            choices[side] = options.slice();
            const current = draft[side];
            let selected = current?.steps?.length ? options.findIndex(item =>
                item?.title === current.title && JSON.stringify(item.steps) === JSON.stringify(current.steps)) : 0;
            if (selected < 0) {
                selected = choices[side].length;
                choices[side].push(current);
            }
            selects[side].replaceChildren(...choices[side].map((item, i) =>
                new Option(item ? item.title + (i >= options.length ? " · Workflow copy" : "") : "Off", i)));
            selects[side].value = String(selected);
        }
    }
    for (const side of sides) selects[side].onchange = () => {
        draft[side] = choices[side][selects[side].value];
    };
    dialog.querySelector("[data-manage]").onclick = () =>
        openRecipes(api, enableDragging, sample, false, {prePreview:true});
    const runNow = dialog.querySelector("[data-run]");
    runNow.hidden = !run;
    runNow.onclick = async () => {
        runNow.disabled = true;
        try {
            await run(draft);
            status.textContent = "Cleanup applied.";
        } catch (error) { status.textContent = error.message; }
        finally { runNow.disabled = false; }
    };
    dialog.querySelector("[data-save]").onclick = () => {
        if (apply(draft) === false) {
            status.textContent = "This node is no longer in the workflow.";
            return;
        }
        dialog.close();
    };
    document.addEventListener("promptenvy-recipes", refresh);
    dialog.addEventListener("close", () => {
        document.removeEventListener("promptenvy-recipes", refresh);
        dialog.remove();
    }, {once:true});
    refresh();
    document.body.append(dialog);
    dialog.showModal();
    enableDragging(dialog);
}

export function openRecipes(api, enableDragging, sample, connected = false, {prePreview = false} = {}) {
    const dialog = document.createElement("dialog");
    dialog.className = "pe-recipes";
    dialog.innerHTML = `
    <style>
    dialog.pe-recipes {position:fixed!important;inset:0!important;margin:auto!important;transform:none!important;
        width:min(980px,94vw);height:min(680px,92dvh);max-width:96vw;max-height:96dvh;
        min-width:min(360px,94vw);min-height:min(420px,90dvh);box-sizing:border-box;resize:both;overflow:auto;
        background:var(--comfy-menu-bg,#222);color:var(--input-text,#eee);border:1px solid #8886;
        border-radius:14px;padding:18px;font:14px/1.5 system-ui}
    .pe-recipes[open] {display:flex;flex-direction:column;gap:14px}
    .pe-recipes :is(header,footer,nav,.row) {display:flex;flex-wrap:wrap;gap:7px;align-items:center}
    .pe-recipes header {cursor:grab;touch-action:none;user-select:none}
    .pe-recipes strong {font-size:18px;margin-right:auto}
    .pe-recipes :is(input,button,select,textarea) {border:1px solid #8887;border-radius:6px;
        padding:7px;background:var(--comfy-input-bg,#181818);color:inherit;min-width:0}
    .pe-recipes button {cursor:pointer}
    .pe-recipes button:hover {border-color:#45c78c}
    .pe-recipes button:disabled {opacity:.5}
    .pe-recipes footer select {margin-left:auto}
    .pe-recipes nav button:first-of-type {background:#96e5b9;color:#103c2b}
    .pe-recipes main {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(360px,100%),1fr));gap:14px;
        flex:1;min-height:230px;overflow:auto}
    .pe-recipes section {min-width:0;overflow:auto}
    .pe-recipes article {padding:10px;margin:8px 0;border:1px solid #8885;border-radius:8px}
    .pe-recipes article[draggable] {cursor:grab}
    .pe-recipes article label {margin-right:auto}
    .pe-recipes article :is(textarea,input[type=text]) {width:100%;box-sizing:border-box;margin-top:7px;cursor:text}
    .pe-recipes pre {white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.5 monospace;margin:6px 0}
    .pe-recipes small {opacity:.8}
    </style>
    <header><strong>Recipes &amp; bundles</strong><button>Close</button></header>
    <nav><select aria-label="Saved recipes"></select><input aria-label="Recipe name" placeholder="Recipe name" maxlength="80">
    <button>Save</button><button>Rename</button><button>Duplicate</button><button>Delete</button>
    <button>Import JSON</button><input type="file" accept=".json" hidden><button>Export JSON</button></nav>
    <main><section><b class="mode"></b><div class="row"><select aria-label="Cleanup step"></select>
    <button>Add step</button></div><div class="steps"></div></section>
    <section><b>Dry run</b> · <small>${prePreview ? "Template before resolution and each change" : "Resolved prompt and each change"}</small><div class="trace"></div></section></main>
    <div role="status"></div>
    <footer><button>New recipe</button><button>New bundle</button>
    <small>Chain saved items in each prompt header.</small><select aria-label="Dry run sample"><option value="positive">Test positive</option>
    <option value="negative">Test negative</option></select></footer>`;
    const [close, save, rename, duplicate, remove, upload, download, add, fresh, bundle] = dialog.querySelectorAll("button");
    const [saved, operation, side] = dialog.querySelectorAll("select");
    const [name, file] = dialog.querySelectorAll("input");
    if (connected) dialog.querySelector("small").textContent = "Template sample only · upstream inputs are unavailable until execution";
    const steps = dialog.querySelector(".steps");
    const trace = dialog.querySelector(".trace");
    const status = dialog.querySelector('[role="status"]');

    let catalog = new Map(), draft, timer, version = 0, drag;
    const base = {steps: []};
    try {
        catalog = readRecipes();
    } catch { status.textContent = "Browser storage unavailable. Export JSON to keep your recipe."; }

    function catalogView() {
        saved.replaceChildren(new Option("Load recipe or bundle…", ""));
        for (const [title, raw] of catalog) saved.add(new Option((JSON.parse(raw).parts ? "Bundle · " : "Recipe · ") + title, title));
        saved.value = catalog.has(name.value) ? name.value : "";
        rename.disabled = remove.disabled = !saved.value;
    }
    function persist(detail = null) {
        try {
            localStorage.setItem(storageKey, JSON.stringify([...catalog]));
            document.dispatchEvent(new CustomEvent("promptenvy-recipes", {detail}));
            status.textContent = "Saved in browser storage · PromptEnvy.recipes.v1. Choose it in a prompt header.";
        } catch { status.textContent = "Browser storage unavailable. Export JSON to keep your recipe."; }
        catalogView();
        render();
    }
    function preview() {
        const ticket = ++version;
        clearTimeout(timer);
        const pipeline = flattenRecipe(draft);
        const tooLarge = new Blob([JSON.stringify(draft)]).size > 65536;
        save.disabled = duplicate.disabled = download.disabled = !pipeline.length || pipeline.length > 24 || tooLarge;
        if (tooLarge) {
            trace.textContent = "Recipe exceeds 64 KiB. Remove steps or shorten the rules.";
            return;
        }
        if (pipeline.length > 24) {
            trace.textContent = "Limit exceeded. Use at most 24 enabled recipe steps in total.";
            return;
        }
        trace.textContent = prePreview ? "Cleaning template…" : "Resolving…";
        timer = setTimeout(async () => {
            try {
                const pair = await sample();
                const plan = {positive:[], negative:[], [side.value]:pipeline};
                let result;
                if (prePreview) result = await cleanBeforePreview(api, pair, plan, true);
                else {
                    const response = await api.fetchApi("/promptenvy/resolve", {
                        method:"POST", headers:{"Content-Type":"application/json"},
                        body:JSON.stringify({...pair, cleanup:true, dryRun:true, recipe:JSON.stringify(plan)}),
                    });
                    result = await response.json();
                    if (!response.ok) throw new Error(result.error || "Dry run failed");
                }
                if (ticket !== version) return;
                trace.replaceChildren();
                const values = result.trace[side.value];
                values.forEach((value, i) => {
                    const item = pipeline[i - 1];
                    const title = document.createElement("b");
                    title.textContent = i ? i + ". " + operations[item.type][0] : "Before cleanup";
                    const content = document.createElement("pre");
                    content.textContent = item?.enabled === false ? "Disabled" :
                        value === values[i - 1] ? "Unchanged" : value || "(empty)";
                    const card = document.createElement("article");
                    card.append(title, content);
                    trace.append(card);
                });
                const final = document.createElement("pre");
                final.textContent = "Final · " + (result[side.value] || "(empty)");
                trace.append(final);

            } catch (error) {
                if (ticket === version) trace.textContent = error.message;
            }
        }, 220);
    }
    function render() {
        const items = draft.parts || draft.steps;
        name.placeholder = draft.parts ? "Bundle name" : "Recipe name";
        name.setAttribute("aria-label", name.placeholder);
        dialog.querySelector(".mode").textContent = draft.parts ? "Bundle · runs top to bottom" : "Recipe steps";
        const previous = operation.value;
        operation.replaceChildren();
        if (draft.parts) {
            for (const [title, raw] of catalog) {
                if (!JSON.parse(raw).parts) operation.add(new Option(title, title));
            }
        } else {
            for (const [type, [title]] of Object.entries(operations)) operation.add(new Option(title, type));
        }
        if (Array.from(operation.options).some(o => o.value === previous)) operation.value = previous;
        operation.setAttribute("aria-label", draft.parts ? "Bundle recipe" : "Cleanup step");
        add.textContent = draft.parts ? "Add recipe" : "Add step";
        operation.title = draft.parts ? "Choose a saved recipe" : "Choose a step";
        steps.replaceChildren();
        add.disabled = items.length >= 24 || !operation.length;
        if (!items.length) steps.textContent = draft.parts
            ? (operation.length ? "Add saved recipes in execution order." : "Create and save a recipe first.")
            : "Add steps to build a reusable recipe.";
        function move(from, to) {
            if (!Number.isInteger(from) || from === to) return;
            items.splice(to, 0, items.splice(from, 1)[0]);
            render();
        }
        items.forEach((item, index) => {
            const [title, ...labels] = draft.parts ? [item.name] : operations[item.type];
            const card = document.createElement("article");
            card.draggable = true;
            card.innerHTML = `<div class="row"><label><input type="checkbox"> </label>
                <button title="Move up">↑</button><button title="Move down">↓</button><button>Remove</button></div>`;
            card.querySelector("label").append(title);
            if (draft.parts) {
                const summary = document.createElement("small");
                summary.textContent = item.steps.map(s => operations[s.type][0]).join(" → ");
                card.append(summary);
            }
            const toggle = card.querySelector("input");
            toggle.checked = item.enabled !== false;
            toggle.onchange = () => { item.enabled = toggle.checked; preview(); };
            const [up, down, drop] = card.querySelectorAll("button");
            up.disabled = !index;
            down.disabled = index === items.length - 1;
            up.onclick = () => move(index, index - 1);
            down.onclick = () => move(index, index + 1);
            drop.onclick = () => { items.splice(index, 1); render(); };
            card.ondragstart = event => { drag = index; event.dataTransfer.setData("text/plain", title); };
            card.ondragend = () => { drag = undefined; };
            card.ondragover = event => event.preventDefault();
            card.ondrop = event => { event.preventDefault(); move(drag, index); drag = undefined; };
            const regexHelp = String.raw`Remove line breaks with pattern \r?\n and an empty replacement. To keep a capture group, use pattern (cat)\d+ and replacement \1. This turns cat42 into cat.`;
            if (item.type === "regex") card.title = regexHelp;
            labels.forEach((label, i) => {
                const field = document.createElement(item.type === "order" ? "textarea" : "input");
                if (field.tagName === "INPUT") field.type = "text";
                const key = i ? "b" : "a";
                field.placeholder = label;
                field.setAttribute("aria-label", label);
                if (item.type === "regex") {
                    field.placeholder = i ? "Leave empty to remove line breaks" : String.raw`\r?\n`;
                    field.title = regexHelp;
                }
                field.value = item[key] ?? "";
                field.oninput = () => { item[key] = field.value; preview(); };
                if (item.type === "weights") field.inputMode = "decimal";
                if (item.type === "weights" || item.type === "ban") {
                    const caption = document.createElement("label");
                    caption.style.cssText = "display:block;margin-top:8px;font-size:12px";
                    caption.textContent = label;
                    field.placeholder = item.type === "weights" ? "1.2" : i ? "mist" : "mist, blur";
                    caption.append(field);
                    card.append(caption);
                } else card.append(field);
            });
            steps.append(card);
        });
        preview();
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
            [title, draft] = entries[0];
            name.value = title;
            catalogView();
            render();
        } catch (error) { status.textContent = error.message; }
    }
    side.onchange = preview;
    add.onclick = () => {
        const type = operation.value;
        if (draft.parts) draft.parts.push({name:type, steps:JSON.parse(catalog.get(type)).steps});
        else draft.steps.push(type === "clamp" ? {type,a:"0",b:"2"} : {type});
        render();
    };
    saved.onchange = () => {
        if (saved.value) load(catalog.get(saved.value), saved.value);
        else fresh.onclick();
    };
    rename.onclick = () => {
        const old = saved.value;
        const item = JSON.parse(catalog.get(old));
        const kind = item.parts ? "Bundle" : "Recipe";
        const title = prompt("Rename " + kind.toLowerCase(), old)?.trim();
        if (title == null || title === old) return;
        if (!title || title.length > 80 || catalog.has(title)) {
            status.textContent = "Choose an unused name between 1 and 80 characters.";
            return;
        }
        const updated = new Map();
        for (const [key, raw] of catalog) {
            const entry = JSON.parse(raw);
            if (!item.parts && entry.parts) {
                for (const part of entry.parts) if (part.name === old) part.name = title;
            }
            updated.set(key === old ? title : key, JSON.stringify(entry));
        }
        catalog = updated;
        name.value = title;
        persist({from:kind + " · " + old, to:kind + " · " + title});
    };
    save.onclick = () => {
        const title = name.value.trim();
        if (!title) { status.textContent = "Enter a " + name.placeholder.toLowerCase() + " first."; return; }
        if (catalog.has(title) && !confirm("Replace saved item " + title + "?")) return;
        catalog.set(title, JSON.stringify(draft));
        persist();
    };
    duplicate.onclick = () => { name.value = (name.value.trim() || (draft.parts ? "Bundle" : "Recipe")) + " copy"; save.onclick(); };
    remove.onclick = () => {
        if (saved.value && confirm("Delete saved item " + saved.value + "?")) {
            catalog.delete(saved.value);
            name.value = "";
            persist();
        }
    };
    upload.onclick = () => file.click();
    file.onchange = async () => {
        const source = file.files[0];
        file.value = "";
        if (!source) return;
        if (source.size > 65536) { status.textContent = "Choose a recipe under 64 KiB."; return; }
        load(await source.text(), source.name.replace(/\.json$/i, ""));
    };
    download.onclick = () => {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([JSON.stringify(draft)], {type:"application/json"}));
        link.download = (name.value.trim() || (draft.parts ? "bundle" : "recipe")) + ".json";
        downloadFile(link);
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    };
    close.onclick = () => dialog.close();
    fresh.onclick = () => load(JSON.stringify(base));
    bundle.onclick = () => load('{"parts":[]}');
    dialog.onclose = () => { clearTimeout(timer); version++; dialog.remove(); };
    document.body.append(dialog);
    dialog.showModal();
    enableDragging(dialog);
    catalogView();
    draft = structuredClone(base);
    load(JSON.stringify(base));
}
