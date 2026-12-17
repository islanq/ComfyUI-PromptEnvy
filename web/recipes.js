const operations = {
    spacing: ["Normalize spacing"],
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

function recipeEntries(raw, title) {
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
    const plan = source.cleanup && source.recipe ? decodeRecipe(source.recipe) : {
        positive: source.cleanup ? basic : [], negative: source.cleanup ? basic : [],
    };
    const selectors = {};
    for (const [index, side] of ["positive","negative"].entries()) {
        const select = document.createElement("select");
        select.className = "pe-plan";
        select.setAttribute("aria-label", side + " cleanup");
        select.onclick = event => event.stopPropagation();
        dialog.querySelectorAll("summary")[index].append(select);
        selectors[side] = select;
    }
    function refresh() {
        let catalog = new Map();
        try { catalog = readRecipes(); } catch { /* Keep embedded steps available. */ }
        for (const [side, select] of Object.entries(selectors)) {
            const current = JSON.stringify(plan[side]);
            const previous = select.value || assignments[side];
            select.replaceChildren();
            const choices = new Map();
            function option(label, id, steps) {
                choices.set(id, steps);
                select.add(new Option(label, id));
            }
            option("No cleanup", "off", []);
            option("Basic cleanup", "basic", basic);
            for (const [name, raw] of catalog) {
                const entry = JSON.parse(raw);
                option((entry.parts ? "Bundle · " : "Recipe · ") + name, "saved:" + name, flattenRecipe(entry));
            }
            let selected = [...choices.keys()].find(id => JSON.stringify(choices.get(id)) === current);
            if (JSON.stringify(choices.get(previous)) === current) selected = previous;
            if (!selected) option("Workflow steps", "embedded", plan[side]);
            select.value = selected || "embedded";
            select.onchange = () => {
                assignments[side] = select.value;
                plan[side] = choices.get(select.value);
                source.cleanup = !!(plan.positive.length || plan.negative.length);
                source.recipe = source.cleanup ? JSON.stringify(plan) : "";
                changed(side);
            };
        }
    }
    refresh();
    document.addEventListener("promptenvy-recipes", refresh);
    dialog.addEventListener("close", () => document.removeEventListener("promptenvy-recipes", refresh), {once:true});
}

export function openRecipes(api, enableDragging, sample, connected = false) {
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
    .pe-recipes footer button:last-child {margin-left:auto;background:#96e5b9;color:#103c2b}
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
    <button>Save</button><button>Duplicate</button><button>Delete</button>
    <button>Import JSON</button><input type="file" accept=".json" hidden><button>Export JSON</button></nav>
    <main><section><b class="mode"></b><div class="row"><select aria-label="Dry run sample"><option value="positive">Test positive</option>
    <option value="negative">Test negative</option></select><select aria-label="Cleanup step"></select>
    <button>Add step</button></div><div class="steps"></div></section>
    <section><b>Dry run</b> · <small>Resolved prompt and each change</small><div class="trace"></div></section></main>
    <div role="status"></div>
    <footer><button>New recipe</button><button>New bundle</button>
    <small>Assign saved items in the positive or negative prompt header.</small></footer>`;
    const [close, save, duplicate, remove, upload, download, add, fresh, bundle] = dialog.querySelectorAll("button");
    const [saved, side, operation] = dialog.querySelectorAll("select");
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
        saved.replaceChildren(new Option("Load saved recipe…", ""));
        for (const [title, raw] of catalog) saved.add(new Option((JSON.parse(raw).parts ? "Bundle · " : "Recipe · ") + title, title));
        saved.value = catalog.has(name.value) ? name.value : "";
    }
    function persist() {
        try {
            localStorage.setItem(storageKey, JSON.stringify([...catalog]));
            document.dispatchEvent(new Event("promptenvy-recipes"));
            status.textContent = "Saved. Choose it in a prompt header.";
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
        trace.textContent = "Resolving…";
        timer = setTimeout(async () => {
            try {
                const pair = await sample();
                const response = await api.fetchApi("/promptenvy/resolve", {
                    method:"POST", headers:{"Content-Type":"application/json"},
                    body:JSON.stringify({...pair, cleanup:true, dryRun:true, recipe:JSON.stringify({positive:[], negative:[], [side.value]: pipeline})}),
                });
                const result = await response.json();
                if (ticket !== version) return;
                if (!response.ok) throw new Error(result.error || "Dry run failed");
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
            labels.forEach((label, i) => {
                const field = document.createElement(item.type === "order" ? "textarea" : "input");
                if (field.tagName === "INPUT") field.type = "text";
                const key = i ? "b" : "a";
                field.placeholder = label;
                field.setAttribute("aria-label", label);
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
    saved.onchange = () => { if (saved.value) load(catalog.get(saved.value), saved.value); };
    save.onclick = () => {
        const title = name.value.trim();
        if (!title) { status.textContent = "Enter a recipe name first."; return; }
        if (catalog.has(title) && !confirm("Replace saved recipe " + title + "?")) return;
        catalog.set(title, JSON.stringify(draft));
        persist();
    };
    duplicate.onclick = () => { name.value = (name.value.trim() || "Recipe") + " copy"; save.onclick(); };
    remove.onclick = () => {
        if (saved.value && confirm("Delete saved recipe " + saved.value + "?")) {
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
        link.download = (name.value.trim() || "recipe") + ".json";
        link.click();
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
