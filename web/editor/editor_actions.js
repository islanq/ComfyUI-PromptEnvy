// The buttons in Resolve & Preview that open tools, run triggers, and save or lock the result.
// editor is the shared object from editor.js.
import { api } from "../../../scripts/api.js";
import { app } from "../../../scripts/app.js";
import { openApiDebug } from "./api_debug.js";
import { editWords } from "./dictionary_panel.js";
import { withMacros } from "./editor_store.js";
import { insertSnippet, openLibrary } from "../library/library.js";
import { openMemory } from "../library/memory.js";
import { openPairs } from "../library/pairs.js";
import { apply, names, negativeHidden } from "../nodes/prompt_node.js";
import { openRecipes } from "../library/recipes.js";
import { savedAt } from "../shared/save_notice.js";
import { formatTag, remember } from "../history/suggestions.js";
import { openTransfer } from "../library/transfer.js";
import { browseLists } from "./wildcard_panel.js";
import { enableDragging } from "../shared/windows.js";

// Queue one of the workflow's EnvyTrigger branches from the editor.
export function addTriggerControls(editor, {triggers, triggerId, moveToTrigger}) {
    const {node, dialog, status} = editor, {execute} = editor.actions;
    moveToTrigger.checked = node.properties.promptEnvyMoveToTrigger !== false;
    moveToTrigger.onchange = () => {
        node.graph?.beforeChange?.();
        node.properties.promptEnvyMoveToTrigger = moveToTrigger.checked;
        node.graph?.afterChange?.();
    };
    for (const id of window.EnvyTrigger.ids()) triggerId.add(new Option(id, id));
    triggers.hidden = !triggerId.options.length;
    editor.submitting = false;
    execute.onclick = async () => {
        if (editor.submitting || !triggerId.value) return;
        const id = triggerId.value;
        editor.submitting = execute.disabled = true;
        try {
            const result = await window.EnvyTrigger.run(id, {
                center:moveToTrigger.checked, overlay:() => dialog.open ? dialog.getBoundingClientRect() : null,
            });
            status.textContent = result === false ? "Could not queue " + id : "Queued trigger " + id;
        } catch (error) {
            editor.fail(error.message || String(error));
        } finally {
            editor.submitting = false;
            execute.disabled = Boolean(editor.resolution);
        }
    };
}

export function connectTools(editor) {
    const {node, dialog, actions, source, templates} = editor;
    const {settings} = app.ui;
    actions.pairs.onclick = () => openPairs(enableDragging, templates);
    actions.library.onclick = () => openLibrary(api, enableDragging, (side, value, append) => {
        templates[side].closest("details").open = true;
        insertSnippet(templates[side], value, append);
    }, editor.activeSide);
    actions.dictionary.onclick = () => editWords(settings, enableDragging, formatTag);
    actions.lists.onclick = () => browseLists(dialog, editor.seed);
    actions.recipe.onclick = () => openRecipes(api, enableDragging,
        () => withMacros(api, {...source, seed:editor.seed}), editor.connected, {negative:!negativeHidden(node)});
    actions.transfer.onclick = () => openTransfer(api, settings, templates, enableDragging);
    actions.memory.onclick = () => openEditorMemory(editor);
    actions.history.onclick = () => node.promptEnvyOpenHistory?.();
    actions["api-debug"].onclick = () => openApiDebug(api, enableDragging);
}

function openEditorMemory(editor) {
    const {node, activeSide, director, source} = editor;
    const template = editor.templates[activeSide];
    const {definitions} = director.definitions();
    const restorers = {
        variables:value => director.restoreVariables(value),
        preview:editor.restoreDraft,
    };
    openMemory(api, node, enableDragging, {
        side:activeSide, selection:template.value.slice(template.selectionStart, template.selectionEnd),
        variables:definitions || [], enabled:!!definitions,
        snapshot:editor.valid ? {...editor.snapshot(), templates:{positive:source.positive, negative:source.negative}} : null,
        restore(kind, value) {
            if (restorers[kind]) return restorers[kind](value);
            template.closest("details").open = true;
            insertSnippet(template, value, false);
        },
    });
}

// The buttons that put the templates or the preview on the node and close the editor.
export function connectFinish(editor) {
    const {node, dialog, actions, source, fields, original} = editor;
    // Learn from the finished text and keep the variables and recipe choices.
    function keep(text) {
        for (const side of names) remember(node, side, text(side));
        editor.director.save();
        node.properties.promptEnvyAssignments = editor.assignments;
    }
    actions.close.onclick = () => dialog.close();
    actions.restore.hidden = !original;
    actions.restore.onclick = () => {
        apply(node, original);
        dialog.close();
    };
    actions.save.onclick = () => {
        keep(side => source[side]);
        apply(node, {...source, seed:editor.seed, locked:false});
        savedAt("Stored on the node. Save the workflow to keep these templates on disk.");
        editor.edited = false;
        dialog.close();
    };
    actions.lock.onclick = () => {
        keep(side => fields[side].value);
        node.graph?.beforeChange?.();
        apply(node, {...editor.snapshot(), recipe:source.recipe, cleanup:source.cleanup, locked:true}, source, false);
        const sources = editor.apiSources();
        if (sources.length) node.properties.promptEnvyApiSources = sources;
        savedAt("Locked on the node. Save the workflow to keep this preview on disk.");
        node.graph?.afterChange?.();
        editor.edited = false;
        dialog.close();
    };
}
