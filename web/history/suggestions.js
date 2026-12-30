// Tag suggestions from history, Community collections and the dictionaries. Keep DOM code in autocomplete.js and suggestions_panel.js.
import { app } from "../../../scripts/app.js";
import { activeEmbedding, balance } from "../community/community_store.js";
import { matches, normalize, personalMatches } from "../editor/dictionary.js";
import { learned, personalIndex } from "./history_store.js";
import { wordingFor } from "./predictions.js";
import { blendSuggestions, familyCheck, inputTags } from "./recommendations.js";
import { postJSON } from "../shared/requests.js";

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

export function editorSuggestions(node, side, used, upstream, context) {
    const embedding = activeEmbedding(side, context.family);
    // Either end of the balance silences the other side. The middle keeps both at full strength.
    const yours = embedding ? Math.min(1, 2 - 2 * balance()) : 1, theirs = Math.min(1, 2 * balance());
    const history = [];
    if (yours) learned(app, side, used, (tag, score, row) => history.push({...row, score:score * yours}), upstream, context);
    const weight = yours * Number(app.ui.settings.getSettingValue("PromptEnvy.History.Personal") ?? 50) / 100;
    const rows = blendSuggestions(history, personalIndex(node, side), used, upstream, weight);
    if (!embedding || !theirs) return rows;
    const left = [...used, ...upstream].join(", ");
    const merged = new Map(rows.map(row => [row.tag, row]));
    const found = wordingFor(embedding, left);
    for (const {text, score, partner} of found) {
        if (used.has(text)) continue;
        const row = merged.get(text) || {tag:text, score:0};
        merged.set(text, {...row, score:row.score + 12 * theirs * score / found[0].score,
            sources:{...row.sources, Community:{evidence:"with " + partner}}});
    }
    return [...merged.values()].sort((a, b) => b.score - a.score);
}

// getContext returns the model the prompt is for. It is only called when learned tags are in use.
export function predict(node, side, text, end, manual, getContext) {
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
    if (personalIndex(node, side) || activeEmbedding(side) || app.ui.settings.getSettingValue("PromptEnvy.History.Learning")) {
        for (const row of editorSuggestions(node, side, used, upstream, getContext())) {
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
    if (preferred.length || terms.length) return {reasons, terms: preferred.concat(terms).slice(0, limit),
        personal: preferred.length, start: end - fragment.length};
}

// The menu's rows in order, as {tag} or next words. Personal dictionary entries, wording from your prompts, other tags,
// then words only one prompt used. Tags keep a third of the list. The phrase follows the words because it is right less often.
export function shareMenu({terms = [], personal = 0} = {}, {words = [], phrase} = {}, limit = suggestionLimit()) {
    const mine = terms.slice(0, personal), taken = new Set(mine.map(normalize));
    const fresh = row => row && !taken.has(normalize(row.text));
    const yours = [...words.filter(row => row.partner || row.prompts > 1), phrase].filter(fresh);
    for (const row of yours) taken.add(normalize(row.text));
    const tags = terms.slice(personal).filter(tag => !taken.has(normalize(tag)));
    for (const tag of tags) taken.add(normalize(tag));
    const guesses = words.filter(row => !yours.includes(row) && fresh(row));

    const least = yours.length && !personal ? Math.floor(limit / 3) : Math.ceil(limit / 2);
    const shown = Math.min(mine.length + tags.length, Math.max(least, limit - yours.length - guesses.length));
    const room = limit - shown;
    // The phrase needs a word before it.
    const top = yours.length > room ? [...yours.slice(0, Math.max(1, room - 1)), yours.at(-1)].slice(0, room) : yours;
    const rows = list => list.map(tag => ({tag}));
    return [...rows(mine.slice(0, shown)), ...top, ...rows(tags.slice(0, Math.max(0, shown - mine.length))),
        ...guesses.slice(0, room - top.length)];
}

// Installed LoRAs whose Civitai version appears in the collection behind the embedding.
export async function installedLoras(api, embedding, context, text) {
    const stats = embedding.loras;
    const response = await postJSON(api, "/promptenvy/history", {action:"lora_versions", versions:stats.map(s => s.version)});
    if (!response.ok) throw Error();
    const files = await response.json();
    const used = text.replaceAll("\\", "/").toLowerCase();
    return stats.flatMap(stat => {
        const file = files[stat.version];
        if (!file || /[<>:{}|\r\n]/.test(file.name)) return [];
        const path = file.name.replaceAll("\\", "/");
        const check = familyCheck(file.base, embedding.base, context.family);
        if (used.includes(":" + path.toLowerCase() + ":") || check === "Potential mismatch") return [];
        return [{path, weight:stat.mean ?? 1, reason:check + " · " + stat.images + " images · " +
            (stat.mean == null ? "No weights · default 1" : "mean " + stat.mean + " from " + stat.recorded)}];
    });
}
