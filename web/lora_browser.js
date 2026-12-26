import { button, element, field as labeled, setOptions } from "./components.js";
import { editCatalog, populateCatalog, watchCatalog } from "./lora_cache.js";
import { openLoraMatch } from "./lora_match.js";
import { family, loraRequest, pathKey, replaceStack, stackKey, stackTags, uniqueStackTags } from "./lora_store.js";
import { createModal, loadUIStyles, openModal } from "./ui.js";

export async function browseLoras(field, api, getIndex, enableDragging, {saveStack = false} = {}) {
    await loadUIStyles();
    if (!field.isConnected || document.querySelector("dialog.pe-catalog[open]")) return;
    const size = 24;
    const abort = new AbortController();
    let items = [], favorites = new Set(), saved = [], page = 0, indexed = 0, busy = false;
    const post = data => loraRequest(api, data,
        AbortSignal.any([abort.signal, AbortSignal.timeout(data.action === "lora_lookup" ? 90000 : 30000)]));
    const tags = () => stackTags(field.value);
    const chosen = () => saved.find(stack => stack.name === stacks.value);

    const reload = button("Refresh", () => load(true));
    const duplicates = button("Find duplicates", findDuplicates);
    const search = labeled("input", "Search LoRA catalog", {type:"search", placeholder:"Path, title, author or trigger", oninput:() => render(true)});
    const filter = labeled("select", "Model family", {disabled:true, onchange:() => render(true)});
    setOptions(filter, [["All families", ""]]);
    const only = element("input", {type:"checkbox", onchange:() => render(true)});
    const scanStatus = element("div", {role:"status"});
    const duplicateResults = element("pre");
    const scanReport = element("section", {className:"pe-scan-report", hidden:true}, scanStatus, duplicateResults);

    const name = labeled("input", "Stack name", {type:"text", maxLength:100, placeholder:"Name for current template stack"});
    const save = button("Save current stack", saveCurrent);
    const stacks = labeled("select", "Saved stacks", {onchange:showStack});
    const loadStack = button("Load stack", useStack);
    const append = button("Append stack", () => { if (chosen()) insert(chosen().tags); });
    const rename = button("Rename stack", () => {
        const title = name.value.trim();
        if (!chosen() || !title) { status.textContent = "Enter the new stack name."; return; }
        collection("rename", {old_name:chosen().name, name:title});
    });
    const remove = button("Delete", () => {
        if (stacks.value && confirm("Delete stack “" + stacks.value + "”?")) collection("delete", {name:stacks.value});
    });
    const contents = element("pre");
    const avoid = element("input", {type:"checkbox", checked:true});

    const status = element("div", {role:"status"});
    const grid = element("main");
    const counter = element("span");
    const turn = step => { page += step; grid.scrollTop = 0; render(); };
    const prev = button("Previous", () => turn(-1));
    const next = button("Next", () => turn(1));

    const dialog = createModal("LoRA browser", "pe-catalog", "Close LoRA browser");
    const title = dialog.querySelector("strong");
    const done = dialog.querySelector(".pe-button-close");
    done.before(reload, duplicates);
    dialog.append(
        element("nav", {}, search, filter, element("label", {}, only, " Favorites")), scanReport,
        element("details", {open:saveStack}, element("summary", {textContent:"Reusable stacks"}),
            element("small", {textContent:"Saved in your ComfyUI user profile."}),
            element("div", {className:"stack"}, name, save),
            element("div", {className:"stack"}, stacks, loadStack, append, rename, remove), contents,
            element("label", {}, avoid, "Avoid duplicates when appending")),
        status, grid, element("footer", {}, prev, counter, next));

    async function findDuplicates() {
        duplicates.disabled = true;
        scanReport.hidden = false;
        duplicateResults.hidden = true;
        const start = Date.now();
        function showProgress() {
            duplicates.textContent = "Scanning…";
            scanStatus.textContent = "Scanning LoRA files · " + Math.floor((Date.now() - start) / 1000) + "s elapsed";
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
            const {duplicates:groups, indexed} = result;
            scanStatus.textContent = !indexed ? "Scan finished. No LoRA files could be indexed." :
                !groups.length ? "Scan finished. No byte-for-byte duplicates among " + indexed + " indexed LoRAs." :
                "Scan finished. Found " + groups.length + " duplicate groups across " + indexed + " indexed LoRAs.";
            duplicateResults.textContent = groups.map(group => group.join("\n")).join("\n\n");
            duplicateResults.hidden = !groups.length;
        } catch (error) {
            if (abort.signal.aborted) return;
            scanStatus.textContent = "Duplicate scan failed. " + (error.message || String(error));
        } finally {
            clearInterval(timer);
            duplicates.textContent = "Find duplicates";
            duplicates.disabled = false;
        }
    }

    function heading() {
        title.textContent = "LoRA browser · " + field.getAttribute("aria-label") + " · " + tags().length + " tags";
    }
    function showStack() {
        append.disabled = remove.disabled = loadStack.disabled = rename.disabled = !chosen();
        contents.textContent = chosen()?.tags.join("\n") || "";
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
            setOptions(stacks, [["Choose a stack", ""], ...saved.map(stack => [stack.name, stack.name])]);
            stacks.value = selected || "";
            showStack();
            status.textContent = operation === "save" ? "Stack saved." : "";
            render();
        } catch (error) { status.textContent = error.message; }
        finally { busy = save.disabled = done.disabled = false; grid.inert = false; }
    }
    function saveCurrent() {
        const title = name.value.trim();
        const values = tags().map(tag => tag[0]);
        if (!title || !values.length) { status.textContent = "Enter a name and add at least one LoRA."; return; }
        const overwrite = saved.some(stack => stack.name === title);
        if (!overwrite || confirm("Replace stack “" + title + "”?"))
            collection("save", {name:title, tags:values, overwrite});
    }
    function useStack() {
        if (!chosen() || field.disabled || field.readOnly) return;
        if (!tags().length) return insert(chosen().tags);
        field.value = replaceStack(field.value, chosen().tags);
        field.dispatchEvent(new Event("input", {bubbles:true}));
        heading();
        render();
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
        openLoraMatch(dialog, item, post, meta => {
            updateItem(item, meta);
            editCatalog(api, item.path, meta);
            render();
        });
    }
    function thumbnail(item) {
        const frame = element("figure", {textContent:"No preview"});
        if (item.preview || item.cover) frame.replaceChildren(element("img", {
            loading:"lazy", alt:item.title || item.path, onerror:() => { frame.textContent = "Preview unavailable"; },
            src:!item.preview || item.selected >= 0 ? item.cover :
                api.apiURL("/promptenvy/lora-thumbnail?" + new URLSearchParams({name:item.path})),
        }));
        return frame;
    }
    function card(item, used) {
        const favorite = favorites.has(pathKey(item.path));
        const added = used.has(stackKey(item.path));
        return element("article", {title:item.words?.join(", ") || item.path}, thumbnail(item),
            element("b", {textContent:item.title || item.path.split(/[\\/]/).pop()}),
            element("small", {textContent:item.loaded ? [item.base || "Unknown family",item.author].filter(Boolean).join(" · ") : "Reading metadata…"}),
            element("small", {textContent:item.path}),
            element("footer", {},
                button("★", () => collection("favorite", {name:item.path, enabled:!favorite}), {className:"pe-card-icon",
                    title:favorite ? "Remove favorite" : "Add favorite", ariaPressed:String(favorite), ariaLabel:"Favorite " + item.path}),
                button("ⓘ", () => showDetails(item), {className:"pe-card-icon", title:"Details", disabled:!item.loaded,
                    ariaLabel:"Details for " + (item.title || item.path)}),
                button(added ? "In template" : "Add", () => insert(["<lora:" + item.path + ":1.0>"]),
                    {className:"pe-button-primary", disabled:added})));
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
            setOptions(filter, [["All families", ""], ...families.map(name => [name, name])]);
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
    dialog.oncancel = event => { if (busy) event.preventDefault(); };
    dialog.addEventListener("close", () => { unsubscribe(); abort.abort(); });
    openModal(dialog, enableDragging);
    if (saveStack) name.focus();
    heading();
    showStack();
    collection("list");
    const unsubscribe = watchCatalog(displayCatalog);
    load();
}
