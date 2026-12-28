// A trained community embedding. Keep in step with _suggest() in embedding.py.
export class Embedding {
    constructor({id, name, family, base, tags, names, share, dimensions, loras, vectors}) {
        Object.assign(this, {id, name, family, base, tags, names, share, dimensions, loras});
        this.vectors = Int8Array.from(atob(vectors), char => char.charCodeAt(0));
        this.index = new Map(names.map((name, i) => [name, i]));
        this.words = names.map(name => name.split(" "));
    }

    cosine(i, direction) {
        let sum = 0;
        for (let d = 0, at = i * this.dimensions; d < this.dimensions; d++) sum += this.vectors[at + d] * direction[d];
        return sum / 127;
    }

    // A longer phrase says more than a word inside it that is nearly as close.
    closeness(i, direction) {
        return this.cosine(i, direction) + .05 * (this.words[i].length - 1);
    }

    direction(i) {
        return Array.from(this.vectors.subarray(i * this.dimensions, (i + 1) * this.dimensions), value => value / 127);
    }

    // Phrases that go with the known ones, best first, as {words, score, partner}.
    related(phrases, used) {
        const known = [...new Set(phrases)].map(name => this.index.get(name)).filter(i => i !== undefined);
        if (!known.length) return [];
        const direction = new Array(this.dimensions).fill(0);
        for (const i of known) this.direction(i).forEach((value, d) => { direction[d] -= value * Math.log(this.share[i]); });
        const length = Math.hypot(...direction) || 1;
        for (let d = 0; d < this.dimensions; d++) direction[d] /= length;
        // Common wording first, but a phrase says more than a word.
        const rows = [];
        for (let i = 0; i < this.names.length; i++) {
            const closeness = this.cosine(i, direction);
            if (closeness > 0 && !this.words[i].every(word => used.has(word)))
                rows.push({words:this.words[i], text:this.names[i], score:closeness * this.share[i] ** .4 * this.words[i].length, i});
        }
        rows.sort((a, b) => b.score - a.score);
        return rows.slice(0, 60).map(({i, ...row}) => {
            const vector = this.direction(i);
            const partner = known.reduce((a, b) => this.closeness(b, vector) > this.closeness(a, vector) ? b : a);
            return {...row, partner:this.names[partner]};
        });
    }

    // The closest phrases to one phrase, for exploring.
    neighbors(name, limit = 8) {
        const i = this.index.get(name), vector = this.direction(i);
        const used = new Set(this.words[i]), chosen = [];
        const rows = this.names.map((tag, other) => ({tag, words:this.words[other], cosine:this.cosine(other, vector), order:this.closeness(other, vector)}));
        for (const {tag, words, cosine} of rows.filter(row => row.cosine > .05).sort((a, b) => b.order - a.order)) {
            if (words.some(word => used.has(word))) continue;
            for (const word of words) used.add(word);
            if (chosen.push({tag, cosine}) === limit) break;
        }
        return chosen;
    }
}

export const offered = 6;
const compared = 8;

// How a prompt's suggestions change from only the history to the current balance.
export function compareBalance(personal, embedding, text, balance) {
    const before = personal.goesWith(text, offered).map(row => row.text.toLowerCase());
    const rows = personal.goesWith(text, offered, {embedding, balance});
    const names = rows.map(row => row.text.toLowerCase());
    const most = Math.max(...rows.map(row => row.score));
    return {
        rows:rows.map((row, i) => {
            const community = (row.community ?? 0) / most, was = before.indexOf(names[i]);
            return {text:row.text, partner:row.partner, community, yours:row.score / most - community,
                move:was < 0 ? "New" : was === i ? "" : "was #" + (was + 1)};
        }),
        dropped:before.filter(name => !names.includes(name)),
    };
}

// Where the community's wording and yours differ most, as shares of each one's prompts.
export function compareWording(personal, embedding) {
    const total = personal.texts.length;
    const rows = embedding.names.slice(0, 1000).map((name, i) => ({name, words:embedding.words[i], community:embedding.share[i],
        yours:total ? personal.owning(embedding.words[i]).size / total : 0}));
    const top = side => {
        const used = new Set(), chosen = [], gap = row => (side === "community" ? 1 : -1) * (row.community - row.yours) * Math.sqrt(row.words.length);
        for (const row of rows.filter(row => gap(row) > .005).sort((a, b) => gap(b) - gap(a))) {
            if (row.words.some(word => used.has(word))) continue;
            for (const word of row.words) used.add(word);
            if (chosen.push(row) === compared) break;
        }
        return chosen;
    };
    const common = rows.slice(0, 200);
    return {community:top("community"), yours:top("yours"), unused:common.filter(row => !row.yours).length / common.length};
}
