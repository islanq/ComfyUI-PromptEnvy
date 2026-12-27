// Tag suggestions from history, Community collections and the dictionaries. Keep DOM code in autocomplete.js and suggestions_panel.js.
import { app } from "../../scripts/app.js";
import { matches, normalize, personalMatches } from "./dictionary.js";
import { learned, personalIndex } from "./history_store.js";
import { blendSuggestions, familyCheck, inputTags, modelContext } from "./recommendations.js";

// Keep learned tags scoped to one node and the lifetime of this page.
const historyByNode = new WeakMap();
const vocabulary = {
    positive: [
        ["portrait face headshot fashion", "soft window light", "shallow depth of field", "studio lighting", "catchlights", "85mm lens"],
        ["landscape mountains forest nature", "soft morning mist", "golden hour", "wide angle", "atmospheric perspective", "sunset"],
        ["city cyberpunk night", "neon lights", "rainy streets", "cinematic lighting", "long exposure"],
        ["illustration anime painting", "watercolor", "ink outlines", "soft shading", "pastel colors", "digital painting"],
        ["photography photo", "film grain", "natural light", "sharp focus", "soft lighting", "high contrast"],
        ["", "portrait", "landscape", "cinematic composition", "volumetric lighting", "rim lighting", "depth of field"],
    ],
    negative: [
        ["", "blurry", "low resolution", "watermark", "text", "jpeg artifacts", "overexposed", "underexposed", "noise"],
        ["portrait", "extra fingers", "distorted face", "bad anatomy", "poorly drawn hands"],
    ],
};

export function remember(node, side, value) {
    if (!historyByNode.has(node)) historyByNode.set(node, {positive: [], negative: []});
    const history = historyByNode.get(node)[side];
    const tags = value.toLowerCase().split(/[,\n]/).map(t => t.trim())
        .filter(t => /^[\p{L}\p{N}][\p{L}\p{N} '-]{1,47}$/u.test(t)).slice(0, 32);
    if (tags.length) history.unshift(new Set(tags));
    history.length = Math.min(30, history.length);
}

export const maxId = "PromptEnvy.Autocomplete.MaxSuggestions";
export const wordsId = "PromptEnvy.Autocomplete.NextWords";
export const spacesId = "PromptEnvy.Autocomplete.RemoveUnderscores";
export function formatTag(tag) {
    return app.ui.settings.getSettingValue(spacesId) ? tag.replaceAll("_", " ") : tag;
}

export function suggestionLimit() {
    const value = Number(app.ui.settings.getSettingValue(maxId));
    return Number.isFinite(value) && value > 0 ? Math.min(50, Math.max(1, Math.floor(value))) : 6;
}

export const communityByNode = new WeakMap();

export function activeCommunity(node, side, context) {
    const active = communityByNode.get(node);
    if (!active || side !== "positive") return;
    const rating = app.ui.settings.getSettingValue("PromptEnvy.Community.MaximumRating") || "PG";
    if (context.ambiguous || active.model !== context.model || active.rating !== rating) {
        communityByNode.delete(node);
        return;
    }
    return active;
}

export function editorSuggestions(node, side, used, upstream, context) {
    const history = [];
    learned(app, side, used, (tag, score, row) => history.push({...row, score}), upstream, context);
    const active = activeCommunity(node, side, context);
    const influence = key => Number(app.ui.settings.getSettingValue("PromptEnvy.Community." + key) ?? 50) / 100;
    const combined = blendSuggestions(history, active?.page.lab, used, upstream, influence("Overlap"), influence("Learned"));
    const weight = Number(app.ui.settings.getSettingValue("PromptEnvy.History.Personal") ?? 50) / 100;
    return blendSuggestions(combined, personalIndex(node, side), used, upstream, weight, weight, true);
}

export function recommendationModel(node, field) {
    const editor = field?.closest(".pe-editor");
    const active = editor?.querySelector('[data-action="broadcast"]')?.getAttribute("aria-checked") === "true";
    return modelContext(node, active ? editor.querySelector('[aria-label="Default family"]')?.value : "");
}

export function predict(node, side, text, end, manual, field) {
    const left = text.slice(0, end);
    const fragment = left.slice(Math.max(left.lastIndexOf(","), left.lastIndexOf("\n")) + 1).trimStart();
    if ((!manual && fragment.length < 2) || !/^[\p{L}\p{N}_ '-]*$/u.test(fragment)
        || (end < text.length && !/^[ \t]*(?:,|\n|$)/.test(text.slice(end)))) return;
    const query = normalize(fragment);
    const context = (left.slice(0, left.length - fragment.length) + text.slice(end)).toLowerCase();
    const used = new Set(context.split(/[,\n]/).map(t => normalize(t.trim())));
    const upstream = inputTags(node, side, text);
    const words = new Set([context, ...upstream].join(" ").match(/[\p{L}\p{N}]+/gu));
    const scores = new Map();
    function add(term, score) {
        if (term.startsWith(query) && term !== query && !used.has(term))
            scores.set(term, (scores.get(term) ?? 0) + score);
    }
    for (const [keys, ...terms] of vocabulary[side]) {
        const relevant = keys.split(" ").some(key => words.has(key));
        for (const term of terms) add(term, relevant ? 5 : 1);
    }
    for (const tags of historyByNode.get(node)?.[side] ?? []) {
        const related = Array.from(tags).some(tag => used.has(tag));
        for (const term of tags) add(term, related ? 8 : 2);
    }
    const reasons = new Map();
    if (personalIndex(node, side) || communityByNode.has(node) || app.ui.settings.getSettingValue("PromptEnvy.History.Learning")) {
        for (const row of editorSuggestions(node, side, used, upstream, recommendationModel(node, field))) {
            add(row.tag, row.score);
            if (scores.has(row.tag)) reasons.set(row.tag, row);
        }
    }
    const limit = suggestionLimit();
    const preferred = [];
    for (const {tag, key} of personalMatches(query)) {
        if (used.has(key)) continue;
        preferred.push(tag);
        scores.delete(key);
        if (preferred.length === limit) break;
    }
    const seen = new Set([...scores.keys(), ...preferred.map(normalize)]);
    for (const {tag, key} of matches(query)) {
        if (key === query || used.has(key) || seen.has(key)) continue;
        scores.set(tag, 1);
        seen.add(key);
        if (seen.size >= limit) break;
    }
    const terms = Array.from(scores.keys()).sort((a, b) => scores.get(b) - scores.get(a));
    if (preferred.length || terms.length) return {reasons, terms: preferred.concat(terms).slice(0, limit), start: end - fragment.length};
}

// Installed LoRAs whose Civitai version appears in the active collection.
export async function installedLoras(api, active, context, text) {
    const stats = active.page.lab.loras;
    const response = await api.fetchApi("/promptenvy/history", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action:"lora_versions", versions:stats.map(s => s.version)}),
    });
    if (!response.ok) throw Error();
    const files = await response.json();
    const used = text.replaceAll("\\", "/").toLowerCase();
    return stats.flatMap(stat => {
        const file = files[stat.version];
        if (!file || /[<>:{}|\r\n]/.test(file.name)) return [];
        const path = file.name.replaceAll("\\", "/");
        const check = familyCheck(file.base, active.page.model.base, context.family);
        if (used.includes(":" + path.toLowerCase() + ":") || check === "Potential mismatch") return [];
        return [{path, weight:stat.mean ?? 1, reason:check + " · " + stat.images + " images · " +
            (stat.mean == null ? "No weights · default 1" : "mean " + stat.mean + " from " + stat.recorded)}];
    });
}
