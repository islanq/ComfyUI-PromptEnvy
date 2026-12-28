// Saved wording preferences and the phrases they match. Keep DOM code in vocabulary.js and wording_review.js.
import { request } from "../history/history_store.js";

let wordingLoad;
const wordingPatterns = new Map();

export function loadWording(api) {
    return wordingLoad ??= vocabularyRequest(api, "list").catch(() => { wordingLoad = null; });
}

export function phraseMatches(text, side) {
    const pattern = wordingPatterns.get(side);
    if (!pattern) return [];
    const results = [];
    for (const match of text.matchAll(pattern.regex)) {
        if (!match[1]) continue;
        const key = match[1].toLowerCase().replace(/[ _]+/g, " ");
        for (const rule of pattern.rules.get(key) ?? []) {
            results.push({...rule, start:match.index, end:match.index + match[0].length});
        }
    }
    return results;
}

function setWordingRules(rows) {
    wordingPatterns.clear();
    for (const side of ["positive", "negative"]) {
        const rules = new Map();
        for (const row of rows) {
            if (row.side !== side || row.kind === "hide") continue;
            const key = row.source.toLowerCase().replace(/[ _]+/g," ");
            if (!rules.has(key)) rules.set(key, []);
            rules.get(key).push(row);
        }
        if (!rules.size) continue;
        const phrases = [...rules.keys()].sort((a,b) => b.length-a.length)
            .map(key => key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(" ", "[ _]+")).join("|");
        const reserved = String.raw`^\s*#.*|<[^>\n]*(?:>|$)|__[^\n]*?__|\{[^}\n]*\}|\([^()\n]*\)|\[[^\]\n]*\]`;
        const regex = new RegExp(reserved + "|(?<![\\p{L}\\p{M}\\p{N}_])(" + phrases + ")(?![\\p{L}\\p{M}\\p{N}_])", "gimu");
        wordingPatterns.set(side, {regex, rules});
    }
    document.dispatchEvent(new Event("promptenvy-wording"));
}

export async function vocabularyRequest(api, operation, rules) {
    const result = await request(api, "POST", {action:"wording", operation, rules});
    if (Array.isArray(result.rules)) setWordingRules(result.rules);
    return result;
}
