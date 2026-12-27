// Scan only the current brace expression, respecting nested calls and quoted tags.
export function scriptContext(text, end) {
    if (/^[ \t]*#/.test(text.slice(text.lastIndexOf("\n", end - 1) + 1, end))) return;
    const variable = text.slice(0, end).match(/\$\{(\w*)$/);
    if (variable) {
        const names = [...new Set(Array.from(text.slice(0, variable.index).matchAll(/\$\{([a-zA-Z_]\w*)\s*=/g), m => m[1]))];
        return {names, query:variable[1], start:variable.index + 2, end};
    }
    text = text.replace(/\$\{\w+\}/g, value => "_".repeat(value.length));
    const start = text.lastIndexOf("{", end - 1);
    if (start < 0 || text[start - 1] === "{" || end - start > 2049) return;
    const stack = [];
    let from = start + 1, quoted = false, chained = "";
    for (let i = from; i < end; i++) {
        const c = text[i];
        if (quoted && c === "\\") { i++; continue; }
        if (c === '"') { quoted = !quoted; continue; }
        if (quoted) continue;
        if ("}|".includes(c)) return;
        if (c === "(") {
            const name = chained + text.slice(from, i).trim();
            chained = "";
            if (!/^[\w.]+$/.test(name)) return;
            stack.push({name, begin:from, args: []});
            from = i + 1;
        } else if (c === ",") {
            if (!stack.length) return;
            stack.at(-1).args.push(text.slice(from, i).trim());
            from = i + 1;
        } else if (c === ")") {
            if (!stack.length) return;
            const prev = stack.pop();
            if (prev.name.startsWith("api.") && text[i+1] === "." && i+1 < end) {
                chained = prev.name.slice(0, prev.name.lastIndexOf(".") + 1);
                from = i + 2;
                i++;
                continue;
            }
            from = prev.begin;
            if (!stack.length) return;
        }
    }
    const query = text.slice(from, end).trimStart();
    if (!chained && !stack.length && !/^[a-zA-Z_]\w*(?:\.\w*)*$/.test(query)) return;
    return {call:stack.at(-1), query, start:end - query.length, end, chained};
}

export function scriptOptions(ctx, catalog, limit) {
    const {call, query} = ctx;
    if (ctx.names) {
        const options = ctx.names.filter(name => name.startsWith(query)).slice(0,limit)
            .map(name => ({label:name, value:name + "}"}));
        return options.length ? {hint:"Local variables", options} : null;
    }
    const functions = catalog.functions;
    if (ctx.chained) {
        const options = functions.filter(f => f.name.startsWith(ctx.chained) &&
            !f.name.slice(ctx.chained.length).includes(".") &&
            f.name.slice(ctx.chained.length).toLowerCase().startsWith(query.toLowerCase()))
            .slice(0,limit).map(f => ({label:f.name.split(".").at(-1) + "(" + f.params.join(", ") + ")",
                value:f.name.split(".").at(-1) + "(", next:true}));
        return {hint:ctx.chained.slice(0,-1), options};
    }
    const fn = functions.find(f => f.name === call?.name);
    if (call && !fn) return;
    const index = call?.args.length;
    const options = [];
    const add = (label, value, next = false) => options.push({label, value, next});
    const signature = f => f.name + "(" + f.params.join(", ") + ")";
    const active = fn?.params[index] ?? (fn?.params.at(-1)?.startsWith("...") ? fn.params.at(-1) : "close with )");
    const hint = fn ? signature(fn) + " · " + active + (fn.hint ? " · " + fn.hint : "") : "Functions";
    const lower = query.trim().toLowerCase();
    if (!call && lower.startsWith("api.")) {
        const parent = lower.slice(0, lower.lastIndexOf(".") + 1);
        const groups = new Set();
        for (const f of functions) {
            if (!f.name.toLowerCase().startsWith(lower)) continue;
            const dot = f.name.indexOf(".", parent.length);
            if (dot >= 0) groups.add(f.name.slice(0, dot + 1));
        }
        for (const group of groups) add(group, group, true);
        if (groups.size) return {hint:"API endpoints", options:options.slice(0,limit)};
    }
    if (fn?.name === "python.eval") return {hint, options};
    if (fn?.choices?.length && !index) {
        for (const choice of fn.choices) {
            if (choice.toLowerCase().includes(lower.replace(/^"/, ""))) add(choice, choice);
        }
        return {hint, options:options.slice(0,limit)};
    }
    const suggest = fn?.suggest ?? (fn?.name === "api.civitai.getRandomPrompt" ? "familyTags" : "");
    if (["familyTags", "family", "tags"].includes(suggest)) {
        const tagsOnly = suggest === "tags";
        if (!index && !tagsOnly) {
            for (const family of catalog.families)
                if (family.includes(lower)) add(family, family + (suggest === "family" ? ")" : ", "), true);
        } else {
            const terms = lower.replace(/^"|"$/g, "").split(/[\s_]+/);
            const used = new Set(call.args.slice(tagsOnly ? 0 : 1).map(t => t.toLowerCase().replaceAll("_", " ").replace(/^"|"$/g, "")));
            for (const [name,id] of Object.entries(catalog.tags)) {
                if (used.has(name) || used.has(String(id))) continue;
                if (!terms.every(term => name.includes(term) || String(id).includes(term))) continue;
                if (/[{}|]/.test(name)) add(name + " · " + id, String(id));
                else add(name + " · " + id, /^[\p{L}][\p{L}\p{N} -]*$/u.test(name) ? name : JSON.stringify(name));
                if (options.length >= limit) break;
            }
        }
    } else {
        const examples = ["rand.float", "rand.int"].includes(fn?.name) ? [[0, 1, 2], [1, 4, 10]] :
            fn?.name === "round" ? [[], [2, 0, 1, 3]] : [];
        for (const n of examples[index] || []) {
            if (String(n).startsWith(lower)) add(String(n), String(n) + (!index ? ", " : ""), !index);
        }
        for (const f of functions) {
            if (f.name.toLowerCase().startsWith(lower)) add(signature(f), f.name + "(", true);
        }
    }
    if (!call && !options.length) return;
    return {hint, options:options.slice(0,limit)};
}

let pendingCatalog, catalogUntil = 0;
export function scriptCatalog(api) {
    if (!pendingCatalog || Date.now() > catalogUntil) {
        catalogUntil = Date.now() + 60000;
        pendingCatalog = api.fetchApi("/promptenvy/scripts", {cache:"no-store"}).then(response => {
            if (!response.ok) throw Error("Script catalog unavailable");
            return response.json();
        }).catch(error => { pendingCatalog = null; throw error; });
    }
    return pendingCatalog;
}

// The last Civitai response a script received, for the debug window.
export async function lastResponse(api) {
    const response = await api.fetchApi("/promptenvy/api-debug", {method:"POST", cache:"no-store"});
    if (!response.ok) throw Error("Cannot read response. Check the ComfyUI server version.");
    return response.json();
}
