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
        const rows = [];
        for (let i = 0; i < this.names.length; i++) {
            const closeness = this.cosine(i, direction);
            if (closeness > 0 && !this.words[i].every(word => used.has(word)))
                rows.push({words:this.words[i], text:this.names[i], score:closeness * Math.sqrt(this.share[i] * this.words[i].length), i});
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
