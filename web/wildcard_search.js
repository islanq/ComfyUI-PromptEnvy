export function wildcardMatches(names, query, limit = Infinity) {
    const terms = query.trim().replace(/^__|__$/g, "").toLowerCase().split(/\s+/).filter(Boolean);
    const matches = [];
    for (const name of names) {
        const path = name.toLowerCase();
        if (terms.every(term => path.includes(term))) matches.push(name);
        if (matches.length >= limit) break;
    }
    return matches;
}

export function wildcardAt(text, cursor) {
    // Scan complete pairs first so a closing delimiter never starts a second query.
    const tokens = /__([\p{L}\p{N}_./ \t-]*?)__/gu;
    let start = 0;
    for (const match of text.matchAll(tokens)) {
        const stop = match.index + match[0].length;
        if (cursor < match.index + 2) break;
        if (cursor <= stop) {
            if (cursor === stop && !/[ \t]/.test(match[1])) return null;
            return {start: match.index, stop, query: match[1]};
        }
        start = stop;
    }
    const partial = text.slice(start, cursor).match(/__([\p{L}\p{N}_./ \t-]*)$/u);
    return partial && {start: cursor - partial[0].length, stop: cursor, query: partial[1]};
}
