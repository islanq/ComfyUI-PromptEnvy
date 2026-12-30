// Prompt bundles and profile backups. Keep DOM code in transfer.js.
import { recipeEntries } from "./recipe_store.js";
import { loadStash, saveStash } from "./stash_store.js";
import { readReply } from "../shared/requests.js";

const recipeStore = "PromptEnvy.recipes.v1";
const pairStore = "promptenvy.pairs.v1";
const wordSetting = "PromptEnvy.Autocomplete.PersonalWords";
export const transferLimit = 64 * 1024 * 1024;

const portableSettings = new Map([
    ["Autocomplete.MaxSuggestions", n => Number.isInteger(n) && n >= 1 && n <= 50],
    ["Autocomplete.RemoveUnderscores", v => typeof v === "boolean"],
    ["History.Record", v => typeof v === "boolean"],
    ["History.Learning", n => Number.isInteger(n) && n >= 0 && n <= 100],
    ["Wildcards.Watch", v => typeof v === "boolean"],
    ["Tokens.Encoder", v => typeof v === "string" && v.length <= 100],
    ["Tokens.Budget", n => Number.isSafeInteger(n) && n >= 0],
]);

export function browserBackup(settings) {
    return {
        preferences: Object.fromEntries([...portableSettings.keys()].map(key =>
            [key, settings.getSettingValue("PromptEnvy." + key)])),
        recipes: JSON.parse(localStorage.getItem(recipeStore) || "[]"),
        pairs: JSON.parse(localStorage.getItem(pairStore) || "[]"),
        words: settings.getSettingValue(wordSetting) || "",
        stash: loadStash(),
    };
}

export function mergeBrowser(settings, incoming) {
    const local = browserBackup(settings);
    const recipes = new Map(local.recipes);
    const pairs = new Map(local.pairs.map(entry => [entry.name, entry]));
    if (!Array.isArray(incoming.recipes) || !Array.isArray(incoming.pairs) || typeof incoming.words !== "string")
        throw Error("Invalid browser backup.");
    // Backups from before the Stash was included don't have it.
    const stash = incoming.stash ?? [];
    if (!Array.isArray(stash) || !stash.every(text => typeof text === "string")) throw Error("Invalid Stash.");
    for (const [name, raw] of incoming.recipes) {
        if (typeof name !== "string" || !name.trim() || typeof raw !== "string") throw Error("Invalid recipe.");
        recipeEntries(raw, name);
        if (!recipes.has(name)) recipes.set(name, raw);
    }
    for (const pair of incoming.pairs) {
        if (typeof pair.name !== "string" || !pair.name.trim() || pair.name.length > 100 ||
            typeof pair.positive !== "string" || typeof pair.negative !== "string") throw Error("Invalid prompt pair.");
        if (!pairs.has(pair.name)) pairs.set(pair.name, pair);
    }
    const words = [...new Set([local.words, incoming.words].join("\n").split(/[,\n]/).map(s => s.trim()).filter(Boolean))].join("\n");
    const preferences = Object.entries(incoming.preferences || {});
    for (const [key, value] of preferences) {
        if (!portableSettings.get(key)?.(value)) throw Error("Invalid preference " + key);
    }
    async function set(id, value) {
        if (settings.setSettingValueAsync) await settings.setSettingValueAsync(id, value);
        else await settings.setSettingValue(id, value);
    }
    return async restorePreferences => {
        localStorage.setItem(recipeStore, JSON.stringify([...recipes]));
        localStorage.setItem(pairStore, JSON.stringify([...pairs.values()]));
        saveStash([...local.stash, ...stash.filter(text => !local.stash.includes(text))]);
        if (words !== local.words) await set(wordSetting, words);
        if (restorePreferences) {
            for (const [key, value] of preferences) await set("PromptEnvy." + key, value);
        }
    };
}

export async function transferRequest(api, data) {
    const body = JSON.stringify(data);
    if (new Blob([body]).size > transferLimit) throw Error("Transfer exceeds 64 MiB.");
    const response = await api.fetchApi("/promptenvy/transfer", {
        method:"POST", headers:{"Content-Type":"application/json"}, body,
    });
    if (response.status === 413) throw Error("Bundle exceeds the ComfyUI upload limit.");
    return {result:await readReply(response, "Transfer failed."), response};
}

export async function exportBundle(api, settings, action, templates) {
    const {result:data} = await transferRequest(api, action === "backup" ? {action} : {action, templates});
    if (action === "backup") data.browser = browserBackup(settings);
    const blob = new Blob([JSON.stringify(data)], {type:"application/json"});
    if (blob.size + 128 > transferLimit) throw Error("Transfer exceeds 64 MiB.");
    return {blob, summary:"Exported " + data.snippets.length + " snippets and " + Object.keys(data.files).length + " wildcard files."};
}

export function readBundle(settings, text) {
    const data = JSON.parse(text);
    if (data.format !== "PromptEnvy/1" || !["prompt","backup"].includes(data.kind)) throw Error("Unknown bundle format.");
    const info = [data.snippets.length + " snippets", Object.keys(data.files).length + " wildcard files"];
    if (data.kind === "backup") {
        mergeBrowser(settings, data.browser);
        info.push("History recording " + (data.browser.preferences?.["History.Record"] ? "on" : "off"));
        info.push(data.entries.length + " history entries", data.browser.recipes.length + " recipes",
            data.browser.pairs.length + " prompt pairs", Object.keys(data.memory).length + " memory scopes",
            (data.browser.stash ?? []).length + " Stash notes", (data.notes ?? []).length + " LoRA notes",
            (data.presets ?? []).length + " AI presets" + (data.system_prompt ? " and a system prompt" : ""));
    } else info.push("Positive", data.templates.positive, "Negative", data.templates.negative);
    return {bundle:data, preview:[...info, ...Object.keys(data.files), ...data.snippets.map(item => item.name)].join("\n")};
}
