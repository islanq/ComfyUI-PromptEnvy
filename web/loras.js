import { createModal, loadUIStyles } from "./ui.js";
import { savedAt, downloadFile } from "./save_notice.js";
import { populateCatalog, editCatalog } from "./lora_cache.js";
import { familyCheck } from "./recommendations.js";
import { browseLoras } from "./lora_browser.js";

// ComfyUI returns paths relative to its configured LoRA roots, including extra_model_paths.
let catalog, expires = 0;
export function loraIndex(api) {
    if (!catalog || Date.now() > expires) {
        expires = Date.now() + 60000;
        catalog = api.fetchApi("/models/loras", {cache:"no-store"}).then(async response => {
            if (!response.ok) throw new Error("LoRA index unavailable");
            const paths = await response.json();
            return paths.filter(path => typeof path === "string" && !/[<>:{}|\r\n]/.test(path))
                .map(path => ({path, key:path.replaceAll("\\", "/").toLowerCase()}));
        }).catch(error => { catalog = null; throw error; });
    }
    return catalog;
}

export function populateLoras(api, force = false) {
    return populateCatalog(api, () => {
        if (force) catalog = null;
        return loraIndex(api);
    }, force);
}

function folderPanel(api, refresh) {
    const panel = document.createElement("details");
    panel.style.cssText = "display:block;min-height:0;padding:5px;max-height:35vh;overflow:auto";
    panel.innerHTML = `<summary style="cursor:pointer">LoRA folders</summary>
        <div style="overflow-wrap:anywhere" role="status"></div>
        <button type="button">Refresh folders and search</button>
        <p>First matching relative path wins. To add folders, enter one absolute server path per line.
        Save the file as user/lora_paths.txt inside PromptEnvy and restart ComfyUI.</p>
        <textarea rows="3" aria-label="Additional LoRA folders" placeholder="D:&#92;Models&#92;LoRAs"
            style="background:var(--comfy-input-bg,#161616);color:inherit;width:100%;height:70px;box-sizing:border-box"></textarea>
        <button type="button">Download lora_paths.txt</button><small role="alert"></small>`;
    const status = panel.querySelector("div");
    const [reload, download] = panel.querySelectorAll("button");
    const input = panel.querySelector("textarea");
    const message = panel.querySelector("small");
    let loaded = false;
    async function read() {
        status.textContent = "Checking registered folders…";
        reload.disabled = true;
        try {
            const response = await api.fetchApi("/promptenvy/lora-roots", {cache:"no-store"});
            if (!response.ok) throw new Error();
            const roots = await response.json();
            status.textContent = roots.length ? "" : "No registered LoRA folders.";
            roots.forEach(({path, state}, i) => {
                const line = document.createElement("div");
                line.textContent = (i+1) + ". " + path + " · " + state;
                status.append(line);
            });
            loaded = true;
        } catch { status.textContent = "Could not read LoRA folders. Restart ComfyUI and refresh."; }
        finally { reload.disabled = false; }
    }
    panel.ontoggle = () => { if (panel.open && !loaded) read(); };
    reload.onclick = () => { catalog = null; read(); refresh(); };
    download.onclick = () => {
        const lines = [...new Set(input.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean))];
        if (!lines.length || lines.some(line => !/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(line))) {
            message.textContent = " Enter absolute paths without quotes.";
            return;
        }
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], {type:"text/plain"}));
        link.download = "lora_paths.txt";
        downloadFile(link);
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        message.textContent = " If the file already exists, append the new lines to it.";
    };
    return panel;
}

export function loraSearch(field, api, limit, trigger, enableDragging) {
    const menu = document.createElement("div");
    menu.className = "pe-lora-search";
    menu.popover = "auto";
    menu.style.cssText = "position:fixed;inset:auto;margin:0;box-sizing:border-box;width:min(510px,94vw);" +
        "background:var(--comfy-menu-bg,#222);color:var(--input-text,#eee);border:1px solid #8887;" +
        "padding:8px;border-radius:9px;box-shadow:0 8px 28px #0005;font:13px system-ui";
    menu.innerHTML = '<input type="search" placeholder="Search folders and files · krea sli light" aria-label="Search LoRAs"><div></div>';
    const [search, list] = menu.children;
    list.className = "pe-suggestions";
    const folders = trigger && folderPanel(api, () => { if (session) render(session.query); });
    if (folders) {
        const browse = document.createElement("button");
        browse.textContent = "Browse LoRAs";
        browse.type = "button";
        browse.onclick = () => {
            close();
            browseLoras(field, api, () => { catalog = null; return loraIndex(api); }, enableDragging);
        };
        menu.prepend(browse);
        menu.append(folders);
    }
    menu.style.maxHeight = "80dvh";
    menu.style.overflow = "auto";
    search.style.cssText = "width:100%;background:transparent;color:inherit;padding:8px;box-sizing:border-box;border:1px solid #8886";
    list.style.cssText = "max-height:30vh;overflow:auto";
    let session, selected = 0;
    function close() {
        session = null;
        if (menu.isConnected) {
            menu.hidePopover();
            menu.remove();
        }
    }
    menu.onbeforetoggle = e => {
        if (e.newState === "closed") {
            session = null;
            list.replaceChildren();
        }
    };
    function select(i) {
        const rows = list.children;
        selected = (i + rows.length) % rows.length;
        Array.from(rows).forEach((row, n) => {
            row.style.background = n === selected ? "#28744e" : "transparent";
            row.style.color = n === selected ? "white" : "inherit";
        });
        rows[selected].scrollIntoView({block:"nearest"});
    }
    function insert(path, comma) {
        if (!session || field.disabled || field.value !== session.text) return close();
        const {start, end, text, inline} = session;
        const suffix = text.slice(end);
        const prefix = !inline && start && !/[\s,]$/.test(text.slice(0,start)) ? ", " : "";
        const separator = comma ? suffix.match(/^[ \t]*(?:,[ \t]*)?/)[0] : "";
        const tag = prefix + "<lora:" + path + ":1.0>" + (comma ? ", " : "");
        close();
        field.focus();
        field.setRangeText(tag, start, end + separator.length, "end");
        field.dispatchEvent(new Event("input", {bubbles:true}));
        if (trigger) field.dispatchEvent(new CustomEvent("pe-lora-insert", {detail:path}));
    }
    async function render(query) {
        const current = session;
        list.textContent = "Loading LoRAs…";
        try {
            const items = await loraIndex(api);
            if (!session || session !== current || query !== session.query) return;
            const terms = query.toLowerCase().trim().split(/[\s/\\]+/).filter(Boolean);
            list.replaceChildren();
            const max = limit();
            for (const {key,path} of items) {
                if (!terms.every(term => key.includes(term))) continue;
                const row = document.createElement("button");
                row.type = "button";
                row.textContent = path;
                row.style.cssText = "display:block;width:100%;text-align:left;padding:7px;border:none;white-space:normal;overflow-wrap:anywhere;font:inherit;cursor:pointer";
                row.onpointerdown = e => e.preventDefault();
                row.onclick = () => insert(path, true);
                row.onEnter = () => insert(path, false);
                list.append(row);
                if (list.childElementCount >= max) break;
            }
            if (list.childElementCount) select(0);
            else list.textContent = items.length ? "No matching LoRAs" : "No LoRAs in ComfyUI’s configured folders";
        } catch {
            if (session === current) list.textContent = "Could not read ComfyUI’s LoRA index. Reopen to retry.";
        }
    }
    function open(match) {
        const end = field.selectionEnd;
        const inline = !!match;
        const start = inline ? end - match[0].length : field.selectionStart;
        const query = inline ? match[1] : "";
        session = {text:field.value, start, end, inline, query};
        if (!menu.isConnected) (field.closest("dialog") || document.body).append(menu);
        search.hidden = inline;
        if (folders) {
            menu.firstElementChild.hidden = inline;
            folders.hidden = inline;
            folders.style.display = inline ? "none" : "block";
            folders.open = false;
        }
        menu.scrollTop = 0;
        search.value = "";
        if (!menu.matches(":popover-open")) menu.showPopover();
        const box = field.getBoundingClientRect();
        menu.style.left = Math.max(4, Math.min(box.left, innerWidth - menu.offsetWidth - 6)) + "px";
        menu.style.top = Math.max(4, Math.min(box.top + 36, innerHeight * .58 - 65)) + "px";
        if (!inline) {
            menu.style.top = Math.max(5, Math.min(box.top, innerHeight * .16)) + "px";
            search.focus();
        }
        render(query);
    }
    function keys(event) {
        if (!session || event.isComposing) return;
        const n = list.childElementCount;
        if (event.key === "Escape") { close(); field.focus(); }
        else if (n && event.key === "ArrowDown") select(selected + 1);
        else if (n && event.key === "ArrowUp") select(selected - 1);
        else if (n && event.key === "Enter") list.children[selected].onEnter();
        else if (n && event.key === "Tab" && !event.shiftKey) list.children[selected].click();
        else {
            if (session.inline && ["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) close();
            return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
    }
    search.oninput = () => { if (session) render(session.query = search.value); };
    search.onkeydown = keys;
    if (trigger) trigger.onclick = event => { event.preventDefault(); open(); };
    field.addEventListener("keydown", keys, true);
    field.addEventListener("blur", () => { if (session?.inline) close(); });
    return () => {
        const match = field.value.slice(0, field.selectionEnd).match(/<lora:([^:<>\r\n]*)$/i);
        if (!match || field.value.slice(field.selectionEnd).match(/^[^<>\n]*>/)) {
            close();
            return false;
        }
        open(match);
        return true;
    };
}

async function readLora(api, name, {words, hints, original_url, personal_notes} = {}) {
    const response = await api.fetchApi("/promptenvy/history", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action:"lora_info", name, words, hints, original_url, personal_notes}), signal:AbortSignal.timeout(15000),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "LoRA information unavailable");
    if (words || original_url !== undefined || personal_notes !== undefined) savedAt(response);
    if (words) editCatalog(api, name, {words:result.words ?? words});
    return result;
}

async function loraDetails(api, path, info, insert, update, context, openBrowser) {
    await loadUIStyles();
    const dialog = createModal("LoRA info", "pe-lora-info", "Close LoRA info");
    dialog.insertAdjacentHTML("beforeend", `<style>
    dialog.pe-lora-info {position:fixed!important;inset:0!important;margin:auto!important;transform:none!important;
        width:min(580px,92vw);max-height:86dvh;overflow:auto;box-sizing:border-box;overflow-wrap:anywhere;
        padding:18px;border-radius:14px;border:1px solid #8887;background:var(--comfy-menu-bg,#222);
        color:var(--input-text,#eee);font:14px/1.5 system-ui}
    .pe-lora-info :is(button,input) {background:var(--comfy-input-bg,#151515);border-radius:6px;color:inherit;
        padding:7px;border:1px solid #8886;max-width:100%;box-sizing:border-box}
    .pe-lora-info button {margin:3px;cursor:pointer;white-space:normal;overflow-wrap:anywhere}
    .pe-lora-info button:hover {border-color:#52bc90}
    .pe-lora-info strong {display:block;margin:14px 0 5px}
    .pe-lora-info input {width:100%}
    .pe-lora-info small {display:block;opacity:.8}
    </style><b></b><small></small><div role="status">Reading metadata…</div><main></main>`);
    const browser = document.createElement("button");
    browser.type = "button";
    browser.textContent = "LoRA";
    browser.title = "Open LoRA Browser";
    browser.onclick = () => { dialog.close(); openBrowser(); };
    dialog.querySelector(".pe-button-close").before(browser);
    const main = dialog.querySelector("main");
    const status = dialog.querySelector("[role=status]");
    dialog.querySelector("b").textContent = path;
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();

    function add(tag, text) {
        const el = document.createElement(tag);
        el.textContent = text;
        main.append(el);
        return el;
    }
    function action(label, callback) {
        const button = add("button", label);
        button.onclick = () => {
            if (callback() === false) status.textContent = "Already in this prompt.";
            else dialog.close();
        };
    }
    function render(data) {
        main.replaceChildren();
        dialog.querySelector("small").textContent = [data.title,data.base,data.author].filter(Boolean).join(" · ");
        add("strong", "Original URL");
        const originalLink = add("a", "");
        originalLink.target = "_blank";
        originalLink.rel = "noopener noreferrer";
        originalLink.setAttribute("aria-label", "Open original URL");
        const editUrl = add("button", "Edit URL");
        const url = add("input", "");
        url.type = "url";
        url.setAttribute("aria-label", "Original URL");
        url.placeholder = "https://…";
        url.value = data.original_url || "";
        const saveUrl = add("button", "Save original URL");
        function showUrl() {
            const valid = /^https?:\/\//i.test(data.original_url || "");
            originalLink.hidden = !valid;
            if (valid) originalLink.href = originalLink.textContent = data.original_url;
            else originalLink.removeAttribute("href");
            url.hidden = saveUrl.hidden = valid;
        }
        editUrl.onclick = () => { url.hidden = saveUrl.hidden = false; url.focus(); };
        showUrl();
        saveUrl.onclick = async () => {
            saveUrl.disabled = true;
            try {
                const result = await readLora(api, path, {original_url:url.value});
                data.original_url = result.original_url;
                url.value = result.original_url;
                showUrl();
                editCatalog(api, path, {original_url:result.original_url});
                status.textContent = "Original URL saved.";
            } catch (error) { status.textContent = error.message; }
            finally { saveUrl.disabled = false; }
        };
        const lookupRow = add("div", "");
        lookupRow.className = "pe-original-lookup";
        const provider = document.createElement("select");
        provider.setAttribute("aria-label", "Original URL lookup provider");
        for (const name of ["civitai.com", "civitai.red", "huggingface.co"]) provider.add(new Option(name, name));
        const repo = document.createElement("input");
        repo.setAttribute("aria-label", "Original URL Hugging Face repository");
        repo.placeholder = "owner/repository";
        repo.hidden = true;
        provider.onchange = () => { repo.hidden = provider.value !== "huggingface.co"; };
        const lookup = document.createElement("button");
        lookup.type = "button";
        lookup.textContent = "Lookup URL";
        lookup.title = "Find an exact SHA-256 match and save its original URL and available trigger words";
        lookup.onclick = async () => {
            lookup.disabled = saveUrl.disabled = provider.disabled = repo.disabled = true;
            status.textContent = "Looking up this file's SHA-256…";
            try {
                const response = await api.fetchApi("/promptenvy/history", {
                    method:"POST", headers:{"Content-Type":"application/json"},
                    body:JSON.stringify({action:"lora_lookup", name:path, provider:provider.value, repo:repo.value.trim()}),
                    signal:AbortSignal.timeout(90000),
                });
                const result = await response.json();
                if (!response.ok) throw new Error(result.error || "LoRA lookup failed");
                const item = result.items?.[0];
                if (!item?.original_url) throw new Error("The provider returned no original URL.");
                savedAt(response);
                data.original_url = url.value = item.original_url;
                editCatalog(api, path, item);
                render({...data, triggers:item.triggers || data.triggers});
                status.textContent = "Original URL and available trigger words saved.";
            } catch (error) { status.textContent = error.message; }
            finally { lookup.disabled = saveUrl.disabled = provider.disabled = repo.disabled = false; }
        };
        lookupRow.append(provider, repo, lookup);
        add("strong", "My notes");
        const notes = add("textarea", "");
        notes.className = "pe-lora-personal-notes";
        notes.setAttribute("aria-label", "LoRA notes");
        notes.placeholder = "Usage notes, recommended weights, reminders…";
        notes.value = data.personal_notes || "";
        const saveNotes = add("button", "Save notes");
        saveNotes.onclick = async () => {
            saveNotes.disabled = true;
            try {
                const result = await readLora(api, path, {personal_notes:notes.value});
                data.personal_notes = result.personal_notes;
                editCatalog(api, path, {personal_notes:result.personal_notes});
                status.textContent = "Notes saved.";
            } catch (error) { status.textContent = error.message; }
            finally { saveNotes.disabled = false; }
        };
        add("strong", "Trigger words");
        if (!data.triggers.length) add("small", "No declared trigger words found.");
        for (const word of data.triggers) action(word, () => insert(word));
        add("strong", "My triggers");
        for (const word of data.words) action(word, () => insert(word));
        const input = add("input", "");
        input.setAttribute("aria-label", "Personal triggers");
        input.placeholder = "Comma-separated phrases";
        input.value = data.words.join(", ");
        const save = add("button", "Save triggers");
        save.onclick = async () => {
            save.disabled = true;
            try {
                const words = input.value.split(",").map(s => s.trim()).filter(Boolean);
                const result = await readLora(api, path, {words});
                data.words = result.words;
                render(data);
                status.textContent = "Personal triggers saved.";
            } catch (error) { status.textContent = error.message; }
            finally { save.disabled = false; }
        };
        if (data.training.length) {
            add("strong", "Frequent training tags");
            add("small", "Training counts only. These may not activate the LoRA.");
            for (const [word, count] of data.training) action(word + " · " + count, () => insert(word));
        }
        add("strong", "From your history");
        if (data.current.weight != null)
            action("Use weight " + data.current.weight, () => update(data.current.weight));
        add("small", data.partners.length ? "Recorded together. Family checks use metadata and cannot guarantee compatibility." :
            "No other installed LoRAs found in matching runs.");
        for (const partner of data.partners) {
            const base = data.bases?.[partner.name];
            const check = familyCheck(data.base, base, context.family);
            add("small", [check, data.base || "Unknown", base || "Unknown",
                context.label ? "Director " + context.label : context.family ? "Inferred " + context.family : "Target unknown"].join(" · "));
            if (check === "Potential mismatch") {
                add("small", partner.name + " · excluded from suggestions");
                continue;
            }
            const weight = partner.weight ?? 1;
            action("+ " + partner.name + " · " + weight + (partner.weight == null ? " (default)" : "") +
                " · " + partner.liked + " liked / " + partner.uses + " runs",
                () => insert("<lora:" + partner.name + ":" + weight + ">", partner.name));
        }
    }
    info.then(data => { status.textContent = ""; render(data); })
        .catch(error => { status.textContent = error.message; });
}

export function loraControls(field, api, getContext = () => ({}), enableDragging = () => {}) {
    const panel = document.createElement("div");
    panel.className = "pe-lora-panel";
    field.closest("label").append(panel);
    let collapsed = false;
    let listHeight;
    function draw() {
        const text = field.value;
        const pattern = /<lora(-off)?:([^:<>\r\n]+):([+-]?(?:\d+(?:\.\d*)?|\.\d+))(?::([+-]?(?:\d+(?:\.\d*)?|\.\d+)))?>/gi;
        const tags = [...text.matchAll(pattern)];
        const scroll = panel.querySelector(".pe-lora-items")?.scrollTop ?? 0;
        panel.replaceChildren();
        if (!tags.length) return;
        const bar = document.createElement("div");
        bar.className = "pe-lora-toolbar";
        const list = document.createElement("div");
        list.className = "pe-lora-items";
        const handle = document.createElement("div");
        handle.className = "pe-lora-resize";
        handle.tabIndex = 0;
        handle.setAttribute("role", "separator");
        handle.setAttribute("aria-orientation", "horizontal");
        handle.setAttribute("aria-label", "Resize LoRA list");
        handle.title = "Drag upward to enlarge the LoRA list";
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "pe-check pe-lora-collapse";

        function updateVisibility() {
            panel.toggleAttribute("data-collapsed", collapsed);
            list.hidden = handle.hidden = collapsed;
            toggle.textContent = collapsed ? "Expand LoRAs" : "Collapse LoRAs";
            toggle.setAttribute("aria-expanded", String(!collapsed));
        }

        function resize(height, limit) {
            listHeight = Math.max(36, Math.min(limit, Math.round(height)));
            list.style.height = listHeight + "px";
        }

        const maxHeight = () => Math.max(36, Math.min(innerHeight * .5,
            list.offsetHeight + field.offsetHeight - 76));
        let drag;
        handle.onpointerdown = event => {
            if (event.button !== 0) return;
            event.preventDefault();
            drag = {id:event.pointerId, y:event.clientY, height:list.offsetHeight, limit:maxHeight()};
            handle.setPointerCapture(event.pointerId);
        };
        handle.onpointermove = event => {
            if (drag?.id === event.pointerId) resize(drag.height + drag.y - event.clientY, drag.limit);
        };
        handle.onlostpointercapture = () => { drag = undefined; };
        handle.onkeydown = event => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            event.stopPropagation();
            resize(list.offsetHeight + (event.key === "ArrowUp" ? 16 : -16), maxHeight());
        };
        toggle.onclick = event => {
            event.preventDefault();
            collapsed = !collapsed;
            updateVisibility();
        };
        if (listHeight != null) list.style.height = listHeight + "px";
        panel.append(handle, bar, list);
        updateVisibility();
        function commit(next) {
            if (field.disabled || field.value !== text) return;
            const cursor = field.selectionStart;
            const top = field.scrollTop;
            field.value = next;
            field.setSelectionRange(cursor, cursor);
            field.scrollTop = top;
            field.dispatchEvent(new Event("input", {bubbles:true}));
        }
        if (tags.length > 1) {
            const sort = document.createElement("button");
            sort.type = "button";
            sort.className = "pe-check";
            sort.textContent = "Sort LoRAs A–Z";
            sort.title = "Order by filename, keeping all other text in place";
            sort.onclick = event => {
                event.preventDefault();
                const name = tag => tag[2].split(/[\\/]/).pop();
                const sorted = tags.slice().sort((a,b) => name(a).localeCompare(name(b), undefined,
                    {numeric:true, sensitivity:"base"}) || a[2].localeCompare(b[2]));
                let i = 0;
                commit(text.replace(pattern, () => sorted[i++][0]));
            };
            bar.append(sort);
        }
        const strip = document.createElement("button");
        strip.type = "button";
        strip.className = "pe-check";
        strip.textContent = "Strip paths";
        strip.title = "Keep only the filename in each LoRA tag";
        strip.onclick = event => {
            event.preventDefault();
            commit(text.replace(pattern, (raw, off, path, weight, clip) =>
                "<lora" + (off || "") + ":" + path.split(/[\\/]/).pop() + ":" + weight + (clip == null ? "" : ":" + clip) + ">"));
        };
        const saveStack = document.createElement("button");
        saveStack.type = "button";
        saveStack.className = "pe-check";
        saveStack.textContent = "Save as stack";
        saveStack.onclick = event => {
            event.preventDefault();
            browseLoras(field, api, () => loraIndex(api), enableDragging, {saveStack:true});
        };
        bar.append(strip, saveStack);
        bar.append(toggle);
        for (const [i, tag] of tags.entries()) {
            const [, off, path, value, clip] = tag;
            const clipWeight = clip == null ? "" : ":" + clip;
            const row = document.createElement("div");
            row.className = "pe-lora-row";
            row.dataset.off = !!off;
            function edit(replacement, other) {
                commit(text.replace(pattern, (raw, disabled, name, weight, clip, offset) =>
                    offset === tag.index ? replacement : offset === other?.index ? tag[0] : raw));
            }
            function button(symbol, title, click) {
                const el = document.createElement("button");
                el.type = "button";
                el.title = title + " " + path;
                el.setAttribute("aria-label", el.title);
                el.textContent = symbol;
                el.onclick = event => { event.preventDefault(); click(); };
                row.append(el);
                return el;
            }
            const name = button(path, off ? "Enable" : "Disable", () =>
                edit("<lora" + (off ? "" : "-off") + ":" + path + ":" + value + clipWeight + ">"));
            name.setAttribute("aria-pressed", String(!off));
            const update = weight => {
                if (!Number.isFinite(weight) || Math.abs(weight) >= 1e12) return draw();
                const rounded = Number(weight.toFixed(6));
                edit("<lora" + (off || "") + ":" + path + ":" + (Number.isInteger(rounded) ? rounded.toFixed(1) : rounded) + clipWeight + ">");
            };
            function insert(word, partner) {
                if (partner) {
                    const key = name => name.replaceAll("\\", "/").toLowerCase();
                    if (tags.some(t => key(t[2]) === key(partner))) return false;
                } else if (text.split(/[,\n]/).some(tag => tag.trim().toLowerCase() === word.toLowerCase())) return false;
                const end = tag.index + tag[0].length;
                commit(text.slice(0,end) + ", " + word + text.slice(end));
                return true;
            }
            button("ⓘ", "LoRA info", () => loraDetails(api, path, readLora(api, path), insert, update, getContext(),
                () => browseLoras(field, api, () => { catalog = null; return loraIndex(api); }, enableDragging)));
            button("−", "Decrease", () => update(Number(value) - .1));
            const input = document.createElement("input");
            input.type = "number";
            input.step = "0.1";
            input.value = value;
            input.setAttribute("aria-label", "Weight " + path);
            input.onchange = () => update(input.valueAsNumber);
            input.onkeydown = event => {
                event.stopPropagation();
                if (event.key === "Enter") { event.preventDefault(); input.blur(); }
            };
            row.append(input);
            button("+", "Increase", () => update(Number(value) + .1));
            button("↑", "Move up", () => edit(tags[i-1][0], tags[i-1])).disabled = i === 0;
            button("↓", "Move down", () => edit(tags[i+1][0], tags[i+1])).disabled = i === tags.length-1;
            button("×", "Remove", () => {
                const left = text.slice(0, tag.index);
                const right = text.slice(tag.index + tag[0].length);
                commit(/^[ \t]*,/.test(right) ? left + right.replace(/^[ \t]*,[ \t]*/, "")
                    : left.replace(/,[ \t]*$/, "") + right);
            });
            list.append(row);
            if (path === selectedPath && !off) {
                selectedPath = null;
                const hints = document.createElement("div");
                row.after(hints);
                hints.style.overflowWrap = "anywhere";
                readLora(api, path, {hints:true}).then(data => {
                    if (!hints.isConnected) return;
                    for (const word of [...new Set([...data.words, ...data.triggers])].slice(0, 5)) {
                        const chip = document.createElement("button");
                        chip.type = "button";
                        chip.className = "pe-check";
                        chip.textContent = "+ " + word;
                        chip.style.maxWidth = "100%";
                        chip.title = "Insert trigger for " + path;
                        chip.onclick = () => { if (!insert(word)) chip.disabled = true; };
                        hints.append(chip);
                    }
                }).catch(() => { /* The info button can retry and show the error. */ });
            }
        }
        list.scrollTop = scroll;
    }
    let selectedPath;
    field.addEventListener("pe-lora-insert", event => { selectedPath = event.detail; draw(); });
    field.addEventListener("input", draw);
    draw();
}
