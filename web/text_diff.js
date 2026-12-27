// Compare prompt text word by word. Keep DOM code in recipes.js.
const words = /[+-]?\d*\.?\d+(?![\p{L}\p{N}_.])|[\p{L}\p{N}_'’-]+|\s+|./gu;

// Runs of [kind, text] that turn before into after, where kind is "same", "cut" or "new".
export function changes(before, after) {
    const a = before.match(words) ?? [], b = after.match(words) ?? [];
    let start = 0, endA = a.length, endB = b.length;
    while (start < endA && start < endB && a[start] === b[start]) start++;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }

    const runs = [];
    function push(kind, text) {
        if (!text) return;
        if (runs.at(-1)?.[0] === kind) runs.at(-1)[1] += text;
        else runs.push([kind, text]);
    }
    push("same", a.slice(0, start).join(""));
    const rows = endA - start, columns = endB - start, width = columns + 1;
    // Very long rewrites count as one change, which keeps typing responsive.
    if (rows * columns > 4e6) {
        push("cut", a.slice(start, endA).join(""));
        push("new", b.slice(start, endB).join(""));
    } else {
        // Longest common run of words from each pair of positions to the end.
        const common = new Uint16Array((rows + 1) * width);
        for (let i = rows - 1; i >= 0; i--) for (let j = columns - 1; j >= 0; j--) {
            common[i * width + j] = a[start + i] === b[start + j] ? common[(i + 1) * width + j + 1] + 1 :
                Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
        }
        let i = 0, j = 0, cut = "", added = "";
        function flush() {
            push("cut", cut);
            push("new", added);
            cut = added = "";
        }
        while (i < rows || j < columns) {
            const word = a[start + i];
            if (i < rows && j < columns && word === b[start + j]) {
                // A space between two replaced words reads better as part of one change.
                const joins = cut && added && !word.trim() && i + 1 < rows && j + 1 < columns && a[start + i + 1] !== b[start + j + 1];
                if (joins) { cut += word; added += word; }
                else { flush(); push("same", word); }
                i++; j++;
            } else if (j === columns || i < rows && common[(i + 1) * width + j] >= common[i * width + j + 1]) cut += a[start + i++];
            else added += b[start + j++];
        }
        flush();
    }
    push("same", a.slice(endA).join(""));
    return runs;
}

// Number of separate edits. A replaced word counts once.
export function countChanges(runs) {
    return runs.filter(([kind], i) => kind !== "same" && (kind === "cut" || runs[i - 1]?.[0] !== "cut")).length;
}

// The last text as runs of [step, text], where step is the 1-based step that wrote that part and 0 is the original.
export function credits(values) {
    let owners = new Array(values[0].length).fill(0);
    for (let step = 1; step < values.length; step++) {
        if (values[step] === values[step - 1]) continue;
        const next = [];
        let at = 0;
        for (const [kind, text] of changes(values[step - 1], values[step])) {
            for (let i = 0; i < text.length; i++) {
                if (kind !== "cut") next.push(kind === "new" ? step : owners[at + i]);
            }
            if (kind !== "new") at += text.length;
        }
        owners = next;
    }
    const text = values.at(-1), runs = [];
    for (let start = 0, i = 1; i <= text.length; i++) {
        if (i < text.length && owners[i] === owners[start]) continue;
        runs.push([owners[start], text.slice(start, i)]);
        start = i;
    }
    return runs;
}
