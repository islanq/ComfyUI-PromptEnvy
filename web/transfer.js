import { savedAt, downloadFile } from "./save_notice.js";
import { recipeEntries } from "./recipes.js";

const recipeStore = "PromptEnvy.recipes.v1";
const pairStore = "promptenvy.pairs.v1";
const wordSetting = "PromptEnvy.Autocomplete.PersonalWords";
const transferLimit = 64 * 1024 * 1024;

const portableSettings = new Map([
    ["Autocomplete.MaxSuggestions", n => Number.isInteger(n) && n >= 1 && n <= 50],
    ["Autocomplete.RemoveUnderscores", v => typeof v === "boolean"],
    ["History.Record", v => typeof v === "boolean"],
    ["History.Learning", n => Number.isInteger(n) && n >= 0 && n <= 100],
    ["Wildcards.Watch", v => typeof v === "boolean"],
    ["Tokens.Encoder", v => typeof v === "string" && v.length <= 100],
    ["Tokens.Budget", n => Number.isSafeInteger(n) && n >= 0],
]);

function browserBackup(settings) {
    return {
        preferences: Object.fromEntries([...portableSettings.keys()].map(key =>
            [key, settings.getSettingValue("PromptEnvy." + key)])),
        recipes: JSON.parse(localStorage.getItem(recipeStore) || "[]"),
        pairs: JSON.parse(localStorage.getItem(pairStore) || "[]"),
        words: settings.getSettingValue(wordSetting) || "",
    };
}

function mergeBrowser(settings, incoming) {
    const local = browserBackup(settings);
    const recipes = new Map(local.recipes);
    const pairs = new Map(local.pairs.map(entry => [entry.name, entry]));
    if (!Array.isArray(incoming.recipes) || !Array.isArray(incoming.pairs) || typeof incoming.words !== "string")
        throw Error("Invalid browser backup.");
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
        if (words !== local.words) await set(wordSetting, words);
        if (restorePreferences) {
            for (const [key, value] of preferences) await set("PromptEnvy." + key, value);
        }
    };
}

export function openTransfer(api, settings, templates, drag) {
    const panel = document.createElement("dialog");
    panel.className = "pe-editor pe-lists pe-transfer";
    panel.innerHTML = `<header><strong>Transfer</strong><button>Done</button></header>
        <p>Prompt bundles include both templates and referenced snippets and wildcard files. Review their contents before sharing.</p>
        <button>Export prompt bundle</button>
        <p>Profile backups include private history, persistent memory, recipes, prompt pairs, dictionary, snippets, wildcard files and LoRA collections.</p>
        <button>Download profile backup</button>
        <label>Import JSON bundle <input type="file" accept=".json"></label>
        <textarea readonly aria-label="Transfer preview"></textarea>
        <label hidden><input type="checkbox"> Restore preferences including history recording</label>
        <p role="status"></p><button disabled>Confirm import</button>`;
    const [done, portable, backup, apply] = panel.querySelectorAll("button");
    const file = panel.querySelector("input");
    const preferences = panel.querySelector('[type="checkbox"]');
    const preview = panel.querySelector("textarea");
    const status = panel.querySelector('[role="status"]');
    let bundle;
    async function request(data) {
        const body = JSON.stringify(data);
        if (new Blob([body]).size > transferLimit) throw Error("Transfer exceeds 64 MiB.");
        const response = await api.fetchApi("/promptenvy/transfer", {
            method:"POST", headers:{"Content-Type":"application/json"}, body,
        });
        if (response.status === 413) throw Error("Bundle exceeds the ComfyUI upload limit.");
        const result = await response.json();
        if (!response.ok) throw Error(result.error || "Transfer failed.");
        if (data.action === "restore") savedAt(response);
        return result;
    }
    async function run(fn) {
        panel.inert = true;
        status.textContent = "Working…";
        try { await fn(); }
        catch (error) { status.textContent = error.message; }
        finally { panel.inert = false; }
    }
    function download(action) {
        return run(async () => {
            const data = await request(action === "backup" ? {action} : {action, templates:{
                positive:templates.positive.value, negative:templates.negative.value,
            }});
            if (action === "backup") data.browser = browserBackup(settings);
            const blob = new Blob([JSON.stringify(data)], {type:"application/json"});
            if (blob.size + 128 > transferLimit) throw Error("Transfer exceeds 64 MiB.");
            const link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download = "PromptEnvy-" + action + "-" + new Date().toISOString().slice(0,10) + ".json";
            downloadFile(link);
            setTimeout(() => URL.revokeObjectURL(link.href), 30000);
            status.textContent = "Exported " + data.snippets.length + " snippets and " + Object.keys(data.files).length + " wildcard files.";
        });
    }
    portable.onclick = () => download("prompt");
    backup.onclick = () => download("backup");
    file.onchange = () => run(async () => {
        apply.disabled = true;
        preferences.checked = false;
        preferences.parentElement.hidden = true;
        preview.value = "";
        const selected = file.files[0];
        if (!selected || selected.size > transferLimit) throw Error("Choose a JSON file up to 64 MiB.");
        const data = JSON.parse(await selected.text());
        if (data.format !== "PromptEnvy/1" || !["prompt","backup"].includes(data.kind)) throw Error("Unknown bundle format.");
        const info = [data.snippets.length + " snippets", Object.keys(data.files).length + " wildcard files"];
        if (data.kind === "backup") {
            mergeBrowser(settings, data.browser);
            preferences.parentElement.hidden = false;
            info.push("History recording " + (data.browser.preferences?.["History.Record"] ? "on" : "off"));
            info.push(data.entries.length + " history entries", data.browser.recipes.length + " recipes",
                data.browser.pairs.length + " prompt pairs", Object.keys(data.memory).length + " memory scopes");
        } else info.push("Positive", data.templates.positive, "Negative", data.templates.negative);
        preview.value = [...info, ...Object.keys(data.files), ...data.snippets.map(item => item.name)].join("\n");
        status.textContent = "Existing records are kept. New wildcard files are shared with all users of this server.";
        apply.textContent = data.kind === "backup" ? "Merge backup" : "Import and replace draft templates";
        bundle = data;
        apply.disabled = false;
    });
    apply.onclick = () => run(async () => {
        const merge = bundle.kind === "backup" && mergeBrowser(settings, bundle.browser);
        const result = await request({action:"restore", bundle});
        window.dispatchEvent(new Event("promptenvy-history-changed"));
        if (merge) {
            try { await merge(preferences.checked); }
            catch { throw Error("Profile data merged. Browser storage failed. Free space and retry the same backup."); }
        } else {
            for (const key of ["positive", "negative"]) {
                templates[key].value = bundle.templates[key];
                templates[key].dispatchEvent(new Event("input", {bubbles:true}));
            }
        }
        apply.disabled = true;
        status.textContent = (merge ? "Backup merged. Pairs and recipes use browser storage. Reopen the editor to refresh recipes." : "Draft imported. Resolve or save templates.") +
            " Created " + result.created + " wildcard files.";
        if (result.skipped.length) preview.value = "Kept local versions\n" + result.skipped.join("\n");
    });
    done.onclick = () => panel.close();
    panel.onclose = () => panel.remove();
    document.body.append(panel);
    panel.showModal();
    drag(panel);
}
