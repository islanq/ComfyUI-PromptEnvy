import { button, element, field as labeled, iconButton, iconSelect, iconToggle, isOn, searchBox, setIcon, setLabel, setOptions, toolbar } from "./components.js";
import { icon } from "./icons.js";
import { editCatalog, populateCatalog, watchCatalog, watchScan } from "./lora_cache.js";
import { copiesPanel } from "./lora_copies.js";
import { loraDetails } from "./lora_details.js";
import { managePanel } from "./lora_manage.js";
import { stackPanel } from "./lora_stacks.js";
import { family, freshLoraIndex, loraPicture, loraRequest, openLoraFolder, pathKey, removeTag, replaceStack, stackKey, stackTags, uniqueStackTags } from "./lora_store.js";
import { createModal, loadUIStyles, openModal } from "./ui.js";

const viewKey = "PromptEnvy.catalog.view.v1";
const batch = 60;
const bareName = path => path.split("/").pop().replace(/\.(safetensors|pt|ckpt|bin)$/i, "");

export async function browseLoras(field, api, getIndex, enableDragging, {saveStack = false, details:wanted, context = {}} = {}) {
    await loadUIStyles();
    if (!field.isConnected || document.querySelector("dialog.pe-catalog[open]")) return;
    const abort = new AbortController();
    let items = [], favorites = new Set(), stacked = [], indexed = 0, busy = false;
    let folder = "", shown = batch, hits = [], usage = {uses:{}, modified:{}}, byName = new Map(), details, selected;
    const cards = new Map(), removed = new Map();
    let view = {sort:"name", list:false};
    try { view = {...view, ...JSON.parse(localStorage.getItem(viewKey))}; } catch {}
    const post = data => loraRequest(api, data,
        AbortSignal.any([abort.signal, AbortSignal.timeout(["lora_lookup", "lora_delete"].includes(data.action) ? 90000 : 30000)]));
    const tags = () => stackTags(field.value);

    const search = labeled("input", "Search LoRA catalog", {type:"search", placeholder:"Search name, folder, author or trigger",
        oninput:() => render(true), onkeydown:event => {
            if (event.key === "ArrowDown") grid.querySelector("button")?.focus();
            else if (event.key === "Enter" && search.value.trim() && hits.length && !inPrompt().has(hits[0].path)) toggle(hits[0]);
            else return;
            event.preventDefault();
        }});
    const filter = labeled("select", "Model family", {disabled:true, onchange:() => render(true)});
    setOptions(filter, [["All families", ""]]);
    const only = iconToggle("star", "Favorites only", () => render(true));
    const sort = labeled("select", "Sort LoRAs", {onchange:() => { saveView({sort:sort.value}); render(true); }});
    setOptions(sort, [["Name A–Z", "name"], ["Newest first", "newest"], ["Most used", "used"]]);
    sort.value = view.sort;
    const compact = iconButton("rows", "", () => { saveView({list:!view.list}); showView(); });
    const folders = element("nav", {className:"pe-lora-tree", ariaLabel:"LoRA folders"});
    const status = element("div", {role:"status"});
    const grid = element("main", {onscroll:() => {
        if (shown >= hits.length || grid.scrollHeight - grid.scrollTop - grid.clientHeight > 800) return;
        shown += batch;
        render();
    }});
    const empty = element("p", {hidden:true});
    const library = element("section", {className:"pe-lora-library"}, folders, grid, empty);
    const counter = element("small");

    const dialog = createModal("LoRA browser", "pe-catalog pe-pages", "Close LoRA browser");
    const title = dialog.querySelector("strong");
    const done = dialog.querySelector(".pe-button-close");
    const stacks = stackPanel({api, tags, collection, find:name => items.find(item => item.path === find(name)), add:insert,
        replace:values => {
            if (field.disabled || field.readOnly) return;
            if (tags().length) write(replaceStack(field.value, values));
            else addTags(values);
            status.textContent = "Replaced the prompt’s LoRAs.";
        }});
    const manage = managePanel({api, refresh:async force => {
        if (await load(force)) status.textContent = "Up to date. " + items.length + " LoRAs found.";
    }});
    const copies = copiesPanel({request:post, openFolder:name => openLoraFolder(api, name), about, signal:abort.signal, replaced:(name, keep) => prompt.swap(name, keep), finished:async kept => {
        closeDetails();
        // The kept files may have taken over notes and names.
        for (let i = 0; i < kept.length; i += 48)
            for (const meta of (await post({action:"lora_catalog", names:kept.slice(i, i + 48)})).items) editCatalog(api, meta.name, meta);
        await afterDelete();
        await collection("list");
    }});
    const browse = element("section", {className:"pe-lora-view"},
        element("nav", {}, searchBox(search), iconSelect("cube", filter), iconSelect("sort-descending", sort), only, compact), library, counter);
    const views = {Browse:browse, Stacks:stacks.panel, Duplicates:copies.panel, Manage:manage.panel};
    const tabs = [["Browse", "squares-four", "write"], ["Stacks", "stack", "direct"], ["Duplicates", "copy", "keep"], ["Manage", "wrench", "refine"]]
        .map(([label, name, kind]) => button(label, () => showTab(label), {icon:name, kind}));
    dialog.querySelector("header").prepend(icon("stack", "direct"));
    dialog.append(toolbar("LoRA window", {Pages:tabs}), ...Object.values(views), status);

    function showTab(label) {
        for (const tab of tabs) tab.ariaCurrent = tab.textContent === label ? "page" : "false";
        for (const [name, view] of Object.entries(views)) view.hidden = name !== label;
        status.textContent = "";
        if (label === "Manage") manage.read();
        if (label === "Duplicates") copies.open();
    }
    function saveView(changes) {
        Object.assign(view, changes);
        try { localStorage.setItem(viewKey, JSON.stringify(view)); } catch {}
    }
    function showView() {
        grid.classList.toggle("pe-lora-list", view.list);
        setIcon(compact, view.list ? "squares-four" : "rows", view.list ? "Show LoRAs as cards" : "Show one LoRA per line");
    }

    function heading() {
        title.replaceChildren("LoRA browser",
            element("small", {textContent:field.getAttribute("aria-label") + " · " + tags().length + " in prompt"}));
        stacks.update();
    }
    async function collection(operation, changes = {}) {
        if (busy) return;
        busy = done.disabled = true;
        try {
            const data = await post({action:"lora_collection", operation, ...changes});
            favorites = new Set(data.favorites);
            stacked = data.stacks;
            stacks.draw(stacked);
            status.textContent = {save:"Stack saved.", rename:"Stack renamed.", delete:"Stack deleted."}[operation] ?? "";
            render();
            return true;
        } catch (error) { status.textContent = error.message; }
        finally { busy = done.disabled = false; }
    }
    function write(text) {
        field.value = text;
        field.dispatchEvent(new Event("input", {bubbles:true}));
        heading();
        render();
    }
    function insert(values, unique) {
        if (field.disabled || field.readOnly) return;
        if (unique) values = uniqueStackTags(values, tags()).filter(value => !tagOf(stackTags(value)[0][1]));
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
    // How a file is used, to help choose which copy to keep.
    function about(path) {
        const item = items.find(item => item.path === path);
        const inPrompt = !!tagOf(path), favorite = favorites.has(pathKey(path)), uses = usage.uses[path] ?? 0;
        const inStacks = stacked.filter(stack => stackTags(stack.tags.join(" ")).some(tag => find(tag[1]) === path)).map(stack => stack.name);
        const notes = !!item?.personal_notes;
        return {label:item?.label ?? bareName(pathKey(path)), inPrompt, favorite, stacks:inStacks.length, uses, notes,
            reasons:[inPrompt && "In this prompt", favorite && "Favorite", inStacks.length && "In stack " + inStacks.join(", "),
                uses ? "Used " + uses + "×" : "No recorded runs", notes && "Has notes"].filter(Boolean)};
    }
    async function afterDelete() {
        await freshLoraIndex(api);
        await load();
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
        }, deleted:async recycled => {
            closeDetails();
            await afterDelete();
            status.textContent = item.label + (recycled ? " moved to the Recycle Bin." : " deleted.");
            search.focus();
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
    const tagOf = path => find(path) && tags().find(tag => find(tag[1]) === find(path));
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
        swap(path, other) {
            if (field.disabled || field.readOnly) return;
            const used = tags().filter(tag => find(tag[1]) === path);
            if (used.length) write(used.reduceRight((text, tag) => text.slice(0, tag.index) + tag[0].replace(tag[1], () => other) +
                text.slice(tag.index + tag[0].length), field.value));
        },
        addWord(path, word) {
            const tag = tagOf(path);
            if (!tag) return addTags([word]);
            const end = tag.index + tag[0].length;
            write(field.value.slice(0, end) + ", " + word + field.value.slice(end));
        },
    };
    function thumbnail(item) {
        const frame = element("figure");
        setLabel(frame, "image", "No preview");
        if (item.preview || item.cover) frame.replaceChildren(element("img", {
            loading:"lazy", alt:item.title || item.path, onerror:() => { setLabel(frame, "image", "Preview unavailable"); },
            src:loraPicture(api, item),
        }));
        return frame;
    }
    function buildCard(item) {
        const label = item.label;
        const main = button("", () => toggle(item), {className:"pe-lora-card", ariaLabel:"Add " + item.path});
        const facts = element("small");
        main.append(thumbnail(item), element("b", {textContent:label}), facts, element("small", {className:"pe-lora-path", textContent:item.path}));
        const star = iconButton("star", "Favorite " + item.path, () => collection("favorite", {name:item.path, enabled:!favorites.has(pathKey(item.path))}),
            {className:"pe-card-icon pe-toggle"});
        const el = element("article", {}, main, star,
            iconButton("info", "Details for " + label, () => selected === item.path ? closeDetails() : showDetails(item),
                {className:"pe-card-icon", title:"Details", disabled:!item.loaded}));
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
        hits = items.filter(item => (!isOn(only) || favorites.has(pathKey(item.path))) && item.pathKey.startsWith(folder) &&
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
                }, {icon:!path ? "stack" : folder.startsWith(path) ? "folder-open" : "folder", kind:path ? "refine" : "direct", content:true,
                    ariaCurrent:String(path === folder), title:path || "All LoRAs"});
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
        stacks.draw();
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
        try {
            await populateCatalog(api, getIndex, force);
            return true;
        }
        catch (error) { status.textContent = error.message; }
    }
    const direct = !!wanted;
    dialog.oncancel = event => {
        if (!busy && (!details || direct || browse.hidden)) return;
        event.preventDefault();
        if (!busy) closeDetails();
    };
    dialog.addEventListener("close", () => { unsubscribe(); unfollow(); abort.abort(); });
    openModal(dialog, enableDragging);
    showView();
    showTab(saveStack ? "Stacks" : "Browse");
    (saveStack ? stacks.name : search).focus();
    heading();
    collection("list");
    const unsubscribe = watchCatalog(displayCatalog);
    const unfollow = watchScan(copies.indexing);
    load();
    post({action:"lora_usage"}).then(result => { usage = result; render(sort.value !== "name"); copies.refresh(); })
        .catch(error => { if (!abort.signal.aborted) status.textContent = error.message; });
}
