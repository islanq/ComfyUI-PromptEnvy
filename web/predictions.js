// Next words and phrases learned from earlier prompts. Keep DOM code in autocomplete.js.
const word = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
// Code, comments, LoRA tags, wildcards, macros and weights teach nothing and break a phrase.
const syntax = /```[\s\S]*?(?:```|(?![\s\S]))|^[ \t]*#.*$|\{\w+\.[\w.]+\([^\n]*?\)[ \t]*\}|<[^<>]*>|__\S+?__|\{\{[^{}]*\}\}|\$\{[^{}]*\}|:\s*[+-]?[\d.]+(?=\s*\))/gm;
const common = new Set(("a an and are as at be but by for from had has have he her his if in into is it its of on or over " +
    "she so than that the their them then there these they this to under up was were which while who with within").split(" "));
const depth = 5, longest = 8, recent = 4000, neighbors = 80;
// The caret is inside a tag, macro, expression or unfinished word.
const unfinished = /\{\w+\.[\w.]*(?:\([^\n}]*)?$|(?:\{\{|\$\{|<)[^{}<>]*$|[-'’]$/;

// Lowercase words with their place in the text. "," and "." stand for the punctuation between them.
function read(text) {
    text = text.replace(syntax, match => "|".repeat(match.length));
    const tokens = [];
    let end = 0;
    function gap(until) {
        const between = text.slice(end, until);
        if (/^[ \t_]*$|^[/.]$/.test(between)) return;
        tokens.push({key:/^[ \t]*[,;][ \t]*$/.test(between) ? "," : ".", start:end, end:until});
    }
    for (const match of text.matchAll(word)) {
        gap(match.index);
        end = match.index + match[0].length;
        tokens.push({key:match[0].toLowerCase(), start:match.index, end});
    }
    gap(text.length);
    return tokens;
}

// Runs of one to three words that start and end with a telling one.
function phrases(keys) {
    const found = [];
    for (let at = 0; at < keys.length; at++) {
        for (let size = 1; size <= 3; size++) {
            const words = keys.slice(at, at + size), last = words.at(-1);
            if (words.length < size || last === "," || last === "." || common.has(words[0])) break;
            if (!common.has(last) && !words.every(word => /^\d+$/.test(word))) found.push({words, at});
        }
    }
    return found;
}

// What an embedding offers for a prompt.
export function wordingFor(embedding, left) {
    const keys = read(left).map(token => token.key);
    return embedding.related(phrases(keys).map(({words}) => words.join(" ")), new Set([...keys, ...common]));
}

// The first rows that share no word.
function distinct(rows, limit) {
    const chosen = [], used = new Set();
    for (const row of rows) {
        const words = row.text.toLowerCase().split(" ");
        if (chosen.length === limit) break;
        if (words.some(word => used.has(word))) continue;
        for (const word of words) used.add(word);
        chosen.push(row);
    }
    return chosen;
}

export class Predictions {
    texts = [];
    seen = new Set();
    keys = [];
    owners = [];
    starts = [];
    ends = [];
    places = new Map();
    first = [];

    // Learn one prompt. Repeats of the same text teach nothing new.
    add(text) {
        if (!text?.trim() || this.seen.has(text)) return;
        this.seen.add(text);
        const owner = this.texts.push(text) - 1;
        const edge = {key:".", start:0, end:0};
        this.first.push(this.keys.length);
        for (const {key, start, end} of [edge, ...read(text), edge]) {
            if (!this.places.has(key)) this.places.set(key, []);
            this.places.get(key).push(this.keys.length);
            this.keys.push(key);
            this.owners.push(owner);
            this.starts.push(start);
            this.ends.push(end);
        }
    }

    // Words and phrases that could follow the text before the caret, best first. start is where they are inserted.
    // One phrase follows the words: exact phrases are right less often, so they must not crowd out better words.
    // Without a partly typed word, only words seen after the same words in several prompts are offered unless eager is set.
    predict(left, limit = 6, eager = false) {
        if (unfinished.test(left)) return;
        const tokens = [{key:"."}, ...read(left)];
        const fragment = /[\p{L}\p{N}]$/u.test(left) ? tokens.pop() : null;
        const before = tokens.slice(-depth).map(token => token.key).reverse();
        const {keys} = this;
        const fits = key => key !== "," && key !== "." && (!fragment || key.startsWith(fragment.key));

        // Earlier uses of the last word, grouped by how many of the words before it also match.
        // Copies of one prompt count once, because evidence is the number of different words leading in.
        const levels = before.map(() => ({total:0, next:new Map()}));
        for (const place of (this.places.get(before[0]) ?? []).slice(-recent)) {
            const next = keys[place + 1];
            if (next === undefined) continue;
            for (let level = 0; level < before.length && keys[place - level] === before[level]; level++) {
                const {next:found} = levels[level];
                if (!found.has(next)) found.set(next, {leads:new Set(), places:[]});
                const row = found.get(next);
                if (!row.leads.has(keys[place - level - 1])) {
                    row.leads.add(keys[place - level - 1]);
                    levels[level].total++;
                }
                row.places.push(place + 1);
            }
        }
        const candidates = new Map();
        let scale = 1;
        for (let level = before.length - 1; level >= 0; level--) {
            const {total, next} = levels[level];
            if (!total) continue;
            for (const [key, {leads, places}] of next) {
                if (!fits(key)) continue;
                const row = candidates.get(key) ?? {key, score:0, places};
                row.score += scale * leads.size / total;
                // Use the closest match that more than one prompt agrees on.
                if (this.prompts(row.places) < 2) row.places = places;
                row.sure ||= level > 0 && this.prompts(places) > 1;
                candidates.set(key, row);
            }
            scale *= .4;
        }
        if (fragment?.key.length > 1) for (const [key, places] of this.places) {
            if (!fits(key)) continue;
            const row = candidates.get(key) ?? {key, score:0, places};
            row.score += scale * places.length / keys.length;
            candidates.set(key, row);
        }

        const typed = fragment ? left.slice(fragment.start) : "";
        const option = ({places, size = 1}) => {
            const last = places.at(-1);
            const text = this.texts[this.owners[last]].slice(this.starts[last], this.ends[last + size - 1]).replace(/[ \t]+/g, " ");
            return {text:typed + text.slice(typed.length), prompts:this.prompts(places)};
        };
        const best = [...candidates.values()].filter(row => row.key !== fragment?.key && (fragment || eager || row.sure))
            .sort((a, b) => b.score - a.score).slice(0, limit);
        if (!best.length) return;
        const phrase = best.map(row => this.extend(row.places)).find(found => found.size > 1);
        const words = best.slice(0, phrase ? Math.max(1, limit - 1) : limit).map(option);
        return {words, phrase:phrase && limit > 1 ? option(phrase) : undefined, start:fragment?.start ?? left.length};
    }

    // Next words, plus wording that goes with the rest of the prompt when a new part starts.
    // community is an optional {embedding, balance}, from 0 for only this history to 1 for only the embedding.
    suggest(left, limit = 6, eager = false, community = undefined) {
        const next = this.predict(left, limit, eager);
        if (!/(?:[,.;]\s+|\n\s*)$/.test(left) || unfinished.test(left)) return next;
        // Next words only ever come from this history, so a full community balance drops them here.
        const own = community?.balance === 1 ? undefined : next;
        const words = own?.words.slice(0, 2) ?? [];
        const offered = new Set([...words, own?.phrase].map(row => row?.text.toLowerCase()));
        words.push(...this.goesWith(left, limit, community).filter(row => !offered.has(row.text.toLowerCase())));
        return words.length ? {words:words.slice(0, limit), phrase:own?.phrase, start:left.length} : own;
    }

    goesWith(left, limit, community) {
        if (!community?.balance) return this.related(left, limit);
        // Dividing by the place in each source's own list shares the suggestions out by the balance,
        // where comparing scores would let one source take every place.
        const rows = new Map();
        for (const [source, weight, found] of [["yours", 1 - community.balance, this.related(left, limit)],
            ["community", community.balance, distinct(wordingFor(community.embedding, left), limit)]]) {
            found.forEach((row, i) => {
                const key = row.text.toLowerCase(), old = rows.get(key), score = weight / (i + 1);
                if (score) rows.set(key, {...row, ...old, score:score + (old?.score ?? 0), source:old ? "both" : source, [source]:score});
            });
        }
        return distinct([...rows.values()].sort((a, b) => b.score - a.score), limit);
    }

    // Wording for a new part of the prompt, from the earlier prompts sharing the most unusual words and phrases with it.
    related(left, limit = 6) {
        const total = this.texts.length, weights = new Map(), context = new Map();
        for (const {words} of phrases(read(left).map(token => token.key))) {
            const owners = this.owning(words);
            if (owners.size < 3) continue;
            context.set(words.join(" "), owners);
            // Wording in every prompt still counts a little.
            const rarity = Math.log((total + 1) / owners.size);
            for (const owner of owners) weights.set(owner, (weights.get(owner) ?? 0) + rarity);
        }
        const used = new Set(read(left).map(token => token.key));
        const nearest = [...weights].sort((a, b) => b[1] - a[1]).slice(0, neighbors);
        const sum = nearest.reduce((all, [, weight]) => all + weight ** 2, 0);
        const found = new Map();
        for (const [owner, weight] of nearest) {
            const start = this.first[owner], seen = new Set();
            for (const {words, at} of phrases(this.keys.slice(start, this.first[owner + 1]))) {
                const text = words.join(" ");
                if (seen.has(text) || words.every(word => used.has(word) || common.has(word))) continue;
                seen.add(text);
                const row = found.get(text) ?? {words, score:0, places:[]};
                row.score += weight ** 2 / sum;
                row.places.push(start + at);
                found.set(text, row);
            }
        }
        // Wording that is common everywhere says little about this prompt, so half its usual share is taken off.
        const rows = [...found.values()].filter(row => row.places.length > 2).sort((a, b) => b.score - a.score).slice(0, 300);
        for (const row of rows) row.score = (row.score - .5 * this.owning(row.words).size / total) * row.words.length ** .5;
        const chosen = [];
        for (const row of rows.sort((a, b) => b.score - a.score)) {
            if (chosen.length === limit || row.score <= 0) break;
            if (!chosen.some(other => other.words.some(word => row.words.includes(word)))) chosen.push(row);
        }
        return chosen.map(({words, places, score}) => {
            const [place] = places, users = this.owning(words);
            // Name the wording already in the prompt that this appears with more than usual.
            const lift = owners => [...users].filter(owner => owners.has(owner)).length / users.size - owners.size / total;
            const [partner] = [...context].map(([text, owners]) => [text, lift(owners)])
                .reduce((a, b) => b[1] > a[1] || b[1] === a[1] && b[0].length > a[0].length ? b : a);
            return {text:this.texts[this.owners[place]].slice(this.starts[place], this.ends[place + words.length - 1]).replace(/[ \t]+/g, " "), partner, score};
        });
    }

    // The earlier prompts containing these words in a row.
    owning(words) {
        const found = new Set();
        for (const place of this.places.get(words[0]) ?? [])
            if (words.every((word, i) => this.keys[place + i] === word)) found.add(this.owners[place]);
        return found;
    }

    prompts(places) {
        return new Set(places.map(place => this.owners[place])).size;
    }

    // Keep adding words while most earlier uses agree on the next one.
    extend(places) {
        let best = {places, size:1};
        for (let size = 1; size < longest; size++) {
            const next = new Map();
            for (const place of places) {
                const key = this.keys[place + size];
                if (!next.has(key)) next.set(key, []);
                next.get(key).push(place);
            }
            const [key, agreed] = [...next].reduce((a, b) => b[1].length > a[1].length ? b : a);
            if (key === "," || key === "." || agreed.length < places.length * .6 || this.prompts(agreed) < 2) break;
            places = agreed;
            if (!common.has(key)) best = {places, size:size + 1};
        }
        return best;
    }
}

// How often the right word is offered after two typed letters, for the newest prompts, as more earlier prompts are learned.
export async function progress(texts, steps = 5) {
    const kept = Math.floor(texts.length * .9);
    if (texts.length < 20) return [];
    const spots = texts.slice(kept).flatMap(text => [...text.replace(syntax, match => "|".repeat(match.length)).matchAll(word)]
        .slice(3).filter(match => match[0].length > 3).map(match => [text.slice(0, match.index + 2), match[0].toLowerCase()]));
    const sample = spots.filter((_, i) => i % Math.ceil(spots.length / 200) === 0);
    const learned = new Predictions(), rows = [];
    let next = 0;
    for (let step = 1; step <= steps; step++) {
        for (const end = Math.round(kept * step / steps); next < end; next++) learned.add(texts[next]);
        const right = sample.filter(([left, answer]) => learned.predict(left)?.words.some(word => word.text.toLowerCase() === answer)).length;
        rows.push({prompts:learned.texts.length, words:learned.places.size - 1 - learned.places.has(","), right:right / (sample.length || 1)});
        // Let the page draw between steps.
        await new Promise(resolve => setTimeout(resolve));
    }
    return rows;
}
