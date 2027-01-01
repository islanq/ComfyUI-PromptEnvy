// Clean, resolve and step through editor text. No interface code here.
import { macroData } from "../library/library_store.js";
import { names, negativeHidden, previewTemplateSource } from "../nodes/prompt_node.js";
import { cleanBeforePreview } from "../library/recipe_store.js";
import { postJSON, readReply } from "../shared/requests.js";

export function waitForPreview(signal, run) {
    signal.throwIfAborted();
    let abort;
    return new Promise((resolve, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, {once:true});
        Promise.resolve().then(() => {
            signal.throwIfAborted();
            return run();
        }).then(resolve, reject);
    }).finally(() => signal.removeEventListener("abort", abort));
}

// Cleanup steps for each side. Connected sides and a hidden negative prompt are left alone.
export function cleanupSteps(node, plan) {
    return Object.fromEntries(names.map(side => [side,
        side === "negative" && negativeHidden(node)
            || node.inputs?.some(input => input.name === side && input.link != null) ? [] : plan?.[side]?.steps ?? [],
    ]));
}

// Read the node's templates and apply its saved cleanup. Returns nothing if the node is gone.
export async function openingTemplates(api, node, graph, signal) {
    const read = () => {
        const original = node.properties.promptEnvyOriginal;
        return {original, source:previewTemplateSource(node, original)};
    };
    const start = read();
    const plan = cleanupSteps(node, node.properties.promptEnvyPrePreview);
    if (!names.some(side => plan[side].length)) return {...start, note:""};
    const gone = () => signal.aborted || node.graph !== graph;
    try {
        const limit = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
        const result = await waitForPreview(limit, () => cleanBeforePreview(api, start.source, plan, false, limit));
        if (gone()) return;
        const latest = read();
        if (names.some(side => latest.source[side] !== start.source[side]))
            return {...latest, note:"The node text changed while cleaning. Reopen preview to clean the new text."};
        const changed = names.filter(side => plan[side].length && latest.source[side] !== result[side]);
        for (const side of changed) latest.source[side] = result[side];
        return {...latest, note:changed.length ? "Pre-preview cleanup applied to " + changed.join(" and ") + "." :
            "Pre-preview cleanup made no changes."};
    } catch (error) {
        if (gone()) return;
        return {...read(), note:"Pre-preview cleanup failed. " + error.message};
    }
}

export async function withMacros(api, values) {
    return {...values, locked:false, macros:await macroData(api, {...values, locked:false})};
}

export async function resolveDraft(api, draft, variables, signal) {
    return readReply(await postJSON(api, "/promptenvy/resolve", {...draft, includePicks:true, variables}, {signal}),
        "Resolution failed.");
}

// Undo and redo for template edits, preview edits and resolved previews.
export function editHistory(limit = 100) {
    const past = [], future = [];
    // Typing in one field without a pause is one step.
    let typing;
    const steps = {
        // The newest step was closed without saving.
        discarded:false,
        get canUndo() { return past.length > 0; },
        get canRedo() { return future.length > 0; },
        add(state) {
            past.push(state);
            if (past.length > limit) past.shift();
            future.length = 0;
            typing = undefined;
            steps.discarded = false;
        },
        // state is from before the edit. field is the one being typed in, or nothing for other edits.
        record(state, field, now = Date.now()) {
            if (!field || typing?.field !== field || now - typing.at > 1000) steps.add(state);
            typing = field && {field, at:now};
        },
        endTyping() { typing = undefined; },
        discard(state) {
            steps.add(state);
            steps.discarded = true;
        },
        clearRedo() { future.length = 0; },
        // Recipes or variables changed, so earlier previews no longer match their templates.
        outdate() { for (const state of [...past, ...future]) state.valid = false; },
        undo(current) { future.push(current); typing = undefined; steps.discarded = false; return past.pop(); },
        redo(current) { past.push(current); typing = undefined; return future.pop(); },
    };
    return steps;
}

// Each node keeps its steps after the editor closes, until the page reloads.
const histories = new WeakMap();
export function nodeHistory(node) {
    if (!histories.has(node)) histories.set(node, editHistory());
    return histories.get(node);
}
