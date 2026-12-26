// Saved snippets and prompt pairs. Keep DOM code in library.js and pairs.js.
import { savedAt } from "./save_notice.js";

export async function snippets(api, data = {action: "list"}) {
    const response = await api.fetchApi("/promptenvy/snippets", {
        method: "POST", signal: AbortSignal.timeout(15000), headers: {"Content-Type": "application/json"}, body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Library unavailable");
    if (["save", "import"].includes(data.action)) savedAt(response);
    return result;
}

export async function macroData(api, values) {
    const references = text => Array.from(text.matchAll(/\{\{@([\w.-]+)\}\}/g), m => m[1]);
    const pending = [...references(values.positive), ...references(values.negative)];
    if (!pending.length || values.locked) return "{}";
    const {items} = await snippets(api);
    const library = new Map(items.map(item => [item.name, item.text]));
    const selected = new Map();
    while (pending.length) {
        const name = pending.pop();
        if (selected.has(name) || !library.has(name)) continue;
        const body = library.get(name);
        selected.set(name, body);
        pending.push(...references(body));
    }
    return JSON.stringify(Object.fromEntries(selected));
}

export function matchSnippets(items, term, favoritesOnly) {
    term = term.toLowerCase();
    return items.filter(item => (!favoritesOnly || item.favorite) &&
        [item.name, item.category, item.text].some(text => text.toLowerCase().includes(term)));
}

const pairsKey = "promptenvy.pairs.v1";

export function parsePairs(raw) {
    const data = JSON.parse(raw);
    if (!Array.isArray(data) || data.some(p => !p || typeof p.name !== "string" ||
        !p.name.trim() || p.name.length > 100 || typeof p.positive !== "string" ||
        typeof p.negative !== "string")) throw new Error("Invalid prompt pair file.");
    return data.map(({name, positive, negative}) => ({name:name.trim(), positive, negative}));
}

export function readPairs() {
    return parsePairs(localStorage.getItem(pairsKey) ?? "[]");
}

export function writePairs(pairs) {
    localStorage.setItem(pairsKey, JSON.stringify(pairs));
}

// Add pairs whose names are not taken. Returns the pairs added.
export function importPairs(pairs, incoming) {
    const names = new Set(pairs.map(pair => pair.name));
    const added = [];
    for (const pair of incoming) {
        if (names.has(pair.name)) continue;
        names.add(pair.name);
        added.push(pair);
    }
    pairs.push(...added);
    return added;
}
