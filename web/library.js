async function snippets(api, data = {action: "list"}) {
    const response = await api.fetchApi("/promptenvy/snippets", {
        method: "POST", signal: AbortSignal.timeout(15000), headers: {"Content-Type": "application/json"}, body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Library unavailable");
    return result;
}

export async function macroData(api, values) {
    const references = text => Array.from(text.matchAll(/\{\{@([\w.-]+)\}\}/g), m => m[1]);
    const pending = [...references(values.positive), ...references(values.negative)];
    if (!pending.length || values.locked) return "{}";
    const {items} = await snippets(api);
    const library = new Map(items.map(item => [item.name, item.text]));
    const selected = new Map();
    while (pending.length) {
        const name = pending.pop();
        if (selected.has(name) || !library.has(name)) continue;
        const body = library.get(name);
        selected.set(name, body);
        pending.push(...references(body));
    }
    return JSON.stringify(Object.fromEntries(selected));
}

export function openLibrary(api, enableDragging, insert, initial = "positive") {
    const dialog = document.createElement("dialog");
    dialog.className = "pe-library";
    dialog.innerHTML = `
    <style>
    dialog.pe-library {position:fixed!important;inset:0!important;margin:auto!important;transform:none!important;
        width:min(790px,94vw);height:min(540px,88dvh);max-width:96vw;max-height:94dvh;
        min-width:min(350px,95vw);min-height:min(360px,85dvh);resize:both!important;translate:none!important;box-sizing:border-box;overflow:auto;
        background:var(--comfy-menu-bg,#222);color:var(--input-text,#eee);
        border:1px solid #8886;border-radius:14px;padding:20px;font:14px system-ui}
    dialog.pe-library[open] {display:flex;flex-direction:column}
    .pe-library .pe-container {flex:1;overflow:auto;min-height:160px}
    .pe-library main {min-height:100%}
    .pe-library header,.pe-library footer,.pe-library .tools {display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .pe-library header {cursor:grab;touch-action:none;user-select:none;margin-bottom:16px}
    .pe-library strong {font-size:18px;margin-right:auto}
    .pe-library main {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr));gap:16px}
    .pe-library .column {display:flex;flex-direction:column;gap:10px;min-width:0}
    .pe-library :is(button,select,input,textarea) {padding:8px;border-radius:6px;
        border:1px solid #8887;background:var(--comfy-input-bg,#161616);color:inherit;min-width:0}
    .pe-library button {cursor:pointer}
    .pe-library button:hover {border-color:#52bc90}
    .pe-library button[data-save] {background:#96e5b9;color:#103c2b}
    .pe-library textarea {resize:vertical;flex:1 0 auto;min-height:140px;font:14px/1.5 monospace}
    .pe-library select[size] {flex:1}
    .pe-library option {padding:6px}
    .pe-library p {overflow-wrap:anywhere}
    .pe-library footer {border-top:1px solid #8885;padding-top:14px}
    </style>
    <header><strong>PromptEnvy Library · Snippets</strong><button>Close</button></header>
    <div class="pe-container"><main>
      <div class="column">
        <input type="search" placeholder="Search names, categories or text" aria-label="Search snippets">
        <label><input type="checkbox"> Favorites only</label>
        <select size="9" aria-label="Saved snippets"></select>
        <div class="tools"><button>New</button><button>Import file</button><button>Export JSON</button></div>
        <input type="file" accept=".json,.jsonl,.csv,.txt,.md" hidden>
      </div>
      <div class="column">
        <input aria-label="Snippet name" placeholder="Name, e.g. studio_light" maxlength="64">
        <input aria-label="Category" placeholder="Category" maxlength="80">
        <textarea aria-label="Snippet text" placeholder="Prompt text, wildcards or {{@another_snippet}}" maxlength="16384"></textarea>
        <div class="tools"><label><input type="checkbox"> Favorite</label><button data-save>Save snippet</button><button>Delete</button></div>
      </div>
    </main></div>
    <p role="status"></p>
    <footer><select aria-label="Prompt side"><option value="positive">Positive</option><option value="negative">Negative</option></select>
        <button>Insert text</button><button>Append text</button><button>Insert macro</button></footer>`;
    const [close, fresh, upload, download, save, remove, copy, append, macro] = dialog.querySelectorAll("button");
    const [search, only, file, name, category, favorite] = dialog.querySelectorAll("input");
    const [list, side] = dialog.querySelectorAll("select");
    const text = dialog.querySelector("textarea");
    const status = dialog.querySelector("p");
    let items = [], current, dirty = false;
    side.value = initial;
    const discard = () => !dirty || confirm("Discard unsaved snippet changes?");
    function render() {
        list.replaceChildren();
        const term = search.value.toLowerCase();
        for (const item of items) {
            if (only.checked && !item.favorite) continue;
            if (![item.name, item.category, item.text].some(s => s.toLowerCase().includes(term))) continue;
            const label = (item.favorite ? "★ " : "") + item.name + (item.category ? " · " + item.category : "");
            list.add(new Option(label, item.name));
        }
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
            dialog.querySelector("main").inert = true;
            const result = await snippets(api, data);
            items = result.items;
            if (data.action === "import") {
                render();
                status.textContent = "Imported " + result.changed + " snippets. Existing names were skipped.";
            } else {
                edit(items.find(item => item.name === data.item?.name));
            }
        } catch (error) { status.textContent = error.message; }
        finally { dialog.querySelector("main").inert = false; }
    }
    search.oninput = only.onchange = render;
    list.onchange = () => discard() ? edit(items.find(i => i.name === list.value)) : render();
    fresh.onclick = () => { if (discard()) { edit(); name.focus(); } };
    for (const field of [name, text, category, favorite]) field.oninput = () => { dirty = macro.disabled = true; };
    save.onclick = () => update({action: "save", update: !!current,
        item: {name: name.value.trim(), category: category.value, text: text.value, favorite: favorite.checked}});
    remove.onclick = () => {
        if (confirm("Delete " + current.name + "? Workflows using this macro will need updating."))
            update({action: "delete", name: current.name});
    };
    upload.onclick = () => file.click();
    file.onchange = async () => {
        const source = file.files[0];
        if (!source) return;
        file.value = "";
        try {
            if (source.size > 8388608) throw new Error("Choose a file up to 8 MiB.");
            const content = new TextDecoder("utf-8", {fatal: true}).decode(await source.arrayBuffer());
            await update({action: "import", filename: source.name, content});
        } catch (error) { status.textContent = error.message; }
    };
    download.onclick = () => {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([JSON.stringify(items, null, 2)], {type: "application/json"}));
        link.download = "promptenvy-snippets.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    };
    for (const button of [copy, append, macro]) button.onclick = () => {
        if (!text.value.trim() || !discard()) return;
        const value = button === macro ? "{{@" + current.name + "}}" : text.value;
        dialog.close();
        insert(side.value, value, button === append);
    };
    close.onclick = () => { if (discard()) dialog.close(); };
    dialog.oncancel = event => { if (!discard()) event.preventDefault(); };
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    edit();
    dialog.showModal();
    enableDragging(dialog);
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
