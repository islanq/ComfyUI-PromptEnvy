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

export function openRecipes(api, enableDragging, current, sample, commit, connected = false) {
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
    <header><strong>Cleanup recipes</strong><button>Close</button></header>
    <nav><select aria-label="Saved recipes"></select><input aria-label="Recipe name" placeholder="Recipe name" maxlength="80">
    <button>Save</button><button>Duplicate</button><button>Delete</button>
    <button>Import JSON</button><input type="file" accept=".json" hidden><button>Export JSON</button></nav>
    <main><section><div class="row"><select aria-label="Prompt side"><option value="positive">Positive</option>
    <option value="negative">Negative</option></select><select aria-label="Cleanup step"></select>
    <button>Add step</button></div><div class="steps"></div></section>
    <section><b>Dry run</b> · <small>Resolved prompt and each change</small><div class="trace"></div></section></main>
    <div role="status"></div>
    <footer><button>Use basic cleanup</button><button>Apply recipe</button></footer>`;
    const [close, save, duplicate, remove, upload, download, add, reset, apply] = dialog.querySelectorAll("button");
    const [saved, side, operation] = dialog.querySelectorAll("select");
    const [name, file] = dialog.querySelectorAll("input");
    if (connected) dialog.querySelector("small").textContent = "Template sample only · upstream inputs are unavailable until execution";
    const steps = dialog.querySelector(".steps");
    const trace = dialog.querySelector(".trace");
    const status = dialog.querySelector('[role="status"]');
    const storageKey = "PromptEnvy.recipes.v1";
    let catalog = new Map(), draft, timer, version = 0, drag;
    const base = {positive: [{type:"dedupe"}], negative: [{type:"dedupe"}]};
    try {
        catalog = new Map(JSON.parse(localStorage.getItem(storageKey) || "[]"));
    } catch { status.textContent = "Browser storage unavailable. Export JSON to keep your recipe."; }
    for (const [type, [title]] of Object.entries(operations)) operation.add(new Option(title, type));
    function catalogView() {
        saved.replaceChildren(new Option("Load saved recipe…", ""));
        for (const title of catalog.keys()) saved.add(new Option(title, title));
        saved.value = catalog.has(name.value) ? name.value : "";
    }
    function persist() {
        try {
            localStorage.setItem(storageKey, JSON.stringify([...catalog]));
            status.textContent = "Saved in this browser.";
        } catch { status.textContent = "Browser storage unavailable. Export JSON to keep your recipe."; }
        catalogView();
    }
    function preview() {
        const ticket = ++version;
        clearTimeout(timer);
        apply.disabled = true;
        trace.textContent = "Resolving…";
        timer = setTimeout(async () => {
            try {
                const pair = await sample();
                const response = await api.fetchApi("/promptenvy/resolve", {
                    method:"POST", headers:{"Content-Type":"application/json"},
                    body:JSON.stringify({...pair, cleanup:true, dryRun:true, recipe:JSON.stringify(draft)}),
                });
                const result = await response.json();
                if (ticket !== version) return;
                if (!response.ok) throw new Error(result.error || "Dry run failed");
                trace.replaceChildren();
                const values = result.trace[side.value];
                values.forEach((value, i) => {
                    const item = draft[side.value][i - 1];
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
                apply.disabled = false;
            } catch (error) {
                if (ticket === version) trace.textContent = error.message;
            }
        }, 220);
    }
    function render() {
        const items = draft[side.value];
        steps.replaceChildren();
        add.disabled = items.length >= 24;
        if (!items.length) steps.textContent = "No steps. This side passes through unchanged.";
        function move(from, to) {
            if (!Number.isInteger(from) || from === to) return;
            items.splice(to, 0, items.splice(from, 1)[0]);
            render();
        }
        items.forEach((item, index) => {
            const [title, ...labels] = operations[item.type];
            const card = document.createElement("article");
            card.draggable = true;
            card.innerHTML = `<div class="row"><label><input type="checkbox"> ${title}</label>
                <button title="Move up">↑</button><button title="Move down">↓</button><button>Remove</button></div>`;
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
            draft = decodeRecipe(raw);
            name.value = title;
            render();
        } catch (error) { status.textContent = error.message; }
    }
    side.onchange = render;
    add.onclick = () => {
        const type = operation.value;
        draft[side.value].push(type === "clamp" ? {type,a:"0",b:"2"} : {type});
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
    reset.onclick = () => { commit(""); dialog.close(); };
    apply.onclick = () => { commit(JSON.stringify(draft)); dialog.close(); };
    dialog.onclose = () => { clearTimeout(timer); version++; dialog.remove(); };
    document.body.append(dialog);
    dialog.showModal();
    enableDragging(dialog);
    catalogView();
    draft = structuredClone(base);
    load(current || JSON.stringify(base));
}
