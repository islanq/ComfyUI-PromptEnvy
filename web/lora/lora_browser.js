// The LoRA browser window: search, filters and its pages. The rest is in lora_catalog.js (what is known about each file),
// lora_grid.js (cards and folders), lora_prompt.js (tags in the prompt), and one file for each page and the details.
import { button, element, field as labeled, iconButton, iconSelect, iconToggle, isOn, searchBox, setIcon, setOptions, toolbar } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { editCatalog, populateCatalog, watchCatalog, watchScan } from "./lora_cache.js";
import { catalogItems, describeUse, matchItems, nameFinder, updateItem } from "./lora_catalog.js";
import { copiesPanel } from "./lora_copies.js";
import { loraDetails } from "./lora_details.js";
import { folderList, catalogCard } from "./lora_grid.js";
import { managePanel } from "./lora_manage.js";
import { loraPrompt } from "./lora_prompt.js";
import { stackPanel } from "./lora_stacks.js";
import { freshLoraIndex, loraRequest, openLoraFolder } from "./lora_store.js";
import { createModal, loadUIStyles, openModal } from "../shared/ui.js";

const viewKey = "PromptEnvy.catalog.view.v1";
const batch = 60;

// Open the browser for one prompt field. saveStack starts on the Stacks page, and details opens on one LoRA's details.
export async function browseLoras(field, api, getIndex, enableDragging, {saveStack = false, details:wanted, context = {}} = {}) {
    await loadUIStyles();
    if (!field.isConnected || document.querySelector("dialog.pe-catalog[open]")) return;
    const abort = new AbortController();
    // Everything known about the files. selected is the path whose details are open, and find looks up a tag's name.
    const library = {items:[], favorites:new Set(), stacks:[], usage:{uses:{}, modified:{}}, selected:undefined, find:nameFinder([])};
    // indexed counts the files whose metadata has been read. Only the first `shown` hits have cards.
    let indexed = 0, busy = false, shown = batch, hits = [], details;
    const cards = new Map();
    let view = {sort:"name", list:false};
    try { view = {...view, ...JSON.parse(localStorage.getItem(viewKey))}; } catch {}
    const post = data => loraRequest(api, data,
        AbortSignal.any([abort.signal, AbortSignal.timeout(["lora_lookup", "lora_delete"].includes(data.action) ? 90000 : 30000)]));
    const say = text => { status.textContent = text; };
    const itemAt = path => library.items.find(item => item.path === path);
    const prompt = loraPrompt({field, find:name => library.find(name), say, changed:() => { heading(); render(); }});

    const search = labeled("input", "Search LoRA catalog", {type:"search", placeholder:"Search name, folder, author or trigger",
        oninput:() => render(true), onkeydown:event => {
            if (event.key === "ArrowDown") grid.querySelector("button")?.focus();
            else if (event.key === "Enter" && search.value.trim() && hits.length && !prompt.paths().has(hits[0].path)) prompt.toggle(hits[0]);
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
    const folders = folderList(() => render(true));
    const status = element("div", {role:"status"});
    // Scrolling near the end adds more cards.
    const grid = element("main", {onscroll:() => {
        if (shown >= hits.length || grid.scrollHeight - grid.scrollTop - grid.clientHeight > 800) return;
        shown += batch;
        render();
    }});
    const empty = element("p", {hidden:true});
    const area = element("section", {className:"pe-lora-library"}, folders.panel, grid, empty);
    const counter = element("small");

    const dialog = createModal("LoRA browser", "pe-catalog pe-pages", "Close LoRA browser");
    const title = dialog.querySelector("strong");
    const done = dialog.querySelector(".pe-button-close");
    const stacks = stackPanel({api, tags:prompt.tags, collection, find:name => itemAt(library.find(name)), add:prompt.addStack, replace:prompt.useStack});
    const manage = managePanel({api, refresh:async force => {
        if (await load(force)) say("Up to date. " + library.items.length + " LoRAs found.");
    }});
    const copies = copiesPanel({request:post, openFolder:name => openLoraFolder(api, name), signal:abort.signal,
        about:path => describeUse(library, path, prompt.has(path)), replaced:prompt.swap, finished:copiesDeleted});
    const browse = element("section", {className:"pe-lora-view"},
        element("nav", {}, searchBox(search), iconSelect("cube", filter), iconSelect("sort-descending", sort), only, compact), area, counter);
    const views = {Browse:browse, Stacks:stacks.panel, Duplicates:copies.panel, Manage:manage.panel};
    const tabs = [["Browse", "squares-four", "write"], ["Stacks", "stack", "direct"], ["Duplicates", "copy", "keep"], ["Manage", "wrench", "refine"]]
        .map(([label, name, kind]) => button(label, () => showTab(label), {icon:name, kind}));
    dialog.querySelector("header").prepend(icon("stack", "direct"));
    dialog.append(toolbar("LoRA window", {Pages:tabs}), ...Object.values(views), status);

    function showTab(label) {
        for (const tab of tabs) tab.ariaCurrent = tab.textContent === label ? "page" : "false";
        for (const [name, view] of Object.entries(views)) view.hidden = name !== label;
        say("");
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
            element("small", {textContent:field.getAttribute("aria-label") + " · " + prompt.tags().length + " in prompt"}));
        stacks.update();
    }

    // Read or change the saved favorites and stacks. The window can't close until that is done.
    async function collection(operation, changes = {}) {
        if (busy) return;
        busy = done.disabled = true;
        try {
            const data = await post({action:"lora_collection", operation, ...changes});
            library.favorites = new Set(data.favorites);
            library.stacks = data.stacks;
            stacks.draw(library.stacks);
            say({save:"Stack saved.", rename:"Stack renamed.", delete:"Stack deleted."}[operation] ?? "");
            render();
            return true;
        } catch (error) { say(error.message); }
        finally { busy = done.disabled = false; }
    }
    async function load(force = false) {
        try {
            await populateCatalog(api, getIndex, force);
            return true;
        }
        catch (error) { say(error.message); }
    }
    async function afterDelete() {
        await freshLoraIndex(api);
        await load();
    }
    async function copiesDeleted(kept) {
        closeDetails();
        // The kept files may have taken over notes and names.
        for (let i = 0; i < kept.length; i += 48)
            for (const meta of (await post({action:"lora_catalog", names:kept.slice(i, i + 48)})).items) editCatalog(api, meta.name, meta);
        await afterDelete();
        await collection("list");
    }

    function showDetails(item) {
        closeDetails();
        library.selected = item.path;
        details = loraDetails({api, item, context, prompt, request:post, close:closeDetails, changed:meta => {
            updateItem(itemAt(item.path), meta);
            cards.delete(item.path);
            editCatalog(api, item.path, meta);
            render();
            return itemAt(item.path);
        }, deleted:async recycled => {
            closeDetails();
            await afterDelete();
            say(item.label + (recycled ? " moved to the Recycle Bin." : " deleted."));
            search.focus();
        }});
        area.append(details.panel);
        render();
        details.dismiss.focus();
    }
    function closeDetails() {
        if (!details) return;
        details.panel.remove();
        details = undefined;
        cards.get(library.selected)?.el.querySelector(".pe-card-icon:last-child").focus();
        library.selected = undefined;
        render();
    }

    const cardActions = {
        api, library, toggle:prompt.toggle,
        favorite:(name, enabled) => collection("favorite", {name, enabled}),
        details:item => library.selected === item.path ? closeDetails() : showDetails(item),
    };
    function cardFor(item) {
        if (!cards.has(item.path)) cards.set(item.path, catalogCard(cardActions, item));
        return cards.get(item.path);
    }
    // Show the matching LoRAs. reset goes back to the top, for a new search or filter.
    function render(reset = false) {
        if (reset) shown = batch;
        hits = matchItems(library, {search:search.value, family:filter.value, folder:folders.chosen(), favoritesOnly:isOn(only), sort:sort.value});
        const next = hits.slice(0, shown).map(cardFor);
        const present = prompt.paths();
        for (const card of next) card.update(present);
        // Only add what is new when the cards on show stay the same.
        const old = [...grid.children];
        if (old.length <= next.length && old.every((el, i) => el === next[i].el)) grid.append(...next.slice(old.length).map(card => card.el));
        else grid.replaceChildren(...next.map(card => card.el));
        if (reset) grid.scrollTop = 0;
        details?.update();
        const total = library.items.length;
        empty.hidden = !!hits.length;
        empty.textContent = indexed < total ? "Searching metadata…" :
            total ? "No matching LoRAs" : "No LoRAs in ComfyUI’s configured folders";
        counter.textContent = hits.length + (hits.length === 1 ? " LoRA" : " LoRAs") +
            (indexed < total ? " · Indexed " + indexed + " of " + total : "");
    }

    // Show a new or partly read catalog. pending is true while metadata is still being read.
    function displayCatalog(snapshot) {
        const {metadata, pending} = snapshot;
        library.items = catalogItems(snapshot);
        library.find = nameFinder(library.items);
        cards.clear();
        folders.show(library.items);
        stacks.draw();
        indexed = pending ? metadata.size : library.items.length;
        filter.disabled = !!pending;
        if (!pending) listFamilies();
        render();
        if (wanted) showWanted(pending);
    }
    function listFamilies() {
        const chosen = filter.value;
        const families = [...new Set(library.items.map(item => item.family))].sort();
        setOptions(filter, [["All families", ""], ...families.map(name => [name, name])]);
        filter.value = families.includes(chosen) ? chosen : "";
    }
    // Open the details this window was asked for, once that LoRA has been read.
    function showWanted(pending) {
        const item = itemAt(library.find(wanted));
        if (item?.loaded) {
            wanted = undefined;
            showDetails(item);
        } else if (!pending) {
            say("Could not find " + wanted + " in your LoRA folders.");
            wanted = undefined;
        }
    }

    // Escape closes the details first, unless the window was opened for them.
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
    post({action:"lora_usage"}).then(result => { library.usage = result; render(sort.value !== "name"); copies.refresh(); })
        .catch(error => { if (!abort.signal.aborted) say(error.message); });
}
