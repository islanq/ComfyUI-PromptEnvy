import { api } from "../../scripts/api.js";
import { app } from "../../scripts/app.js";
import { openApiDebug } from "./api_debug.js";
import { editTools, recommendationModel } from "./autocomplete.js";
import { envyWarn } from "./console.js";
import { attachCritique } from "./critique.js";
import { normalize } from "./dictionary.js";
import { editWords } from "./dictionary_panel.js";
import { attachDirector } from "./director.js";
import { attachImageImport } from "./image_import.js";
import { insertSnippet, openLibrary } from "./library.js";
import { editorFrame, promptPanel } from "./editor_layout.js";
import { cleanupSteps, openingTemplates, previewHistory, resolveDraft, waitForPreview, withMacros } from "./editor_store.js";
import { openPairs } from "./pairs.js";
import { loraControls } from "./loras.js";
import { openMemory } from "./memory.js";
import { rememberPicks } from "./memory_store.js";
import { apply, names, previewTemplateSource, widget } from "./prompt_node.js";
import { openPrePreviewSettings } from "./pre_preview.js";
import { recipeSelectors } from "./recipe_chain.js";
import { cleanBeforePreview } from "./recipe_store.js";
import { openRecipes } from "./recipes.js";
import { inputTags } from "./recommendations.js";
import { savedAt } from "./save_notice.js";
import { feedsText, queuePreview } from "./seed_preview.js";
import { broadcastValue, externalSeed, needsSeedJob, seedSource } from "./seeds.js";
import { seedEditor } from "./seed_editor.js";
import { attachStash } from "./stash.js";
import { formatTag, remember } from "./suggestions.js";
import { showRecommendations } from "./suggestions_panel.js";
import { liveCounts } from "./token_counts.js";
import { openTransfer } from "./transfer.js";
import { loadUIStyles } from "./ui.js";
import { browseLists, watchWildcards } from "./wildcard_panel.js";
import { editorLayout, enableDragging, splitColumns } from "./windows.js";
import { editorWording } from "./wording_review.js";

export function configurePrePreview(node, editor) {
    const saved = node.properties.promptEnvyPrePreview ?? {};
    const sample = () => editor ? {...editor.source} : previewTemplateSource(node);
    const negative = !widget(node, "negative")?.hidden || Boolean(sample().negative?.trim());
    return openPrePreviewSettings(api, enableDragging, saved, sample, plan => {
        if (!node.graph) return false;
        const graph = node.graph;
        graph.beforeChange?.();
        if (names.some(side => plan[side]?.steps?.length)) node.properties.promptEnvyPrePreview = plan;
        else delete node.properties.promptEnvyPrePreview;
        graph.afterChange?.();
        node.setDirtyCanvas?.(true, true);
        return true;
    }, {negative, async run(plan) {
        const original = sample();
        const result = await cleanBeforePreview(api, original, cleanupSteps(node, plan));
        if (!node.graph || (editor && !editor.dialog.open)) throw Error("The editor or node was closed.");
        if (names.some(side => sample()[side] !== original[side])) throw Error("Prompt changed while cleaning. Try again.");
        if (editor) {
            for (const side of names) {
                if (editor.templates[side].value === result[side]) continue;
                editor.templates[side].value = result[side];
                editor.templates[side].dispatchEvent(new Event("input", {bubbles:true}));
            }
        } else apply(node, {positive:result.positive, negative:result.negative}, node.properties.promptEnvyOriginal);
    }});
}

const usableWhileResolving = new Set(["broadcast", "dictionary", "history", "stash", "lists", "expand", "close", "stop-waiting"]);

let activePreview;

function releasePreview(session) {
    if (activePreview === session) activePreview = undefined;
    session.controller.abort();
    if (session.dialog?.open) session.dialog.close();
}

export function closePreview(node) {
    if (activePreview?.node === node) releasePreview(activePreview);
}

export async function openEditor(node) {
    if (activePreview) {
        const {node: owner, graph, dialog} = activePreview;
        if (owner.graph === graph && (!graph._nodes || graph._nodes.includes(owner)) && (!dialog || dialog.open)) return;
        releasePreview(activePreview);
    }
    const graph = node.graph;
    if (!graph) return;
    const session = activePreview = {node, graph, controller:new AbortController()};
    try {
        await renderEditor(session);
    } catch (error) {
        if (!session.controller.signal.aborted) {
            releasePreview(session);
            envyWarn("Could not open Resolve & Preview", error);
            app.extensionManager?.toast?.add({severity:"warn", summary:"Could not open Resolve & Preview",
                detail:error.message, life:7000});
        }
    } finally {
        if (!session.dialog?.open) releasePreview(session);
    }
}

async function renderEditor(session) {
    const {node, graph, controller} = session;
    const opening = await openingTemplates(api, node, graph, controller.signal);
    if (!opening) return;
    await loadUIStyles();
    if (controller.signal.aborted || node.graph !== graph) return;
    const {original, source, note} = opening;
    const {dialog, tools, actions, status, cleanupNote, seedLabel, triggers, triggerId, moveToTrigger} = editorFrame();
    session.dialog = dialog;
    const button = name => actions[name];
    cleanupNote.textContent = note;
    cleanupNote.hidden = !note;
    button("pre-preview").onclick = () => configurePrePreview(node, {dialog, source, templates});
    const execute = button("execute");
    moveToTrigger.checked = node.properties.promptEnvyMoveToTrigger !== false;
    moveToTrigger.onchange = () => {
        node.graph?.beforeChange?.();
        node.properties.promptEnvyMoveToTrigger = moveToTrigger.checked;
        node.graph?.afterChange?.();
    };
    for (const id of window.EnvyTrigger.ids()) triggerId.add(new Option(id, id));
    triggers.hidden = !triggerId.options.length;
    let submitting = false;
    execute.onclick = async () => {
        if (submitting || !triggerId.value) return;
        const id = triggerId.value;
        submitting = execute.disabled = true;
        try {
            const result = await window.EnvyTrigger.run(id, {
                center:moveToTrigger.checked, overlay:() => dialog.open ? dialog.getBoundingClientRect() : null,
            });
            status.textContent = result === false ? "Could not queue " + id : "Queued trigger " + id;
        } catch (error) {
            status.textContent = error.message || String(error);
        } finally {
            submitting = false;
            execute.disabled = Boolean(resolution);
        }
    };
    let activeSide = "positive";
    const fields = {}, templates = {}, repaint = {};
    const loraSizes = new ResizeObserver(entries => {
        for (const {target} of entries) {
            if (target.offsetHeight) target.closest("details").style.setProperty("--lora-height", target.offsetHeight + "px");
        }
    });
    for (const key of names) {
        const {panel, row, template, preview:output, suggest} = promptPanel(key);
        panel.hidden = key === "negative" && widget(node, "negative")?.hidden === true && !source.negative?.trim();
        template.onfocus = () => { activeSide = key; };
        templates[key] = template;
        template.value = source[key];
        editTools(template, node, key);
        loraControls(template, api, () => recommendationModel(node, template), enableDragging);
        suggest.onclick = event => {
            event.preventDefault();
            if (resolution) return;
            const context = recommendationModel(node, template);
            const used = new Set([template.value, valid ? output.value : ""].join(",").split(/[,\n]/)
                .map(t => normalize(t.trim())));
            const upstream = inputTags(node, key, template.value);
            showRecommendations(template, key, node, used, context, upstream);
        };
        loraSizes.observe(row.querySelector(".pe-lora-panel"));
        repaint[key] = editTools(output);
        template.addEventListener("input", () => {
            source[key] = template.value;
            valid = false;
            history.clear();
            status.textContent = "Template changed. Resolve again or save templates to the node.";
            if (key === "positive") director.preview(250);
            refresh();
        });
        if (key === "positive") output.addEventListener("input", () => {
            if (valid) director.preview(250);
        });
        fields[key] = output;
        dialog.querySelector("main").append(panel);
    }
    document.body.append(dialog);
    dialog.onclose = () => {
        releasePreview(session);
        loraSizes.disconnect();
        dialog.remove();
    };
    button("close").onclick = () => dialog.close();
    button("restore").hidden = !original;
    button("restore").onclick = () => {
        apply(node, original);
        dialog.close();
    };
    const splitRow = splitColumns(dialog, false);
    editorLayout(dialog);
    // Keep the canvas interactive outside Resolve & Preview.
    dialog.style.zIndex = "1000";
    dialog.setAttribute("closedby", "closerequest");
    dialog.show();
    enableDragging(dialog);
    let seed = broadcastValue(node) ?? widget(node, "seed")?.value ?? 0;
    let observed, behavior = "";
    const seedBar = seedEditor(node, dialog, () => {
        observed = undefined;
        behavior = "";
        seed = broadcastValue(node) ?? widget(node, "seed")?.value ?? 0;
        valid = false;
        status.textContent = "Seed updated. Resolve to refresh the preview.";
        director.preview();
        refresh();
    });
    tools.after(seedBar);
    button("pairs").onclick = () => openPairs(enableDragging, templates);
    button("library").onclick = () => openLibrary(api, enableDragging, (key, value, append) => {
        templates[key].closest("details").open = true;
        insertSnippet(templates[key], value, append);
    }, activeSide);
    button("dictionary").onclick = () => editWords(app.ui.settings, enableDragging, formatTag);
    button("lists").onclick = () => browseLists(dialog, seed);
    watchWildcards(dialog, status);
    attachImageImport(dialog, button("import-image"), templates, enableDragging, api);
    const connected = node.inputs?.some(feedsText);
    const connectedHint = "Resolve or Reroll queues the connected prompt inputs only.";
    const count = liveCounts(dialog);
    let resolution, interrupted;
    let valid = false;
    let hasResolvedPositive = false;
    const history = previewHistory();
    const checkPrompts = attachCritique(dialog, templates, fields, () => valid, enableDragging);
    function checkpointPreview() {
        history.add(current());
        refresh();
    }
    const refreshWording = editorWording(dialog, templates, fields, checkpointPreview);
    attachStash(dialog, button("stash"), templates, fields, checkpointPreview, enableDragging, app.ui.settings);
    let apiSources = [];
    const snapshot = () => ({ seed, positive: fields.positive.value, negative: fields.negative.value });
    const current = () => ({...snapshot(), api_sources:apiSources});
    // Resolving disables the focused control. Give focus back afterwards unless the user moved on.
    function keepFocus(busy) {
        if (busy) {
            if (interrupted || !dialog.contains(document.activeElement)) return;
            interrupted = document.activeElement;
            document.addEventListener("pointerdown", () => { interrupted = undefined; }, {capture:true, once:true});
        } else {
            if (interrupted?.isConnected && document.activeElement === document.body) interrupted.focus({preventScroll:true});
            interrupted = undefined;
        }
    }
    function refresh() {
        const busy = Boolean(resolution);
        if (busy) keepFocus(true);
        button("stop-waiting").hidden = !busy;
        for (const select of dialog.querySelectorAll(".pe-plan,.pe-chip button")) select.disabled = busy;
        for (const panel of dialog.querySelectorAll(".pe-lora-panel,.pe-lora-add")) panel.inert = busy;
        checkPrompts();
        queueMicrotask(count);
        for (const area of dialog.querySelectorAll("[data-seed-editor]")) area.inert = busy;
        const wired = node.inputs?.some(p => p.name === "seed" && p.link != null);
        seedLabel.textContent = externalSeed(node)
            ? (observed === undefined ? "External Seed: " + (wired && broadcastValue(node) == null ? "pending" : seed)
                : "Current external seed: " + seed + behavior)
            : "Seed " + seed;
        for (const key of names) {
            templates[key].disabled = busy;
            fields[key].disabled = busy || !valid;
        }
        templates.negative.closest("details").hidden = widget(node, "negative")?.hidden === true
            && !templates.negative.value.trim() && !(valid && fields.negative.value.trim());
        refreshWording();
        for (const [name, control] of Object.entries(actions)) {
            if (!usableWhileResolving.has(name)) control.disabled = busy;
        }
        execute.disabled = busy || submitting;
        button("lock").disabled = busy || !valid;
        button("undo").disabled = busy || !history.canUndo;
        button("redo").disabled = busy || !history.canRedo;
        if (!busy) keepFocus(false);
    }
    function show(state) {
        apiSources = state.api_sources ?? [];
        valid = true;
        hasResolvedPositive = true;
        seed = state.seed;
        for (const key of names) {
            fields[key].value = state[key];
            repaint[key]();
        }
        director.preview();
        status.textContent = "Lock to use these exact prompts. Restore templates later from this editor.";
        refresh();
    }
    button("recipe").onclick = () => openRecipes(api, enableDragging,
        () => withMacros(api, {...source, seed}), connected);
    const assignments = {...node.properties.promptEnvyAssignments};
    recipeSelectors(dialog, source, assignments, side => {
        const other = side === "positive" ? "negative" : "positive";
        const keep = valid && side ? {[other]: fields[other].value} : {};
        valid = false;
        history.clear();
        if (connected) refresh();
        else resolve(seed, true, keep);
    });
    let variableTimer, variableRevision = 0;
    const currentPositive = () => hasResolvedPositive ? fields.positive.value : undefined;
    const director = attachDirector(dialog, node, button, () => seed, currentPositive, splitRow, controller.signal, () => {
        variableRevision++;
        valid = false;
        history.clear();
        refresh();
        clearTimeout(variableTimer);
        function update() {
            if (!dialog.open || connected) return;
            if (resolution) variableTimer = setTimeout(update, 100);
            else resolve(seed, true);
        }
        variableTimer = setTimeout(update, 350);
    });
    button("transfer").onclick = () => openTransfer(api, app.ui.settings, templates, enableDragging);
    button("memory").onclick = () => {
        const field = templates[activeSide];
        const config = director.definitions();
        openMemory(api, node, enableDragging, {
            side: activeSide, selection: field.value.slice(field.selectionStart, field.selectionEnd),
            variables: config.definitions || [], enabled: !!config.definitions,
            snapshot: valid ? {...snapshot(), templates: {positive: source.positive, negative: source.negative}} : null,
            restore(kind, value) {
                if (kind === "variables") return director.restoreVariables(value);
                if (kind === "preview") {
                    clearTimeout(variableTimer);
                    variableRevision++;
                    for (const key of names) {
                        templates[key].value = value.templates[key];
                        templates[key].dispatchEvent(new Event("input", {bubbles:true}));
                    }
                    show(value);
                    status.textContent = "Restored draft. Lock preview to keep the exact text or resolve again with current settings.";
                    return;
                }
                field.closest("details").open = true;
                insertSnippet(field, value, false);
            },
        });
    };
    button("history").onclick = () => node.promptEnvyOpenHistory?.();
    button("undo").onclick = () => show(history.undo(current()));
    button("redo").onclick = () => show(history.redo(current()));
    button("save").onclick = () => {
        for (const key of names) remember(node, key, source[key]);
        director.save();
        node.properties.promptEnvyAssignments = assignments;
        apply(node, { ...source, seed, locked: false });
        savedAt("Stored on the node. Save the workflow to keep these templates on disk.");
        dialog.close();
    };
    button("api-debug").onclick = () => openApiDebug(api, enableDragging);
    button("lock").onclick = () => {
        for (const key of names) remember(node, key, fields[key].value);
        director.save();
        node.properties.promptEnvyAssignments = assignments;
        node.graph?.beforeChange?.();
        apply(node, { ...snapshot(), recipe: source.recipe, cleanup: source.cleanup, locked: true }, source, false);
        if (apiSources.length) node.properties.promptEnvyApiSources = apiSources;
        savedAt("Locked on the node. Save the workflow to keep this preview on disk.");
        node.graph?.afterChange?.();
        dialog.close();
    };
    async function resolve(nextSeed, initial = false, keep = {}) {
        if (resolution || !dialog.open || controller.signal.aborted) return;
        const revision = variableRevision;
        resolution = new AbortController();
        const signal = AbortSignal.any([controller.signal, resolution.signal, AbortSignal.timeout(180000)]);
        try {
            refresh();
            status.textContent = "Resolving…";
            const result = await waitForPreview(signal, async () => {
                const draft = {...await withMacros(api, source), broadcast:true,
                    variables:JSON.stringify(director.definitions()), seed:nextSeed};
                signal.throwIfAborted();
                const clients = initial ? [] : director.clients().filter(needsSeedJob);
                if (connected || clients.length) {
                    status.textContent = "Waiting for connected inputs…";
                    const result = await queuePreview(app, api, node, draft, clients, signal);
                    nextSeed = result.seed;
                    return result;
                }
                return resolveDraft(api, draft, director.definitions(), signal);
            });
            if (signal.aborted || !dialog.open || revision !== variableRevision) return;
            if (externalSeed(node) && !initial) {
                behavior = observed === undefined ? "" : observed === nextSeed ? " · likely FIXED" : " · changed, possibly randomized";
                observed = nextSeed;
            }
            if (!initial && valid) history.add(current());
            else history.clearRedo();
            rememberPicks(api, result.picks);
            const selected = (result.api_sources ?? []).filter(r => !(r.side in keep));
            show({ ...result, ...keep, seed: nextSeed, api_sources:[
                ...selected, ...apiSources.filter(r => r.side in keep)
            ] });
        } catch (error) {
            if (dialog.open && !controller.signal.aborted)
                status.textContent = error.name === "TimeoutError" ? "Resolve timed out. Check the ComfyUI queue or console and try again." : error.message;
        } finally {
            resolution = undefined;
            if (dialog.open) refresh();
        }
    }
    button("stop-waiting").onclick = () => {
        clearTimeout(variableTimer);
        resolution?.abort(new Error("Stopped waiting. You can resolve again."));
    };
    function requestSeed(reroll) {
        clearTimeout(variableTimer);
        const drawn = new Set([seedSource(node)]);
        for (const client of director.clients()) {
            const source = seedSource(client);
            if (source && !drawn.has(source)) {
                broadcastValue(client, true);
                drawn.add(source);
            }
        }
        const next = broadcastValue(node, true) ?? (reroll && !externalSeed(node) ?
            (seed === Number.MAX_SAFE_INTEGER ? 0 : seed + 1) : seed);
        resolve(next);
    }
    button("resolve").onclick = () => requestSeed(false);
    button("reroll").onclick = () => requestSeed(true);
    if (connected) { status.textContent = connectedHint; refresh(); }
    else if (widget(node, "locked").value) {
        const saved = node.properties.promptEnvyApiSources ?? [];
        show({ seed, positive: widget(node, "positive").value, negative: widget(node, "negative").value,
            api_sources:saved.filter(r => names.includes(r.side) &&
                node.properties.promptEnvyLockedText?.[r.side] === widget(node, r.side).value) });
    } else resolve(seed, true);
}
