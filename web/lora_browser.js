import {createModal, loadUIStyles} from "./ui.js";
import { savedAt } from "./save_notice.js";
import { populateCatalog, watchCatalog, editCatalog } from "./lora_cache.js";
const pathKey = name => name.replaceAll("\\", "/");
const stackKey = name => pathKey(name).toLowerCase();
const stackPattern = /<lora(?:-off)?:([^:<>\r\n]+):[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?::[+-]?(?:\d+(?:\.\d*)?|\.\d+))?>/gi;

export function uniqueStackTags(values, existing = []) {
    const used = new Set(existing.map(tag => stackKey(tag[1])));
    return values.filter(value => {
        const match = [...value.matchAll(stackPattern)][0];
        if (!match) return false;
        const key = stackKey(match[1]);
        if (used.has(key)) return false;
        used.add(key);
        return true;
    });
}

function family(base) {
    if (!base) return "Unknown";
    for (const [pattern, label] of [
        [/sdxl|sd.xl|stable.diffusion.xl/i, "SDXL"], [/sd[ _-]?1|stable.diffusion.v1/i, "SD 1.x"],
        [/flux/i, "Flux"], [/pony/i, "Pony"], [/qwen/i, "Qwen"], [/krea[ _-]?2/i, "Krea2"], [/krea/i, "Krea"],
    ]) if (pattern.test(base)) return label;
    return base;
}

export async function browseLoras(field, api, getIndex, enableDragging, {saveStack = false} = {}) {
    await loadUIStyles();
    if (!field.isConnected || document.querySelector("dialog.pe-catalog[open]")) return;
    const dialog = createModal("LoRA browser", "pe-catalog", "Close LoRA browser");
    const done = dialog.querySelector(".pe-button-close");
    const reload = document.createElement("button");
    reload.type = "button";
    reload.textContent = "Refresh";
    done.before(reload);
    dialog.insertAdjacentHTML("beforeend", `
    <nav><input type="search" aria-label="Search LoRA catalog" placeholder="Path, title, author or trigger">
    <select aria-label="Model family"><option value="">All families</option></select>
    <label><input type="checkbox"> Favorites</label></nav>
    <details><summary>Reusable stacks</summary>
      <small>Saved in your ComfyUI user profile.</small>
      <div class="stack"><input type="text" aria-label="Stack name" maxlength="100" placeholder="Name for current template stack">
      <button>Save current stack</button></div>
      <div class="stack"><select aria-label="Saved stacks"></select><button>Append stack</button><button>Delete</button></div>
      <pre></pre>
    </details>
    <div role="status"></div><main></main>
    <footer><button>Previous</button><span></span><button>Next</button></footer>`);
    const [save, append, remove, prev, next] = dialog.querySelectorAll("details button, footer button");
    const [search, only, name] = dialog.querySelectorAll("input");
    const [filter, stacks] = dialog.querySelectorAll("select");
    const stackPanel = dialog.querySelector("details");
    stackPanel.open = saveStack;
    const avoid = document.createElement("input");
    avoid.type = "checkbox";
    avoid.checked = true;
    const avoidLabel = document.createElement("label");
    avoidLabel.append(avoid, "Avoid duplicates when appending");
    stackPanel.append(avoidLabel);
    const loadStack = document.createElement("button");
    loadStack.type = "button";
    loadStack.textContent = "Load stack";
    const rename = document.createElement("button");
    rename.type = "button";
    rename.textContent = "Rename stack";
    append.before(loadStack);
    append.after(rename);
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
        if (data.action === "lora_lookup" || ["save", "rename", "favorite"].includes(data.operation)) savedAt(response);
        return value;
    }
    function showStack() {
        const selected = saved.find(s => s.name === stacks.value);
        append.disabled = remove.disabled = loadStack.disabled = rename.disabled = !selected;
        dialog.querySelector("pre").textContent = selected?.tags.join("\n") || "";
    }
    async function collection(operation, changes = {}) {
        if (busy) return;
        busy = save.disabled = done.disabled = true;
        grid.inert = true;
        try {
            const data = await post({action:"lora_collection", operation, ...changes});
            const selected = ["save", "rename"].includes(operation) ? changes.name : stacks.value;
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
        if (field.disabled || field.readOnly) return;
        if (avoid.checked) values = uniqueStackTags(values, tags());
        if (!values.length) {
            status.textContent = "These LoRAs are already in the template.";
            return;
        }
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
            <input type="url" aria-label="Original URL" placeholder="https://…" maxlength="4096">
            <textarea aria-label="LoRA notes" class="pe-lora-personal-notes" placeholder="My notes"></textarea>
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
        const originalUrl = form.querySelector('[aria-label="Original URL"]');
        const personalNotes = form.querySelector("textarea");
        const gallery = panel.querySelector(".samples");
        let samples = [];
        edit.onclick = () => {
            form.hidden = false;
            alias.value = item.title || "";
            originalUrl.value = item.original_url || "";
            personalNotes.value = item.personal_notes || "";
            alias.select();
        };
        form.onsubmit = event => {
            event.preventDefault();
            run("edit", {alias:alias.value, original_url:originalUrl.value, personal_notes:personalNotes.value});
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
            panel.querySelector("[data-original-url]")?.remove();
            if (item.original_url) {
                const link = document.createElement("a");
                link.dataset.originalUrl = "";
                link.href = item.original_url;
                link.textContent = "Original URL · " + item.original_url;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                notes.before(link);
            }
            notes.textContent = item.notes || (item.provider ? "No notes provided." : "");
            panel.querySelector("[data-personal-notes]")?.remove();
            if (item.personal_notes) {
                const note = document.createElement("pre");
                note.dataset.personalNotes = "";
                note.className = "pe-lora-note-text";
                note.textContent = "My notes\n" + item.personal_notes;
                notes.after(note);
            }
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
            panel.querySelectorAll("button,input,select,textarea").forEach(el => el.disabled = el !== close);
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
            finally { panel.querySelectorAll("button,input,select,textarea").forEach(el => el.disabled = false); }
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
        el.innerHTML = '<figure>No preview</figure><b></b><small></small><small></small><footer><button class="pe-card-icon">★</button><button class="pe-button-primary">Add</button></footer>';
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
        info.className = "pe-card-icon";
        info.textContent = "ⓘ";
        info.title = "Details";
        info.setAttribute("aria-label", "Details for " + (item.title || item.path));
        info.disabled = !item.loaded;
        info.onclick = () => showDetails(item);
        add.before(info);
        const key = stackKey(item.path);
        const favorite = favorites.has(pathKey(item.path));
        star.title = favorite ? "Remove favorite" : "Add favorite";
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
        const used = new Set(tags().map(t => stackKey(t[1])));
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
    loadStack.onclick = () => {
        const selected = saved.find(s => s.name === stacks.value);
        if (!selected || field.disabled || field.readOnly) return;
        const matches = tags();
        if (!matches.length) return insert(selected.tags);
        let text = field.value;
        for (let i = matches.length - 1; i > 0; i--) {
            const match = matches[i];
            const left = text.slice(0, match.index);
            const right = text.slice(match.index + match[0].length);
            text = /^[ \t]*,/.test(right) ? left + right.replace(/^[ \t]*,[ \t]*/, "")
                : left.replace(/,[ \t]*$/, "") + right;
        }
        const first = matches[0];
        field.value = text.slice(0, first.index) + selected.tags.join(", ") + text.slice(first.index + first[0].length);
        field.dispatchEvent(new Event("input", {bubbles:true}));
        heading();
        render();
    };
    rename.onclick = () => {
        const selected = saved.find(s => s.name === stacks.value);
        const title = name.value.trim();
        if (!selected || !title) { status.textContent = "Enter the new stack name."; return; }
        collection("rename", {old_name:selected.name, name:title});
    };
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
        insert(selected.tags);
    };
    remove.onclick = () => {
        if (stacks.value && confirm("Delete stack “" + stacks.value + "”?")) collection("delete", {name:stacks.value});
    };
    reload.onclick = () => load(true);
    dialog.oncancel = event => { if (busy) event.preventDefault(); };
    dialog.onclose = () => { unsubscribe(); abort.abort(); dialog.remove(); };
    document.body.append(dialog);
    dialog.showModal();
    enableDragging(dialog);
    if (saveStack) name.focus();
    heading();
    showStack();
    collection("list");
    filter.disabled = true;
    const unsubscribe = watchCatalog(displayCatalog);
    load();
}
