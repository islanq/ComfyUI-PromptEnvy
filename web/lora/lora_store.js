// LoRA files, tags and stacks. Keep DOM code in lora_browser.js, lora_grid.js, lora_details.js, lora_search.js and loras.js.
import { editCatalog, populateCatalog } from "./lora_cache.js";
import { postJSON, readReply } from "../shared/requests.js";
import { savedAt } from "../shared/save_notice.js";

export const pathKey = name => name.replaceAll("\\", "/");
export const stackKey = name => pathKey(name).toLowerCase();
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

// Files beside a LoRA that the Duplicates page can favor.
export const companionKinds = {
    JSON:/\.(json|info|ya?ml)$/i,
    Pictures:/\.(png|jpe?g|webp|gif|avif|mp4|webm)$/i,
    Notes:/\.(txt|md|html?|rtf)$/i,
};

const inFolder = (folder, base) => !!base && (stackKey(folder) + "/").startsWith(stackKey(base).replace(/\/$/, "") + "/");

// Other names in the LoRA folders that stop working when these files are deleted.
export const brokenLinks = files => files.flatMap(file => file.links.filter(link => link.breaks).map(link => link.name));

// Which of several identical files to keep, and why. What the user favors comes first. Then links to a LoRA and files beside it, because
// they do not follow the kept copy the way favorites, stacks and notes do.
export function suggestCopy(copies, about, favor = {folder:"", used:false, files:[]}) {
    const rank = copy => {
        const {inPrompt, favorite, stacks, uses, notes} = about(copy.name);
        const favored = favor.files.filter(kind => copy.beside.some(name => companionKinds[kind].test(name)));
        return [[inFolder(copy.folder, favor.folder), "In the folder you favor"], [favor.used ? uses : 0, "You use it most"], [favored.length, "Has " + favored.join(" and ")],
            [brokenLinks([copy]).length, "Other names lead to it"], [copy.beside.length, "Most files beside it"], [inPrompt, "In this prompt"], [favorite, "Favorite"], [stacks, "In more stacks"],
            [uses, "You use it most"], [notes, "Has notes"], [-copy.name.length, "Shortest path"]];
    };
    const [best, next] = copies.map(copy => ({copy, rank:rank(copy)})).sort((a, b) => {
        const at = a.rank.findIndex(([value], i) => Number(value) !== Number(b.rank[i][0]));
        return at < 0 ? 0 : b.rank[at][0] - a.rank[at][0];
    });
    const why = next && best.rank.find(([value], i) => Number(value) !== Number(next.rank[i][0]));
    return {keep:best.copy, why:why ? why[1] : "No difference found"};
}

// Drives and folders that hold some of the copies, but not all of them.
export function copyFolders(copies) {
    const counts = new Map();
    for (const {folder} of copies) {
        for (let path = folder; path; ) {
            counts.set(path, (counts.get(path) ?? 0) + 1);
            const parent = path.replace(/[\\/]+[^\\/]*$/, "");
            // C: is the drive's current folder. C:\ is the drive.
            const next = /^[a-z]:$/i.test(parent) ? parent + "\\" : parent;
            path = next === path ? "" : next;
        }
    }
    return [...counts].filter(([, found]) => found < copies.length).map(([path]) => path).sort();
}

export function stackTags(text) {
    return [...text.matchAll(stackPattern)];
}

// Cut a tag and the comma that joined it to its neighbors.
export function removeTag(text, tag) {
    const left = text.slice(0, tag.index);
    const right = text.slice(tag.index + tag[0].length);
    return /^[ \t]*,/.test(right) ? left + right.replace(/^[ \t]*,[ \t]*/, "") : left.replace(/,[ \t]*$/, "") + right;
}

// Put a stack where the first LoRA tag is and remove the other tags.
export function replaceStack(text, values) {
    const [first, ...others] = stackTags(text);
    for (const tag of others.reverse()) text = removeTag(text, tag);
    return text.slice(0, first.index) + values.join(", ") + text.slice(first.index + first[0].length);
}

export function family(base) {
    if (!base) return "Unknown";
    for (const [pattern, label] of [
        [/sdxl|sd.xl|stable.diffusion.xl/i, "SDXL"], [/sd[ _-]?1|stable.diffusion.v1/i, "SD 1.x"],
        [/flux/i, "Flux"], [/pony/i, "Pony"], [/qwen/i, "Qwen"], [/krea[ _-]?2/i, "Krea2"], [/krea/i, "Krea"],
    ]) if (pattern.test(base)) return label;
    return base;
}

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

// Read the folders again instead of using the last minute's list.
export function freshLoraIndex(api) {
    catalog = null;
    return loraIndex(api);
}

export function populateLoras(api, force = false) {
    return populateCatalog(api, () => force ? freshLoraIndex(api) : loraIndex(api), force);
}

export async function loraRequest(api, data, signal) {
    const response = await postJSON(api, "/promptenvy/history", data, {signal});
    const result = await readReply(response, "Could not load LoRA data");
    if (data.action === "lora_lookup" || ["save", "rename", "favorite"].includes(data.operation)) savedAt(response);
    return result;
}

// Show a LoRA in the file manager. This only works on the computer running ComfyUI.
export async function openLoraFolder(api, name) {
    await readReply(await postJSON(api, "/promptenvy/lora-folder", {name}), "Could not open the folder");
}

// Address of a LoRA's chosen sample or the picture beside its file.
export function loraPicture(api, item) {
    return item.preview && !(item.selected >= 0) ?
        api.apiURL("/promptenvy/lora-thumbnail?" + new URLSearchParams({name:item.path ?? item.name})) : item.cover;
}

export async function readLora(api, name, {words} = {}) {
    const response = await postJSON(api, "/promptenvy/history", {action:"lora_info", name, words},
        {signal:AbortSignal.timeout(15000)});
    const result = await readReply(response, "LoRA information unavailable");
    if (words) {
        savedAt(response);
        editCatalog(api, name, {words:result.words ?? words});
    }
    return result;
}

export async function loraRoots(api) {
    const response = await api.fetchApi("/promptenvy/lora-roots", {cache:"no-store"});
    if (!response.ok) throw new Error();
    return response.json();
}

// Contents of lora_paths.txt for folders typed one per line, or nothing unless every path is absolute.
export function loraPathsFile(text) {
    const lines = [...new Set(text.split(/\r?\n/).map(s => s.trim()).filter(Boolean))];
    if (lines.length && lines.every(line => /^(?:[a-z]:[\\/]|\/|\\\\)/i.test(line))) return lines.join("\n") + "\n";
}
