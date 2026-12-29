// Resolve & Preview: opens one editor at a time and puts its parts together. The frame is in editor_layout.js,
// the preview itself in editor_preview.js and most buttons in editor_actions.js. They share one editor object.
import { api } from "../../../scripts/api.js";
import { app } from "../../../scripts/app.js";
import { recommendationModel } from "./autocomplete.js";
import { envyWarn } from "../shared/console.js";
import { removeFaded } from "../shared/fade.js";
import { attachCritique } from "./critique.js";
import { normalize } from "./dictionary.js";
import { attachDirector } from "../director/director.js";
import { addTriggerControls, connectFinish, connectTools } from "./editor_actions.js";
import { editorFrame, promptPanel } from "./editor_layout.js";
import { editorPreview } from "./editor_preview.js";
import { cleanupSteps, openingTemplates } from "./editor_store.js";
import { attachImageImport } from "../images/image_import.js";
import { loraControls } from "../lora/loras.js";
import { openPrePreviewSettings } from "./pre_preview.js";
import { editTools } from "./prompt_code.js";
import { apply, names, previewTemplateSource, widget } from "../nodes/prompt_node.js";
import { recipeSelectors } from "../library/recipe_chain.js";
import { cleanBeforePreview } from "../library/recipe_store.js";
import { inputTags } from "../history/recommendations.js";
import { feedsText } from "../nodes/seed_preview.js";
import { seedEditor } from "./seed_editor.js";
import { attachStash } from "../library/stash.js";
import { showRecommendations } from "../history/suggestions_panel.js";
import { liveCounts } from "./token_counts.js";
import { loadUIStyles } from "../shared/ui.js";
import { watchWildcards } from "./wildcard_panel.js";
import { editorLayout, enableDragging, splitColumns } from "../shared/windows.js";
import { editorWording } from "./wording_review.js";

// Choose and run the cleanup that happens before a preview opens. Works on an open editor, or else on the node.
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

// The open editor. A node or graph that is removed closes it.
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

    const frame = editorFrame();
    const {dialog, actions, status, cleanupNote} = frame;
    session.dialog = dialog;
    cleanupNote.textContent = opening.note;
    cleanupNote.hidden = !opening.note;
    const editor = {
        node, dialog, actions, status, seedLabel:frame.seedLabel, discardNote:frame.discardNote, signal:controller.signal,
        // source is the draft being edited. original is what Restore templates brings back.
        source:opening.source, original:opening.original,
        // The text boxes of each side, and how to redraw a preview's highlights.
        templates:{}, fields:{}, repaint:{}, activeSide:"positive",
        assignments:{...node.properties.promptEnvyAssignments},
        // Connected prompt inputs have to be queued in ComfyUI, so nothing resolves until asked.
        connected:node.inputs?.some(feedsText),
    };
    editorPreview(editor);
    addTriggerControls(editor, frame);
    const loraSizes = addPromptPanels(editor);
    document.body.append(dialog);
    dialog.onclose = () => {
        editor.keepDiscarded();
        releasePreview(session);
        loraSizes.disconnect();
        removeFaded(dialog);
    };
    const splitRow = splitColumns(dialog, false);
    editorLayout(dialog);
    // Keep the canvas interactive outside Resolve & Preview.
    dialog.style.zIndex = "1000";
    dialog.setAttribute("closedby", "closerequest");
    dialog.show();
    enableDragging(dialog);

    editor.readSeed();
    frame.tools.after(seedEditor(node, dialog, () => {
        editor.readSeed();
        editor.outdate("Seed updated. Resolve to refresh the preview.");
        editor.director.preview();
        editor.refresh();
    }));
    watchWildcards(dialog, status);
    attachImageImport(dialog, actions["import-image"], editor.templates, enableDragging, api);
    editor.count = liveCounts(dialog);
    editor.checkPrompts = attachCritique(dialog, editor.templates, editor.fields, () => editor.valid, enableDragging);
    editor.refreshWording = editorWording(dialog, editor.templates, editor.fields, editor.checkpoint);
    attachStash(dialog, actions.stash, editor.templates, editor.fields, editor.checkpoint, enableDragging, app.ui.settings);
    recipeSelectors(dialog, editor.source, editor.assignments, side => editor.recipeChanged(side));
    editor.director = attachDirector(dialog, node, name => actions[name], () => editor.seed, editor.currentPositive, splitRow,
        controller.signal, editor.variablesChanged);
    actions["pre-preview"].onclick = () => configurePrePreview(node, editor);
    connectTools(editor);
    connectFinish(editor);
    editor.templates.positive.focus();
    editor.start();
}

// A template and preview for each side. Returns the observer that keeps their LoRA lists the same height.
function addPromptPanels(editor) {
    const {node, dialog, source} = editor;
    const loraSizes = new ResizeObserver(entries => {
        for (const {target} of entries) {
            if (target.offsetHeight) target.closest("details").style.setProperty("--lora-height", target.offsetHeight + "px");
        }
    });
    for (const key of names) {
        const {panel, row, template, preview, suggest} = promptPanel(key);
        panel.hidden = key === "negative" && widget(node, "negative")?.hidden === true && !source.negative?.trim();
        editor.templates[key] = template;
        editor.fields[key] = preview;
        template.onfocus = () => { editor.activeSide = key; };
        template.value = source[key];
        editTools(template, node, key);
        loraControls(template, api, () => recommendationModel(node, template), enableDragging);
        suggest.onclick = event => {
            event.preventDefault();
            if (!editor.resolution) suggestTags(editor, key);
        };
        loraSizes.observe(row.querySelector(".pe-lora-panel"));
        editor.repaint[key] = editTools(preview);
        template.addEventListener("input", event => {
            editor.recordEdit(event);
            source[key] = template.value;
            editor.outdate("Template changed. Press Ctrl/⌘+Enter to resolve again, or save templates to the node.");
            if (key === "positive") editor.director.preview(250);
            editor.refresh();
        });
        preview.addEventListener("input", event => {
            editor.recordEdit(event);
            if (key === "positive" && editor.valid) editor.director.preview(250);
            editor.refresh();
        });
        dialog.querySelector("main").append(panel);
    }
    return loraSizes;
}

// Suggest tags that go with the template, leaving out those it already has.
function suggestTags({node, templates, fields, valid}, side) {
    const template = templates[side];
    const text = [template.value, valid ? fields[side].value : ""].join(",");
    const used = new Set(text.split(/[,\n]/).map(tag => normalize(tag.trim())));
    showRecommendations(template, side, node, used, recommendationModel(node, template), inputTags(node, side, template.value));
}
