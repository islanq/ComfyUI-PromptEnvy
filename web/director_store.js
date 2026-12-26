// Find Director clients and resolve them with shared variables and LoRA mappings. No interface code here.
import { widget } from "./prompt_node.js";

export function copyDirectorRows(rows) {
    // ComfyUI can wrap workflow properties in proxies. Copy the flat settings
    // records into plain objects so the editor can edit them independently.
    return Array.isArray(rows) ? rows.map(row => ({...row})) : [];
}

export const directorName = node => String(widget(node, "director")?.value ?? "Main").trim();

// Active clients that follow this Director, or null when its name is shared by another active Director.
export function directorClients(node) {
    const name = directorName(node);
    const nodes = (node.graph?._nodes ?? []).filter(n =>
        ["PromptEnvy", "EnvyousClient"].includes(n.comfyClass) && ![2, 4].includes(n.mode) && directorName(n) === name);
    const directors = nodes.filter(n => n.comfyClass === "PromptEnvy" && (n === node || widget(n, "broadcast")?.value));
    if (!name || directors.length !== 1) return null;
    return nodes.filter(n => n.comfyClass === "EnvyousClient" && widget(n, "mode")?.value === "Envyous Client");
}

// A mapping without a source LoRA is read as {{LoRA.Name}}.
export const hasAlias = item => !item.source && /^[A-Za-z_][\w-]{0,63}$/.test(item.name) &&
    item.family && (item.disabled || item.path);

export function familyNames(fallback, mappings) {
    return [...new Set(["SDXL","Krea2","Krea2 Raw","Krea2 Turbo","Flux","SD1.5","MOSS", fallback.trim(),
        ...mappings.map(m => m.family.trim())])].filter(Boolean);
}

export function matchPaths(paths, query) {
    const terms = query.toLowerCase().split(/[\s\\/]+/).filter(Boolean);
    return paths.filter(p => terms.every(t => p.key.includes(t))).slice(0,30);
}

export async function resolveClients(api, request, signal) {
    const response = await api.fetchApi("/promptenvy/director", {method:"POST",
        signal:AbortSignal.any([signal, AbortSignal.timeout(30000)]),
        headers:{"Content-Type":"application/json"}, body:JSON.stringify(request)});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
}
