// What the LoRA browser knows about each file: names, search text, order, folders and how it is used. Keep DOM code in
// lora_browser.js and lora_grid.js.
import { family, pathKey, stackKey, stackTags } from "./lora_store.js";

export const bareName = path => path.split("/").pop().replace(/\.(safetensors|pt|ckpt|bin)$/i, "");

// The files in a scan, with their metadata where it has been read.
export function catalogItems({paths, metadata, pending}) {
    return paths.map(path => {
        const item = {...path, pathKey:pathKey(path.path), label:bareName(pathKey(path.path))};
        const meta = metadata.get(path.path);
        if (meta || !pending) updateItem(item, meta || {});
        return item;
    });
}

// Put new metadata on an item, with the text that search looks through.
export function updateItem(item, meta) {
    const words = [...(meta.words || []), ...(meta.triggers || [])];
    Object.assign(item, {original:"", selected:-1, sampleCount:0, sampleStatus:"", cover:"", notes:"", provider:"", digest:""}, meta,
        {loaded:true, words, family:family(meta.base), label:meta.title || bareName(item.pathKey)});
    item.key = item.pathKey.toLowerCase() + " " + [item.family, meta.base, meta.title, meta.embedded, meta.original,
        meta.notes, meta.author, ...words].join(" ").toLowerCase();
}

// Returns a function that finds the file a tag means. A tag may leave out the folder or extension when the filename is unique.
export function nameFinder(items) {
    const byName = new Map();
    for (const {path} of items) {
        const short = bareName(stackKey(path));
        byName.set(short, byName.has(short) ? null : path);
    }
    for (const {path} of items) byName.set(stackKey(path), path);
    return name => byName.get(stackKey(name)) ?? byName.get(bareName(stackKey(name)));
}

// The LoRAs that match the search and filters, in order. library holds the items, favorites and usage.
export function matchItems({items, favorites, usage}, {search, family, folder, favoritesOnly, sort}) {
    const terms = search.toLowerCase().split(/[\s\\/]+/).filter(Boolean);
    const byTitle = (a, b) => a.label.localeCompare(b.label, undefined, {numeric:true, sensitivity:"base"});
    const orders = {
        name:byTitle,
        newest:(a, b) => (usage.modified[b.path] ?? 0) - (usage.modified[a.path] ?? 0) || byTitle(a, b),
        used:(a, b) => (usage.uses[b.path] ?? 0) - (usage.uses[a.path] ?? 0) || byTitle(a, b),
    };
    return items.filter(item => (!favoritesOnly || favorites.has(pathKey(item.path))) && item.pathKey.startsWith(folder) &&
        (!family || item.family === family) && terms.every(term => item.key.includes(term))).sort(orders[sort]);
}

// How many LoRAs are in each folder and its subfolders. "" is all of them.
export function countFolders(items) {
    const counts = new Map([["", items.length]]);
    for (const {pathKey} of items) {
        const parts = pathKey.split("/").slice(0, -1);
        parts.forEach((part, i) => {
            const path = parts.slice(0, i + 1).join("/") + "/";
            counts.set(path, (counts.get(path) ?? 0) + 1);
        });
    }
    return counts;
}

// How a file is used, to help choose which copy to keep.
export function describeUse({items, favorites, stacks, usage, find}, path, inPrompt) {
    const item = items.find(item => item.path === path);
    const favorite = favorites.has(pathKey(path)), uses = usage.uses[path] ?? 0;
    const inStacks = stacks.filter(stack => stackTags(stack.tags.join(" ")).some(tag => find(tag[1]) === path)).map(stack => stack.name);
    const notes = !!item?.personal_notes;
    return {label:item?.label ?? bareName(pathKey(path)), inPrompt, favorite, stacks:inStacks.length, uses, notes,
        reasons:[inPrompt && "In this prompt", favorite && "Favorite", inStacks.length && "In stack " + inStacks.join(", "),
            uses ? "Used " + uses + "×" : "No recorded runs", notes && "Has notes"].filter(Boolean)};
}
