// Cleanup recipes and bundles saved in this browser. Keep DOM code in recipes.js, recipe_chain.js and pre_preview.js.
import { postJSON, readReply } from "../shared/requests.js";

export const operations = {
    spacing: ["Normalize spacing"],
    template_spacing: ["Trim and normalize spaces · keep line breaks"],
    dedupe: ["Remove duplicate tags"],
    weights: ["Normalize weights", "Target weight (blank keeps existing values)"],
    clamp: ["Clamp weights", "Minimum", "Maximum"],
    ban: ["Remove tags", "Tags to remove (comma-separated)", "Always keep (comma-separated)"],
    replace: ["Find and replace", "Find", "Replace with"],
    regex: ["Regex replacement", "Pattern", "Replacement"],
    order: ["Order tag groups", "One group per line, comma-separated"],
    underscores: ["Underscores to spaces"],
    comments: ["Remove # comment lines"],
};

export function decodeRecipe(raw) {
    const value = JSON.parse(raw);
    for (const side of ["positive", "negative"]) {
        if (!Array.isArray(value?.[side]) || value[side].length > 24 ||
            value[side].some(s => !s || !Object.hasOwn(operations, s.type) ||
                typeof (s.enabled ?? true) !== "boolean" || typeof (s.a ?? "") !== "string" ||
                typeof (s.b ?? "") !== "string")) throw new Error("Invalid recipe steps");
    }
    return {positive: value.positive, negative: value.negative};
}

export const storageKey = "PromptEnvy.recipes.v1";

export function flattenRecipe(entry) {
    return entry.parts ? entry.parts.flatMap(part => part.enabled === false ? [] : part.steps) : entry.steps;
}

export function recipeEntries(raw, title) {
    const value = JSON.parse(raw);
    if (value.positive && value.negative) {
        const {positive, negative} = decodeRecipe(raw);
        if (JSON.stringify(positive) === JSON.stringify(negative)) return [[title, {steps:positive}]];
        return [[title + " · Positive", {steps:positive}], [title + " · Negative", {steps:negative}]];
    }
    const parts = value.parts ?? [{steps:value.steps}];
    if (!Array.isArray(parts) || parts.length > 24) throw new Error("Invalid bundle");
    for (const part of parts) {
        if (value.parts && (typeof part.name !== "string" || typeof (part.enabled ?? true) !== "boolean"))
            throw new Error("Invalid bundle member");
        decodeRecipe(JSON.stringify({positive:part.steps, negative:[]}));
    }
    if (flattenRecipe(value).length > 24) throw new Error("Maximum 24 active steps per bundle");
    return [[title, value.parts ? {parts} : {steps:value.steps}]];
}

export function readRecipes() {
    const result = new Map();
    for (const [name, raw] of JSON.parse(localStorage.getItem(storageKey) || "[]")) {
        for (const [title, entry] of recipeEntries(raw, name)) {
            let label = title;
            while (result.has(label)) label += " copy";
            result.set(label, JSON.stringify(entry));
        }
    }
    return result;
}

export function writeRecipes(catalog, renamed = null) {
    localStorage.setItem(storageKey, JSON.stringify([...catalog]));
    document.dispatchEvent(new CustomEvent("promptenvy-recipes", {detail:renamed}));
}

export function recipeLabel(title, entry) {
    return (entry.parts ? "Bundle · " : "Recipe · ") + title;
}

// Rename a saved item, including where bundles use it.
export function renameRecipe(catalog, old, title) {
    const renamesPart = !JSON.parse(catalog.get(old)).parts;
    return new Map([...catalog].map(([key, raw]) => {
        const entry = JSON.parse(raw);
        if (renamesPart) for (const part of entry.parts ?? []) if (part.name === old) part.name = title;
        return [key === old ? title : key, JSON.stringify(entry)];
    }));
}

// The steps a chain of recipes runs, leaving out paused ones.
export const chainSteps = chain => chain.flatMap(item => item.paused ? [] : item.steps);

// Why a prompt's chain can't be used, or an empty string. plan holds the steps for both prompts.
export function chainProblem(chain, plan) {
    return chain.flatMap(item => item.steps).length > 24 || JSON.stringify(plan).length > 65536
        ? "Chain unchanged. Use up to 24 steps per prompt (including paused items) and 64 KiB total." : "";
}

// Why a draft can't be saved or run, or an empty string.
export function recipeProblem(draft) {
    if (new Blob([JSON.stringify(draft)]).size > 65536) return "Recipe exceeds 64 KiB. Remove steps or shorten the rules.";
    if (flattenRecipe(draft).length > 24) return "Limit exceeded. Use at most 24 enabled recipe steps in total.";
    return "";
}

export async function cleanBeforePreview(api, text, plan, dryRun = false, signal = AbortSignal.timeout(10000)) {
    return readReply(await postJSON(api, "/promptenvy/pre-preview", {
        positive:text.positive ?? "", negative:text.negative ?? "", recipe:JSON.stringify(plan), dryRun,
    }, {signal}), "Could not run pre-preview cleanup.");
}

// Show the prompt before and after each step without changing it.
export async function dryRunRecipe(api, sample, side, steps, prePreview) {
    const pair = await sample();
    const plan = {positive:[], negative:[], [side]:steps};
    if (prePreview) return cleanBeforePreview(api, pair, plan, true);
    return readReply(await postJSON(api, "/promptenvy/resolve",
        {...pair, cleanup:true, dryRun:true, recipe:JSON.stringify(plan)}), "Dry run failed");
}
