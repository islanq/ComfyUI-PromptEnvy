// Keep family hints separate from proof that a particular file will load.
export function modelFamily(value) {
    const text = String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ");
    const patterns = [
        [/\bkrea ?2/, "Krea2"], [/\bmoss\b/, "MOSS"], [/\bflux ?2/, "Flux 2"],
        [/\bflux ?1\b/, "Flux 1"], [/\bflux\b/, "Flux"], [/\bqwen ?image/, "Qwen Image"],
        [/\billustrious/, "Illustrious"], [/\bpony\b/, "Pony"],
        [/\b(?:sd ?xl|stable diffusion xl)/, "SDXL"],
        [/\b(?:sd ?1[ .]?5|stable diffusion v1|sd v1)/, "SD 1.x"],
        [/\b(?:sd ?3|stable diffusion 3)/, "SD 3"], [/\bz ?image/, "Z-Image"],
    ];
    return patterns.find(([pattern]) => pattern.test(text))?.[1] || "";
}

export function familyCheck(base, partner, target) {
    const a = modelFamily(base), b = modelFamily(partner);
    const known = [a, b, target].filter(Boolean);
    const specific = known.filter(name => name !== "Flux");
    if (new Set(specific).size > 1 || (known.includes("Flux") && specific.some(name => !name.startsWith("Flux "))))
        return "Potential mismatch";
    if (!a || !b || a !== b || (target && target !== a) || a === "Flux") return "Unverified";
    return target ? "Family match" : "Pair matches · target unknown";
}

const modelKey = value => value.replaceAll("\\", "/").toLowerCase();
const promptWidget = (n, key) => n?.widgets?.find(w => w.name === key)?.value;
function parentAt(n, key) {
    const slot = n?.inputs?.findIndex(input => input.name === key);
    return slot >= 0 && n.inputs[slot].link != null ? n.getInputNode?.(slot) : null;
}

// Follow actual output links to sampler model inputs. Ignore disconnected loaders.
export function modelContext(node, override = "") {
    const visited = new Set(), queue = [node], models = new Set();
    for (let i = 0; i < queue.length && visited.size < 128; i++) {
        const n = queue[i];
        if (!n || visited.has(n) || n.mode === 2) continue;
        visited.add(n);
        if (n !== node && /sampler|guider/i.test(n.comfyClass || n.type || "")) {
            let loader = parentAt(n, "model");
            for (let depth = 0; loader && depth < 16; depth++) {
                for (const key of ["ckpt_name", "unet_name"]) {
                    const name = promptWidget(loader, key);
                    if (typeof name === "string" && name && !parentAt(loader, key)) models.add(modelKey(name));
                }
                loader = parentAt(loader, "model") || parentAt(loader, "adapter");
            }
            continue;
        }
        n.outputs?.forEach((output, slot) => {
            if (output.links?.length && queue.length < 256)
                queue.push(...(n.getOutputNodes?.(slot) || []).slice(0, 256 - queue.length));
        });
    }
    const model = models.size === 1 ? [...models][0] : "";
    const label = override || (promptWidget(node, "broadcast") ? node.properties?.promptEnvyFamily : "");
    return {model, family:modelFamily(label || model), label, ambiguous:models.size > 1};
}

export function inputTags(node, side, text) {
    const tags = new Set();
    function collect(source) {
        const value = ["text","value","string"].map(key => promptWidget(source, key))
            .find(v => typeof v === "string");
        if (!value) return;
        for (const tag of value.slice(0,4096).split(/[,\n]/)) {
            const key = tag.trim().toLowerCase().replaceAll("_", " ");
            if (key && key.length <= 96) tags.add(key);
        }
    }
    for (const key of ["caption", "input_1"]) {
        if (text.includes("{{" + key + "}}")) collect(parentAt(node, key));
    }
    let binding = parentAt(node, "inputs");
    for (let i = 0; binding?.comfyClass === "PromptEnvyInput" && i < 64; i++) {
        const target = promptWidget(binding, "target");
        if ((target === side || target === "both") && (promptWidget(binding, "mode") !== "replace" ||
            text.includes("{{" + promptWidget(binding, "name") + "}}"))) collect(parentAt(binding, "text"));
        binding = parentAt(binding, "inputs");
    }
    return tags;
}

export function rankContext(entries, side, used, upstream, context) {
    const results = new Map();
    for (const entry of entries) {
        const tags = [...entry[side]];
        const shared = tags.find(t => used.has(t));
        const linked = tags.find(t => upstream.has(t));
        const models = (entry.models || []).map(modelKey);
        const exact = context.model && models.includes(context.model);
        const families = models.map(modelFamily).filter(Boolean);
        const related = context.family && families.includes(context.family);
        if (!exact && context.family && families.length && !related) continue;
        const score = entry.boost * (2 + (shared ? 4 : 0) + (linked ? 4 : 0) + (exact ? 6 : related ? 3 : 0));
        for (const tag of tags) {
            if (used.has(tag) || upstream.has(tag)) continue;
            const row = results.get(tag) || {tag, score:0, uses:0, liked:0, models:0, families:0};
            row.score += score;
            row.uses++;
            if (entry.boost > 1) row.liked++;
            if (exact) row.models++;
            else if (related) row.families++;
            row.shared ||= shared;
            row.linked ||= linked;
            results.set(tag, row);
        }
    }
    return [...results.values()].sort((a,b) => b.score - a.score);
}

export function explainSuggestion(row) {
    if (row.sources) {
        const {sources, ...rest} = row;
        return [row.uses && "History · " + explainSuggestion(rest),
            ...Object.entries(sources).map(([name, item]) => name + " " + item.evidence)].filter(Boolean).join(" · ");
    }
    return [row.uses + (row.uses === 1 ? " run" : " runs"), row.liked + " liked",
        row.models && row.models + " same model", row.families && row.families + " same family",
        row.shared && "with " + row.shared, row.linked && "input · " + row.linked].filter(Boolean).join(" · ");
}

// Keep the strongest matching context per source so long prompts do not dominate.
export function blendSuggestions(history, lab, used, upstream, overlap, learnedWeight, personal = false) {
    if (!lab || (!overlap && !learnedWeight)) return history;
    const rows = new Map(history.map(row => [row.tag, row.sources ? {...row, sources:{...row.sources}} : {...row}]));
    const seeds = new Set([...used, ...upstream].map(t =>
        t.replace(/^\(([^():]+)(?::-?[\d.]+)?\)$/, "$1").replaceAll("_", " ")));
    const terms = lab.terms.filter(t => seeds.has(t.tag));
    const preferences = personal && new Map(lab.terms.map(t => [t.tag, t.preference]));
    function boost(tag, source, score, evidence) {
        if (personal) {
            source = "Personal " + source.toLowerCase();
            const factor = preferences.get(tag) || 1;
            score *= factor;
            if (factor > 1) evidence += " · preference ×" + factor.toFixed(2);
        }
        if (!score || seeds.has(tag)) return;
        const row = rows.get(tag) || {tag, score:0};
        row.sources ??= {};
        const old = row.sources[source]?.score || 0;
        if (score <= old) return;
        row.score += score - old;
        row.sources[source] = {score, evidence};
        rows.set(tag, row);
    }
    if (!terms.length && lab.documents) {
        for (const t of lab.terms)
            boost(t.tag, "Frequency", 8 * overlap * t.count / lab.documents, t.count + "/" + lab.documents + " tag sets");
    }
    for (const t of terms) {
        for (const n of t.neighbors)
            boost(n.tag, "Overlap", 12 * overlap * n.cosine, n.cosine.toFixed(2) + " with " + t.tag + " · " + n.shared + " shared");
        for (const n of lab.trained?.neighbors[t.tag] || [])
            boost(n.tag, "Learned", 12 * learnedWeight * n.cosine, n.cosine.toFixed(2) + " with " + t.tag);
    }
    return [...rows.values()].sort((a,b) => b.score - a.score || a.tag.localeCompare(b.tag));
}
