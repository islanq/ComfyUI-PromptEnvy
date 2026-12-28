// The preview in Resolve & Preview: resolving templates, showing results, and undo and redo.
import { api } from "../../../scripts/api.js";
import { app } from "../../../scripts/app.js";
import { previewHistory, resolveDraft, waitForPreview, withMacros } from "./editor_store.js";
import { rememberPicks } from "../library/memory_store.js";
import { names, widget } from "../nodes/prompt_node.js";
import { queuePreview } from "../nodes/seed_preview.js";
import { broadcastValue, externalSeed, needsSeedJob, seedSource } from "../nodes/seeds.js";

const usableWhileResolving = new Set(["broadcast", "dictionary", "history", "stash", "lists", "expand", "close", "stop-waiting"]);

// Adds the preview's state and actions to the editor object from editor.js.
export function editorPreview(editor) {
    const {node, dialog, actions, status, seedLabel, source, templates, fields, repaint, connected} = editor;
    const history = previewHistory();
    // The last seed an external source gave, and whether it seems to change between runs.
    let observed, behavior = "";
    let everResolved = false, apiSources = [];
    let variableTimer, variableRevision = 0;

    const snapshot = () => ({seed:editor.seed, positive:fields.positive.value, negative:fields.negative.value});
    const current = () => ({...snapshot(), api_sources:apiSources});

    function readSeed() {
        observed = undefined;
        behavior = "";
        editor.seed = broadcastValue(node) ?? widget(node, "seed")?.value ?? 0;
    }
    // The preview no longer matches what would resolve now.
    function outdate(message) {
        editor.valid = false;
        if (message) status.textContent = message;
    }
    function checkpoint() {
        history.add(current());
        refresh();
    }

    // Update every control to match the editor's state.
    const keepFocus = focusKeeper(dialog);
    function refresh() {
        const busy = Boolean(editor.resolution), {valid} = editor;
        if (busy) keepFocus(true);
        actions["stop-waiting"].hidden = !busy;
        for (const select of dialog.querySelectorAll(".pe-plan,.pe-chip button")) select.disabled = busy;
        for (const panel of dialog.querySelectorAll(".pe-lora-panel,.pe-lora-add")) panel.inert = busy;
        editor.checkPrompts();
        queueMicrotask(editor.count);
        for (const area of dialog.querySelectorAll("[data-seed-editor]")) area.inert = busy;
        seedLabel.textContent = seedText();
        for (const key of names) {
            templates[key].disabled = busy;
            fields[key].disabled = busy || !valid;
        }
        templates.negative.closest("details").hidden = widget(node, "negative")?.hidden === true
            && !templates.negative.value.trim() && !(valid && fields.negative.value.trim());
        editor.refreshWording();
        for (const [name, control] of Object.entries(actions)) {
            if (!usableWhileResolving.has(name)) control.disabled = busy;
        }
        actions.execute.disabled = busy || editor.submitting;
        actions.lock.disabled = busy || !valid;
        actions.undo.disabled = busy || !history.canUndo;
        actions.redo.disabled = busy || !history.canRedo;
        if (!busy) keepFocus(false);
    }
    function seedText() {
        if (!externalSeed(node)) return "Seed " + editor.seed;
        if (observed !== undefined) return "Current external seed: " + editor.seed + behavior;
        const wired = node.inputs?.some(input => input.name === "seed" && input.link != null);
        return "External Seed: " + (wired && broadcastValue(node) == null ? "pending" : editor.seed);
    }
    function show(state) {
        apiSources = state.api_sources ?? [];
        editor.valid = everResolved = true;
        editor.seed = state.seed;
        for (const key of names) {
            fields[key].value = state[key];
            repaint[key]();
        }
        editor.director.preview();
        status.textContent = "Lock to use these exact prompts. Restore templates later from this editor.";
        refresh();
    }

    // Resolve the draft on the server, or through ComfyUI's queue when connected nodes supply text or seeds.
    async function requestPreview(nextSeed, initial, signal) {
        const {director} = editor;
        const draft = {...await withMacros(api, source), broadcast:true,
            variables:JSON.stringify(director.definitions()), seed:nextSeed};
        signal.throwIfAborted();
        const clients = initial ? [] : director.clients().filter(needsSeedJob);
        if (connected || clients.length) {
            status.textContent = "Waiting for connected inputs…";
            return queuePreview(app, api, node, draft, clients, signal);
        }
        return {...await resolveDraft(api, draft, director.definitions(), signal), seed:nextSeed};
    }
    // initial previews skip Director clients and undo. keep holds text for a side that should stay as it is.
    async function resolve(nextSeed, initial = false, keep = {}) {
        if (editor.resolution || !dialog.open || editor.signal.aborted) return;
        const revision = variableRevision;
        const resolution = editor.resolution = new AbortController();
        const signal = AbortSignal.any([editor.signal, resolution.signal, AbortSignal.timeout(180000)]);
        try {
            refresh();
            status.textContent = "Resolving…";
            const result = await waitForPreview(signal, () => requestPreview(nextSeed, initial, signal));
            if (signal.aborted || !dialog.open || revision !== variableRevision) return;
            if (externalSeed(node) && !initial) {
                behavior = observed === undefined ? "" : observed === result.seed ? " · likely FIXED" : " · changed, possibly randomized";
                observed = result.seed;
            }
            if (!initial && editor.valid) history.add(current());
            else history.clearRedo();
            rememberPicks(api, result.picks);
            const kept = apiSources.filter(found => found.side in keep);
            const found = (result.api_sources ?? []).filter(found => !(found.side in keep));
            show({...result, ...keep, api_sources:[...found, ...kept]});
        } catch (error) {
            if (dialog.open && !editor.signal.aborted)
                status.textContent = error.name === "TimeoutError" ? "Resolve timed out. Check the ComfyUI queue or console and try again." : error.message;
        } finally {
            editor.resolution = undefined;
            if (dialog.open) refresh();
        }
    }
    // Resolve and Reroll. Seed sources set to change after each run draw their next seed first.
    function requestSeed(reroll) {
        clearTimeout(variableTimer);
        const drawn = new Set([seedSource(node)]);
        for (const client of editor.director.clients()) {
            const found = seedSource(client);
            if (found && !drawn.has(found)) {
                broadcastValue(client, true);
                drawn.add(found);
            }
        }
        const {seed} = editor;
        const following = seed === Number.MAX_SAFE_INTEGER ? 0 : seed + 1;
        resolve(broadcastValue(node, true) ?? (reroll && !externalSeed(node) ? following : seed));
    }

    // Preview a new recipe right away. Changing one side keeps the other side's text.
    function recipeChanged(side) {
        const other = side === "positive" ? "negative" : "positive";
        const keep = editor.valid && side ? {[other]:fields[other].value} : {};
        outdate();
        history.clear();
        if (connected) refresh();
        else resolve(editor.seed, true, keep);
    }
    // Preview new variables once they stop changing. Replies for the earlier ones are ignored.
    function variablesChanged() {
        variableRevision++;
        outdate();
        history.clear();
        refresh();
        clearTimeout(variableTimer);
        const update = () => {
            if (!dialog.open || connected) return;
            if (editor.resolution) variableTimer = setTimeout(update, 100);
            else resolve(editor.seed, true);
        };
        variableTimer = setTimeout(update, 350);
    }
    // Bring back a preview saved in Memory, with its templates.
    function restoreDraft(value) {
        clearTimeout(variableTimer);
        variableRevision++;
        for (const key of names) {
            templates[key].value = value.templates[key];
            templates[key].dispatchEvent(new Event("input", {bubbles:true}));
        }
        show(value);
        status.textContent = "Restored draft. Lock preview to keep the exact text or resolve again with current settings.";
    }

    // Show the locked text, or resolve the templates.
    function start() {
        if (connected) {
            status.textContent = "Resolve or Reroll queues the connected prompt inputs only.";
            return refresh();
        }
        if (!widget(node, "locked").value) return resolve(editor.seed, true);
        const {promptEnvyApiSources:saved = [], promptEnvyLockedText:locked} = node.properties;
        const text = Object.fromEntries(names.map(key => [key, widget(node, key).value]));
        show({seed:editor.seed, ...text,
            api_sources:saved.filter(({side}) => names.includes(side) && locked?.[side] === text[side])});
    }

    actions["stop-waiting"].onclick = () => {
        clearTimeout(variableTimer);
        editor.resolution?.abort(new Error("Stopped waiting. You can resolve again."));
    };
    actions.undo.onclick = () => show(history.undo(current()));
    actions.redo.onclick = () => show(history.redo(current()));
    actions.resolve.onclick = () => requestSeed(false);
    actions.reroll.onclick = () => requestSeed(true);

    Object.assign(editor, {
        valid:false, resolution:undefined, history, readSeed, outdate, checkpoint, refresh, snapshot,
        recipeChanged, variablesChanged, restoreDraft, start,
        apiSources:() => apiSources,
        currentPositive:() => everResolved ? fields.positive.value : undefined,
    });
}

// Resolving disables the focused control. Give focus back afterwards unless the user moved on.
function focusKeeper(dialog) {
    let interrupted;
    return busy => {
        if (busy) {
            if (interrupted || !dialog.contains(document.activeElement)) return;
            interrupted = document.activeElement;
            document.addEventListener("pointerdown", () => { interrupted = undefined; }, {capture:true, once:true});
        } else {
            if (interrupted?.isConnected && document.activeElement === document.body) interrupted.focus({preventScroll:true});
            interrupted = undefined;
        }
    };
}
