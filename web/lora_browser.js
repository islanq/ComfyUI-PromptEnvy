import { button, element, field as labeled, setOptions } from "./components.js";
import { editCatalog, populateCatalog, watchCatalog } from "./lora_cache.js";
import { loraDetails } from "./lora_details.js";
import { folderPanel } from "./lora_folders.js";
import { family, loraPicture, loraRequest, pathKey, removeTag, replaceStack, stackKey, stackTags, uniqueStackTags } from "./lora_store.js";
import { createModal, loadUIStyles, openModal } from "./ui.js";

const viewKey = "PromptEnvy.catalog.view.v1";
const batch = 60;
const bareName = path => path.split("/").pop().replace(/\.(safetensors|pt|ckpt|bin)$/i, "");

export async function browseLoras(field, api, getIndex, enableDragging, {saveStack = false, details:wanted, context = {}} = {}) {
    await loadUIStyles();
    if (!field.isConnected || document.querySelector("dialog.pe-catalog[open]")) return;
    const abort = new AbortController();
    let items = [], favorites = new Set(), saved = [], indexed = 0, busy = false;
    let folder = "", shown = batch, hits = [], usage = {uses:{}, modified:{}}, byName = new Map(), details, selected;
    const cards = new Map(), removed = new Map();
    let view = {sort:"name", list:false};
    try { view = {...view, ...JSON.parse(localStorage.getItem(viewKey))}; } catch {}
    const post = data => loraRequest(api, data,
        AbortSignal.any([abort.signal, AbortSignal.timeout(data.action === "lora_lookup" ? 90000 : 30000)]));
    const tags = () => stackTags(field.value);
    const chosen = () => saved.find(stack => stack.name === stacks.value);

    const reload = button("Refresh", () => load(true));
    const duplicates = button("Find duplicates", findDuplicates);
    const search = labeled("input", "Search LoRA catalog", {type:"search", placeholder:"Search name, folder, author or trigger",
        oninput:() => render(true), onkeydown:event => {
            if (event.key === "ArrowDown") grid.querySelector("button")?.focus();
            else if (event.key === "Enter" && search.value.trim() && hits.length && !inPrompt().has(hits[0].path)) toggle(hits[0]);
            else return;
            event.preventDefault();
        }});
    const filter = labeled("select", "Model family", {disabled:true, onchange:() => render(true)});
    setOptions(filter, [["All families", ""]]);
    const only = element("input", {type:"checkbox", onchange:() => render(true)});
    const sort = labeled("select", "Sort LoRAs", {onchange:() => { saveView({sort:sort.value}); render(true); }});
    setOptions(sort, [["Name A–Z", "name"], ["Newest first", "newest"], ["Most used", "used"]]);
    sort.value = view.sort;
    const compact = button("List", () => { saveView({list:!view.list}); showView(); }, {title:"Show one LoRA per line"});
    const folders = element("nav", {className:"pe-lora-tree", ariaLabel:"LoRA folders"});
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
    const grid = element("main", {onscroll:() => {
        if (shown >= hits.length || grid.scrollHeight - grid.scrollTop - grid.clientHeight > 800) return;
        shown += batch;
        render();
    }});
    const empty = element("p", {hidden:true});
    const library = element("section", {className:"pe-lora-library"}, folders, grid, empty);
    const counter = element("small");

    const dialog = createModal("LoRA browser", "pe-catalog", "Close LoRA browser");
    const title = dialog.querySelector("strong");
    const done = dialog.querySelector(".pe-button-close");
    done.before(reload, duplicates);
    const stackPanel = element("details", {}, element("summary", {textContent:"Reusable stacks"}),
        element("small", {textContent:"Saved in your ComfyUI user profile."}),
        element("div", {className:"stack"}, name, save),
        element("div", {className:"stack"}, stacks, loadStack, append, rename, remove), contents,
        element("label", {}, avoid, "Avoid duplicates when appending"));
    dialog.append(
        element("nav", {}, search, filter, sort, element("label", {}, only, " Favorites"), compact), scanReport,
        library,
        element("footer", {}, counter, status), stackPanel, folderPanel(api, () => load()));

    function saveView(changes) {
        Object.assign(view, changes);
        try { localStorage.setItem(viewKey, JSON.stringify(view)); } catch {}
    }
    function showView() {
        grid.classList.toggle("pe-lora-list", view.list);
        compact.ariaPressed = String(view.list);
    }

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
        title.textContent = "LoRA browser · " + field.getAttribute("aria-label") + " · " + tags().length + " in prompt";
    }
    function showStack() {
        append.disabled = remove.disabled = loadStack.disabled = rename.disabled = !chosen();
        contents.textContent = chosen()?.tags.join("\n") || "";
    }
    async function collection(operation, changes = {}) {
        if (busy) return;
        busy = save.disabled = done.disabled = true;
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
        finally { busy = save.disabled = done.disabled = false; }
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
        write(replaceStack(field.value, chosen().tags));
    }
    function write(text) {
        field.value = text;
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
        addTags(values);
        status.textContent = "Added to the template. Save templates or resolve when ready.";
    }
    function addTags(values) {
        const prefix = !field.value.trim() || /(,[ \t]+|\n)$/.test(field.value) ? "" : field.value.endsWith(",") ? " " : ", ";
        write(field.value + prefix + values.join(", "));
    }
    // A tag may leave out the folder or extension when the filename is unique.
    const find = name => byName.get(stackKey(name)) ?? byName.get(bareName(stackKey(name)));
    const inPrompt = () => new Set(tags().map(tag => find(tag[1])));
    function toggle(item) {
        if (field.disabled || field.readOnly) return;
        const title = item.label;
        const present = tags().filter(tag => find(tag[1]) === item.path);
        if (!present.length) {
            addTags([removed.get(item.path) ?? "<lora:" + item.path + ":1.0>"]);
            status.textContent = "Added " + title + ".";
            return;
        }
        // Adding it again brings its weight back.
        removed.set(item.path, present[0][0].replace(/^<lora-off/i, "<lora"));
        write(present.reduceRight(removeTag, field.value));
        status.textContent = "Removed " + title + ".";
    }
    function updateItem(item, meta) {
        const words = [...(meta.words || []), ...(meta.triggers || [])];
        Object.assign(item, {original:"", selected:-1, sampleCount:0, sampleStatus:"", cover:"", notes:"", provider:"", digest:""}, meta,
            {loaded:true, words, family:family(meta.base), label:meta.title || bareName(item.pathKey)});
        item.key = item.pathKey.toLowerCase() + " " + [item.family, meta.base, meta.title, meta.embedded, meta.original,
            meta.notes, meta.author, ...words].join(" ").toLowerCase();
    }
    function showDetails(item) {
        closeDetails();
        selected = item.path;
        details = loraDetails({api, item, context, prompt, request:post, close:closeDetails, changed:meta => {
            updateItem(items.find(other => other.path === item.path), meta);
            cards.delete(item.path);
            editCatalog(api, item.path, meta);
            render();
            return items.find(other => other.path === item.path);
        }});
        library.append(details.panel);
        render();
        details.dismiss.focus();
    }
    function closeDetails() {
        if (!details) return;
        details.panel.remove();
        details = undefined;
        cards.get(selected)?.el.querySelector(".pe-card-icon:last-child").focus();
        selected = undefined;
        render();
    }
    const tagOf = path => tags().find(tag => find(tag[1]) === find(path));
    const prompt = {
        toggle,
        hasWord:word => field.value.split(/[,\n]/).some(part => part.trim().toLowerCase() === word.toLowerCase()),
        weight(path) {
            const tag = tagOf(path);
            return tag && Number(tag[0].slice(0, -1).split(":")[2]);
        },
        setWeight(path, weight) {
            const text = Number.isInteger(weight) ? weight.toFixed(1) : String(weight);
            const tag = tagOf(path);
            if (!tag) return addTags(["<lora:" + path + ":" + text + ">"]);
            const parts = tag[0].slice(0, -1).split(":");
            parts[2] = text;
            write(field.value.slice(0, tag.index) + parts.join(":") + ">" + field.value.slice(tag.index + tag[0].length));
        },
        addWord(path, word) {
            const tag = tagOf(path);
            if (!tag) return addTags([word]);
            const end = tag.index + tag[0].length;
            write(field.value.slice(0, end) + ", " + word + field.value.slice(end));
        },
    };
    function thumbnail(item) {
        const frame = element("figure", {textContent:"No preview"});
        if (item.preview || item.cover) frame.replaceChildren(element("img", {
            loading:"lazy", alt:item.title || item.path, onerror:() => { frame.textContent = "Preview unavailable"; },
            src:loraPicture(api, item),
        }));
        return frame;
    }
    function buildCard(item) {
        const label = item.label;
        const main = button("", () => toggle(item), {className:"pe-lora-card", ariaLabel:"Add " + item.path});
        const facts = element("small");
        main.append(thumbnail(item), element("b", {textContent:label}), facts, element("small", {className:"pe-lora-path", textContent:item.path}));
        const star = button("★", () => collection("favorite", {name:item.path, enabled:!favorites.has(pathKey(item.path))}),
            {className:"pe-card-icon", ariaLabel:"Favorite " + item.path});
        const el = element("article", {}, main, star,
            button("ⓘ", () => selected === item.path ? closeDetails() : showDetails(item), {className:"pe-card-icon", title:"Details", disabled:!item.loaded, ariaLabel:"Details for " + label}));
        function update(present) {
            const favorite = favorites.has(pathKey(item.path)), uses = usage.uses[item.path], date = usage.modified[item.path];
            star.ariaPressed = String(favorite);
            star.title = favorite ? "Remove favorite" : "Add favorite";
            main.ariaPressed = String(present.has(item.path));
            el.toggleAttribute("data-selected", item.path === selected);
            main.title = [item.path, item.words?.join(", "), date && "File date " + new Date(date).toLocaleDateString()].filter(Boolean).join("\n");
            facts.textContent = item.loaded ? [item.base || "Unknown family", item.author, uses && "used " + uses + "×"].filter(Boolean).join(" · ") :
                "Reading metadata…";
        }
        return {el, update};
    }
    function cardFor(item) {
        if (!cards.has(item.path)) cards.set(item.path, buildCard(item));
        return cards.get(item.path);
    }
    const byTitle = (a, b) => a.label.localeCompare(b.label, undefined, {numeric:true, sensitivity:"base"});
    const orders = {
        name:byTitle,
        newest:(a, b) => (usage.modified[b.path] ?? 0) - (usage.modified[a.path] ?? 0) || byTitle(a, b),
        used:(a, b) => (usage.uses[b.path] ?? 0) - (usage.uses[a.path] ?? 0) || byTitle(a, b),
    };
    function render(reset = false) {
        if (reset) shown = batch;
        const terms = search.value.toLowerCase().split(/[\s\\/]+/).filter(Boolean);
        hits = items.filter(item => (!only.checked || favorites.has(pathKey(item.path))) && item.pathKey.startsWith(folder) &&
            (!filter.value || item.family === filter.value) && terms.every(t => item.key.includes(t))).sort(orders[sort.value]);
        const next = hits.slice(0, shown).map(cardFor);
        const present = inPrompt();
        for (const card of next) card.update(present);
        const old = [...grid.children];
        if (old.length <= next.length && old.every((el, i) => el === next[i].el)) grid.append(...next.slice(old.length).map(card => card.el));
        else grid.replaceChildren(...next.map(card => card.el));
        if (reset) grid.scrollTop = 0;
        details?.update();
        empty.hidden = !!hits.length;
        empty.textContent = indexed < items.length ? "Searching metadata…" :
            items.length ? "No matching LoRAs" : "No LoRAs in ComfyUI’s configured folders";
        counter.textContent = hits.length + (hits.length === 1 ? " LoRA" : " LoRAs") +
            (indexed < items.length ? " · Indexed " + indexed + " of " + items.length : "");
    }
    // Top folders, plus the subfolders on the way to the chosen one.
    function drawFolders() {
        const counts = new Map([["", items.length]]);
        for (const {pathKey} of items) {
            const parts = pathKey.split("/").slice(0, -1);
            parts.forEach((part, i) => {
                const path = parts.slice(0, i + 1).join("/") + "/";
                counts.set(path, (counts.get(path) ?? 0) + 1);
            });
        }
        if (!counts.has(folder)) folder = "";
        const parent = path => path.replace(/[^/]+\/$/, "");
        const focused = folders.contains(document.activeElement);
        folders.replaceChildren(...[...counts.keys()].sort((a, b) => a.localeCompare(b, undefined, {numeric:true}))
            .filter(path => folder.startsWith(parent(path))).map(path => {
                const choice = button(path ? path.split("/").at(-2) : "All LoRAs", () => {
                    folder = path;
                    drawFolders();
                    render(true);
                }, {ariaCurrent:String(path === folder), title:path || "All LoRAs"});
                choice.style.paddingInlineStart = 8 + 12 * Math.max(0, path.split("/").length - 2) + "px";
                choice.append(element("small", {textContent:counts.get(path)}));
                return choice;
            }));
        if (focused) folders.querySelector("[aria-current=true]").focus();
    }
    function displayCatalog({paths, metadata, pending}) {
        items = paths.map(path => {
            const item = {...path, pathKey:pathKey(path.path), label:bareName(pathKey(path.path))};
            const meta = metadata.get(path.path);
            if (meta || !pending) updateItem(item, meta || {});
            return item;
        });
        byName = new Map();
        for (const {path} of items) {
            const short = bareName(stackKey(path));
            byName.set(short, byName.has(short) ? null : path);
        }
        for (const {path} of items) byName.set(stackKey(path), path);
        cards.clear();
        drawFolders();
        indexed = pending ? metadata.size : items.length;
        filter.disabled = !!pending;
        if (!pending) {
            const chosenFamily = filter.value;
            const families = [...new Set(items.map(item => item.family))].sort();
            setOptions(filter, [["All families", ""], ...families.map(name => [name, name])]);
            filter.value = families.includes(chosenFamily) ? chosenFamily : "";
        }
        render();
        if (!wanted) return;
        const item = items.find(item => item.path === find(wanted));
        if (item?.loaded) {
            wanted = undefined;
            showDetails(item);
        } else if (!pending) {
            status.textContent = "Could not find " + wanted + " in your LoRA folders.";
            wanted = undefined;
        }
    }
    async function load(force = false) {
        reload.disabled = true;
        try { await populateCatalog(api, getIndex, force); }
        catch (error) { status.textContent = error.message; }
        finally { reload.disabled = false; }
    }
    const direct = !!wanted;
    dialog.oncancel = event => {
        if (!busy && (!details || direct)) return;
        event.preventDefault();
        if (!busy) closeDetails();
    };
    dialog.addEventListener("close", () => { unsubscribe(); abort.abort(); });
    openModal(dialog, enableDragging);
    showView();
    if (saveStack) {
        stackPanel.open = true;
        name.focus();
    } else search.focus();
    heading();
    showStack();
    collection("list");
    const unsubscribe = watchCatalog(displayCatalog);
    load();
    post({action:"lora_usage"}).then(result => { usage = result; render(sort.value !== "name"); })
        .catch(error => { if (!abort.signal.aborted) status.textContent = error.message; });
}
