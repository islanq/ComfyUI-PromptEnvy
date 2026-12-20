import { savedAt } from "./save_notice.js";
import { populateCatalog, watchCatalog, editCatalog } from "./lora_cache.js";
const pathKey = name => name.replaceAll("\\", "/");
const stackPattern = /<lora(?:-off)?:([^:<>\r\n]+):[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?::[+-]?(?:\d+(?:\.\d*)?|\.\d+))?>/gi;

function family(base) {
    if (!base) return "Unknown";
    for (const [pattern, label] of [
        [/sdxl|sd.xl|stable.diffusion.xl/i, "SDXL"], [/sd[ _-]?1|stable.diffusion.v1/i, "SD 1.x"],
        [/flux/i, "Flux"], [/pony/i, "Pony"], [/qwen/i, "Qwen"], [/krea[ _-]?2/i, "Krea2"], [/krea/i, "Krea"],
    ]) if (pattern.test(base)) return label;
    return base;
}

export function browseLoras(field, api, getIndex, enableDragging) {
    const dialog = document.createElement("dialog");
    dialog.className = "pe-catalog";
    dialog.innerHTML = `<style>
    dialog.pe-catalog {position:fixed!important;inset:0!important;margin:auto!important;transform:none!important;
        width:min(1050px,94vw);height:min(780px,92dvh);min-width:min(360px,92vw);min-height:min(430px,90dvh);
        max-width:96vw;max-height:95dvh;resize:both!important;overflow:auto;box-sizing:border-box;
        background:var(--comfy-menu-bg,#222);color:var(--input-text,#eee);border:1px solid #8886;
        padding:16px;border-radius:14px;font:14px/1.45 system-ui}
    .pe-catalog[open] {display:flex;flex-direction:column;gap:10px}
    .pe-catalog :is(header,nav,footer,.stack) {display:flex;align-items:center;gap:7px;flex-wrap:wrap}
    .pe-catalog header {cursor:grab;touch-action:none;user-select:none}
    .pe-catalog strong {font-size:18px;margin-right:auto}
    .pe-catalog :is(button,input,select) {font:inherit;padding:7px;border:1px solid #8886;
        border-radius:7px;background:var(--comfy-input-bg,#161616);color:inherit;min-width:0;max-width:100%}
    .pe-catalog :is(input[type=search],input[type=text],select) {flex:1 1 150px}
    .pe-catalog button {cursor:pointer}
    .pe-catalog button:hover {border-color:#59c598}
    .pe-catalog button:disabled {opacity:.5;cursor:default}
    .pe-catalog button[aria-pressed=true] {color:#f6bd51;border-color:#f6bd51}
    .pe-catalog main {display:grid;flex:1;min-height:180px;grid-template-columns:repeat(auto-fill,minmax(min(185px,100%),1fr));
        grid-auto-rows:max-content;align-content:start;overflow:auto;gap:10px;scrollbar-gutter:stable}
    .pe-catalog article {border:1px solid #8885;border-radius:10px;min-width:0;min-height:max-content;display:flex;flex-direction:column}
    .pe-catalog figure {margin:0;flex:0 0 144px;display:grid;grid-template-columns:minmax(0,1fr);overflow:hidden;border-radius:9px 9px 0 0;place-items:center;background:#8881;color:#999}
    .pe-catalog img {height:144px;width:100%;object-fit:contain;min-width:0}
    .pe-catalog article :is(b,small,footer) {flex:none;margin:5px 9px;overflow-wrap:anywhere;white-space:normal}
    .pe-catalog article small {opacity:.82}
    .pe-catalog article footer {margin-top:auto;padding:6px 0}
    .pe-catalog article footer button:last-child {flex:1;background:#28734f;color:white}
    .pe-catalog details {border-top:1px solid #8886;padding-top:8px}
    .pe-catalog summary {cursor:pointer}
    .pe-catalog .stack {margin-top:8px}
    .pe-catalog pre {font:12px monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:80px;overflow:auto}
    .pe-catalog [role=status] {overflow-wrap:anywhere}
    .pe-catalog dialog.pe-match {position:fixed!important;inset:0!important;margin:auto!important;
        width:min(480px,85vw);max-height:80dvh;overflow:auto;overflow-wrap:anywhere;
        background:var(--comfy-menu-bg,#222);color:inherit;border:1px solid #8886;border-radius:12px;padding:18px}
    .pe-match::backdrop {background:#0008}
    .pe-match .samples button:has(img) {width:31%;padding:3px;margin:1%;vertical-align:middle}
    .pe-match .samples button[aria-pressed=true] {outline:2px solid #59c598}
    .pe-match .samples img {display:block;height:105px}
    .pe-match form {margin:8px 0}
    </style>
    <header><strong>LoRA browser</strong><button>Refresh</button><button>Done</button></header>
    <nav><input type="search" aria-label="Search LoRA catalog" placeholder="Path, title, author or trigger">
    <select aria-label="Model family"><option value="">All families</option></select>
    <label><input type="checkbox"> Favorites</label></nav>
    <details><summary>Reusable stacks</summary>
      <div class="stack"><input type="text" aria-label="Stack name" maxlength="100" placeholder="Name for current template stack">
      <button>Save current stack</button></div>
      <div class="stack"><select aria-label="Saved stacks"></select><button>Append stack</button><button>Delete</button></div>
      <pre></pre>
    </details>
    <div role="status"></div><main></main>
    <footer><button>Previous</button><span></span><button>Next</button></footer>`;
    const [reload, done, save, append, remove, prev, next] = dialog.querySelectorAll("button");
    const [search, only, name] = dialog.querySelectorAll("input");
    const [filter, stacks] = dialog.querySelectorAll("select");
    const status = dialog.querySelector("[role=status]");
    const grid = dialog.querySelector("main");
    const duplicates = document.createElement("button");
    duplicates.textContent = "Find duplicates";
    reload.after(duplicates);
    const scanReport = document.createElement("section");
    scanReport.hidden = true;
    scanReport.style.cssText = "flex:none;padding:8px;border:1px solid #8886;border-radius:7px";
    const scanStatus = document.createElement("div");
    scanStatus.setAttribute("role", "status");
    const duplicateResults = document.createElement("pre");
    duplicateResults.style.maxHeight = "12em";
    scanReport.append(scanStatus, duplicateResults);
    dialog.querySelector("nav").after(scanReport);
    duplicates.onclick = async () => {
        duplicates.disabled = true;
        scanReport.hidden = false;
        duplicateResults.hidden = true;
        const start = Date.now();
        function showProgress() {
            const seconds = Math.floor((Date.now() - start) / 1000);
            duplicates.textContent = "Scanning…";
            scanStatus.textContent = "Scanning LoRA files · " + seconds + "s elapsed";
        }
        showProgress();
        const timer = setInterval(showProgress, 1000);
        try {
            let result = await post({action:"lora_duplicates"});
            while (result.state === "running" && !abort.signal.aborted) {
                await new Promise(resolve => setTimeout(resolve, 1000));
                if (abort.signal.aborted) return;
                result = await post({action:"lora_duplicates_status"});
            }
            if (abort.signal.aborted) return;
            if (result.state !== "complete") throw Error(result.error || "The scan stopped. Try again.");
            const {duplicates: groups, indexed} = result;
            if (!indexed) {
                scanStatus.textContent = "Scan finished. No LoRA files could be indexed.";
            } else if (!groups.length) {
                scanStatus.textContent = "Scan finished. No byte-for-byte duplicates among " + indexed + " indexed LoRAs.";
            } else {
                scanStatus.textContent = "Scan finished. Found " + groups.length + " duplicate groups across " + indexed + " indexed LoRAs.";
                duplicateResults.textContent = groups.map(group => group.join("\n")).join("\n\n");
                duplicateResults.hidden = false;
            }
        } catch (error) {
            if (abort.signal.aborted) return;
            scanStatus.textContent = "Duplicate scan failed. " + (error.message || String(error));
        } finally {
            clearInterval(timer);
            duplicates.textContent = "Find duplicates";
            duplicates.disabled = false;
        }
    };
    const counter = dialog.querySelector("footer span");
    const title = dialog.querySelector("strong");
    const abort = new AbortController();
    let items = [], favorites = new Set(), saved = [], page = 0, indexed = 0, busy = false;
    const size = 24;
    const tags = () => [...field.value.matchAll(stackPattern)];
    function heading() {
        title.textContent = "LoRA browser · " + field.getAttribute("aria-label") + " · " + tags().length + " tags";
    }
    async function post(data) {
        const response = await api.fetchApi("/promptenvy/history", {method:"POST",
            headers:{"Content-Type":"application/json"}, body:JSON.stringify(data), signal:AbortSignal.any([abort.signal, AbortSignal.timeout(data.action === "lora_lookup" ? 90000 : 30000)])});
        const value = await response.json();
        if (!response.ok) throw new Error(value.error || "Could not load LoRA data");
        if (data.action === "lora_lookup" || ["save", "favorite"].includes(data.operation)) savedAt(response);
        return value;
    }
    function showStack() {
        const selected = saved.find(s => s.name === stacks.value);
        append.disabled = remove.disabled = !selected;
        dialog.querySelector("pre").textContent = selected?.tags.join("\n") || "";
    }
    async function collection(operation, changes = {}) {
        if (busy) return;
        busy = save.disabled = done.disabled = true;
        grid.inert = true;
        try {
            const data = await post({action:"lora_collection", operation, ...changes});
            const selected = operation === "save" ? changes.name : stacks.value;
            saved = data.stacks;
            favorites = new Set(data.favorites);
            stacks.replaceChildren(new Option("Choose a stack", ""), ...saved.map(s => new Option(s.name, s.name)));
            stacks.value = selected || "";
            showStack();
            status.textContent = operation === "save" ? "Stack saved." : "";
            render();
        } catch (error) { status.textContent = error.message; }
        finally { busy = save.disabled = done.disabled = false; grid.inert = false; }
    }
    function insert(values) {
        if (field.disabled) return;
        const prefix = field.value.trim() ? (/,[ \t]*$/.test(field.value) ? " " : ", ") : "";
        field.setRangeText(prefix + values.join(", "), field.value.length, field.value.length, "end");
        field.dispatchEvent(new Event("input", {bubbles:true}));
        heading();
        status.textContent = "Added to the template. Save templates or resolve when ready.";
        render();
    }
    function updateItem(item, meta) {
        const words = [...(meta.words || []), ...(meta.triggers || [])];
        item.pathKey ??= item.key;
        Object.assign(item, {original:"", selected:-1, sampleCount:0, sampleStatus:"", cover:"", notes:"", provider:"", digest:""}, meta,
            {loaded:true, words, family:family(meta.base)});
        item.key = item.pathKey + " " + [item.family, meta.base, meta.title, meta.embedded, meta.original,
            meta.notes, meta.author, ...words].join(" ").toLowerCase();
    }
    function showDetails(item) {
        const panel = document.createElement("dialog");
        panel.className = "pe-match";
        panel.innerHTML = `<nav><strong></strong><button class="edit">Edit</button><button>Done</button></nav>
            <form hidden><input aria-label="Display name" maxlength="180" placeholder="Automatic name">
            <button>Save</button> <button type="button">Cancel</button>
            <div>Leave blank to restore the automatic name.</div></form>
            <small></small><section class="samples"></section><p style="white-space:pre-wrap"></p>
            <nav><select aria-label="Lookup provider"><option>civitai.com</option>
            <option>civitai.red</option><option>huggingface.co</option></select>
            <input type="text" aria-label="Hugging Face repository" placeholder="owner/repository" hidden></nav>
            <p></p><nav><button>Look up</button><button>Clear match</button></nav>
            <div role="status"></div>`;
        const [, close, lookup, clear] = panel.querySelectorAll("nav button");
        const source = panel.querySelector("select"), repo = panel.querySelector("nav input");
        const [notes, privacy] = panel.querySelectorAll("p");
        const message = panel.querySelector("[role=status]");
        const edit = panel.querySelector(".edit");
        const form = panel.querySelector("form");
        const alias = form.querySelector("input");
        const gallery = panel.querySelector(".samples");
        let samples = [];
        edit.onclick = () => {
            form.hidden = false;
            alias.value = item.title || "";
            alias.select();
        };
        form.onsubmit = event => {
            event.preventDefault();
            run("edit", {alias:alias.value});
        };
        form.querySelector("button[type=button]").onclick = () => { form.hidden = true; };
        function showSamples() {
            gallery.replaceChildren();
            if (!samples.length) return;
            const label = document.createElement("div");
            label.textContent = "Choose a card thumbnail";
            gallery.append(label);
            samples.forEach((src, index) => {
                const button = document.createElement("button");
                const img = new Image();
                img.src = src;
                img.alt = "Sample " + (index + 1);
                button.append(img);
                button.setAttribute("aria-pressed", String(index === item.selected));
                button.onclick = () => run("select", {index});
                gallery.append(button);
            });
            if (item.selected >= 0) {
                const reset = document.createElement("button");
                reset.textContent = "Use default thumbnail";
                reset.onclick = () => run("select", {index:-1});
                gallery.append(reset);
            }
        }
        function display() {
            panel.querySelector("strong").textContent = item.title || item.path;
            panel.querySelector("small").textContent = [item.path, item.original, item.embedded, item.provider,
                item.digest].filter(Boolean).join(" · ");
            notes.textContent = item.notes || (item.provider ? "No notes provided." : "");
            showSamples();
            clear.hidden = !item.provider;
        }
        source.value = item.provider || "civitai.com";
        source.onchange = () => {
            repo.hidden = source.value !== "huggingface.co";
            privacy.textContent = (repo.hidden ? "Sends this file’s SHA-256 to " + source.value + "." :
                "Checks the SHA-256 locally against the public repository’s file list.") +
                " Saves the matched name, notes and up to six sample thumbnails. No model or prompt is uploaded.";
        };
        source.onchange();
        async function run(provider, extra = {}) {
            const messages = {clear:"Match cleared.", edit:"Name saved.", select:"Thumbnail updated.", samples:item.sampleStatus};
            message.textContent = provider in messages ? "Loading…" : "Checking file and fetching samples…";
            panel.querySelectorAll("button,input,select").forEach(el => el.disabled = el !== close);
            try {
                const data = await post({action:"lora_lookup", name:item.path, provider, repo:repo.value.trim(), ...extra});
                samples = data.samples ?? (provider === "clear" ? [] : samples);
                if (provider !== "samples") {
                    if (!data.items?.length) throw new Error("Model unavailable. Refresh the browser.");
                    updateItem(item, data.items[0]);
                    editCatalog(api, item.path, data.items[0]);
                    form.hidden = true;
                    render();
                }
                display();
                message.textContent = messages[provider] ?? ("Exact match saved. " + (item.sampleStatus || ""));
            } catch (err) { message.textContent = err.message; }
            finally { panel.querySelectorAll("button,input,select").forEach(el => el.disabled = false); }
        }
        lookup.onclick = () => run(source.value);
        clear.onclick = () => run("clear");
        close.onclick = () => panel.close();
        panel.onclose = () => panel.remove();
        display();
        dialog.append(panel);
        panel.showModal();
        if (item.sampleCount) run("samples");
        else if (item.provider) message.textContent = item.sampleStatus || "Look up again to fetch samples.";
    }
    function card(item, used) {
        const el = document.createElement("article");
        el.innerHTML = '<figure>No preview</figure><b></b><small></small><small></small><footer><button>★</button><button>Add</button></footer>';
        const frame = el.querySelector("figure");
        if (item.preview || item.cover) {
            const img = new Image();
            img.loading = "lazy";
            img.alt = item.title || item.path;
            img.onerror = () => frame.textContent = "Preview unavailable";
            img.src = !item.preview || item.selected >= 0 ? item.cover : api.apiURL("/promptenvy/lora-thumbnail?" + new URLSearchParams({name:item.path}));
            frame.replaceChildren(img);
        }
        const [details, path] = el.querySelectorAll("small");
        el.querySelector("b").textContent = item.title || item.path.split(/[\\/]/).pop();
        details.textContent = item.loaded ? [item.base || "Unknown family",item.author].filter(Boolean).join(" · ") : "Reading metadata…";
        path.textContent = item.path;
        el.title = item.words?.join(", ") || item.path;
        const [star, add] = el.querySelectorAll("button");
        const info = document.createElement("button");
        info.textContent = "Details";
        info.disabled = !item.loaded;
        info.onclick = () => showDetails(item);
        add.before(info);
        const key = pathKey(item.path);
        const favorite = favorites.has(key);
        star.setAttribute("aria-pressed", String(favorite));
        star.setAttribute("aria-label", "Favorite " + item.path);
        star.onclick = () => collection("favorite", {name:item.path, enabled:!favorite});
        if (used.has(key)) { add.disabled = true; add.textContent = "In template"; }
        add.onclick = () => insert(["<lora:" + item.path + ":1.0>"]);
        return el;
    }
    function render(reset = false) {
        if (reset) page = 0;
        const terms = search.value.toLowerCase().split(/[\s\\/]+/).filter(Boolean);
        const hits = items.filter(item => (!only.checked || favorites.has(pathKey(item.path))) &&
            (!filter.value || item.family === filter.value) && terms.every(t => item.key.includes(t)));
        const pages = Math.max(1, Math.ceil(hits.length / size));
        page = Math.min(page, pages - 1);
        const used = new Set(tags().map(t => pathKey(t[1])));
        const scroll = grid.scrollTop;
        grid.replaceChildren(...hits.slice(page*size, (page+1)*size).map(item => card(item, used)));
        if (!hits.length) grid.textContent = indexed < items.length ? "Searching metadata…" : "No matching LoRAs";
        grid.scrollTop = reset ? 0 : scroll;
        counter.textContent = hits.length + " results · " + (page+1) + " / " + pages +
            (indexed < items.length ? " · Indexed " + indexed + "/" + items.length : "");
        prev.disabled = !page;
        next.disabled = page+1 >= pages;
    }
    function displayCatalog({paths, metadata, pending}) {
        items = paths.map(path => {
            const item = {...path};
            const meta = metadata.get(path.path);
            if (meta || !pending) updateItem(item, meta || {});
            return item;
        });
        indexed = pending ? metadata.size : items.length;
        filter.disabled = !!pending;
        if (!pending) {
            const selected = filter.value;
            const families = [...new Set(items.map(item => item.family))].sort();
            filter.replaceChildren(new Option("All families", ""), ...families.map(f => new Option(f, f)));
            filter.value = families.includes(selected) ? selected : "";
        }
        render();
    }
    async function load(force = false) {
        reload.disabled = true;
        try { await populateCatalog(api, getIndex, force); }
        catch (error) { status.textContent = error.message; }
        finally { reload.disabled = false; }
    }
    search.oninput = filter.onchange = only.onchange = () => render(true);
    prev.onclick = () => { page--; grid.scrollTop = 0; render(); };
    next.onclick = () => { page++; grid.scrollTop = 0; render(); };
    stacks.onchange = showStack;
    save.onclick = () => {
        const title = name.value.trim();
        const values = tags().map(t => t[0]);
        if (!title || !values.length) { status.textContent = "Enter a name and add at least one LoRA."; return; }
        const overwrite = saved.some(s => s.name === title);
        if (!overwrite || confirm("Replace stack “" + title + "”?"))
            collection("save", {name:title, tags:values, overwrite});
    };
    append.onclick = () => {
        const selected = saved.find(s => s.name === stacks.value);
        if (!selected) return;
        const used = new Set(tags().map(t => pathKey(t[1])));
        if (selected.tags.some(t => used.has(pathKey([...t.matchAll(stackPattern)][0][1]))) &&
            !confirm("Some LoRAs are already in this template. Append duplicate tags?")) return;
        insert(selected.tags);
    };
    remove.onclick = () => {
        if (stacks.value && confirm("Delete stack “" + stacks.value + "”?")) collection("delete", {name:stacks.value});
    };
    reload.onclick = () => load(true);
    done.onclick = () => dialog.close();
    dialog.oncancel = event => { if (busy) event.preventDefault(); };
    dialog.onclose = () => { unsubscribe(); abort.abort(); dialog.remove(); };
    document.body.append(dialog);
    dialog.showModal();
    enableDragging(dialog);
    heading();
    showStack();
    collection("list");
    filter.disabled = true;
    const unsubscribe = watchCatalog(displayCatalog);
    load();
}
