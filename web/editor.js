import { api } from "../../scripts/api.js";
import { app } from "../../scripts/app.js";
import { openApiDebug } from "./api_debug.js";
import { editTools } from "./autocomplete.js";
import { envyWarn } from "./console.js";
import { attachCritique } from "./critique.js";
import { normalize } from "./dictionary.js";
import { editWords } from "./dictionary_panel.js";
import { attachDirector } from "./director.js";
import { attachImageImport } from "./image_import.js";
import { insertSnippet, openLibrary } from "./library.js";
import { macroData } from "./library_store.js";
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
import { broadcastValue, externalSeed, needsSeedJob, queuePreview, seedEditor, seedSource } from "./seeds.js";
import { attachStash } from "./stash.js";
import { formatTag, recommendationModel, remember } from "./suggestions.js";
import { showRecommendations } from "./suggestions_panel.js";
import { liveCounts } from "./token_counts.js";
import { openTransfer } from "./transfer.js";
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
        const steps = Object.fromEntries(names.map(side => [side,
            node.inputs?.some(input => input.name === side && input.link != null) ? [] : plan[side]?.steps ?? [],
        ]));
        const result = await cleanBeforePreview(api, original, steps);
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

let activePreview;

function releasePreview(session) {
    if (activePreview === session) activePreview = undefined;
    session.controller.abort();
    if (session.dialog?.open) session.dialog.close();
}

export function closePreview(node) {
    if (activePreview?.node === node) releasePreview(activePreview);
}

function waitForPreview(signal, run) {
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
    let original = node.properties.promptEnvyOriginal;
    let source = previewTemplateSource(node, original);
    const configured = node.properties.promptEnvyPrePreview;
    const plan = Object.fromEntries(names.map(side => [side,
        node.inputs?.some(input => input.name === side && input.link != null) ? [] : configured?.[side]?.steps ?? [],
    ]));
    let cleanupNote = "";
    if (names.some(side => plan[side].length)) {
        try {
            const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
            const result = await waitForPreview(signal, () => cleanBeforePreview(api, source, plan, false, signal));
            if (controller.signal.aborted || node.graph !== graph) return;
            original = node.properties.promptEnvyOriginal;
            const latest = previewTemplateSource(node, original);
            if (names.some(side => latest[side] !== source[side])) {
                source = latest;
                cleanupNote = "The node text changed while cleaning. Reopen preview to clean the new text.";
            } else {
                const changed = names.filter(side => plan[side].length && latest[side] !== result[side]);
                for (const side of changed) latest[side] = result[side];
                source = latest;
                cleanupNote = changed.length ? "Pre-preview cleanup applied to " + changed.join(" and ") + "." :
                    "Pre-preview cleanup made no changes.";
            }
        } catch (error) {
            if (controller.signal.aborted || node.graph !== graph) return;
            original = node.properties.promptEnvyOriginal;
            source = previewTemplateSource(node, original);
            cleanupNote = "Pre-preview cleanup failed. " + error.message;
        }
    }
    const dialog = session.dialog = document.createElement("dialog");
    dialog.className = "pe-editor";
    dialog.innerHTML = `
    <style>
    dialog.pe-editor {position:fixed!important;inset:0!important;margin:auto!important;
        transform:none!important;translate:none!important;box-sizing:border-box;
        max-height:94dvh;overflow:auto;height:fit-content}
    .pe-editor header {cursor:grab;touch-action:none;user-select:none}
    .pe-editor header:active {cursor:grabbing}
    .pe-editor {width:min(860px,90vw);background:var(--comfy-menu-bg,#222);
        color:var(--input-text,#eee);border:1px solid var(--border-color,#555);
        border-radius:14px;padding:22px;font:14px system-ui}
    .pe-editor::backdrop {background:#0008}
    .pe-editor header,.pe-editor footer {display:flex;gap:8px;align-items:center;flex-wrap:wrap}
    .pe-editor strong {font-size:18px;margin-right:auto}
    .pe-editor button {background:var(--comfy-input-bg,#333);color:inherit;border:1px solid #8887;
        border-radius:7px;padding:8px 14px;cursor:pointer}
    .pe-editor button:hover {border-color:#52bc90}
    .pe-editor button:disabled {opacity:.45;cursor:default}
    .pe-editor button[data-action=lock] {margin-left:auto;background:#96e5b9;color:#103c2b}
    .pe-editor section {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(290px,100%),1fr));gap:14px;margin:18px 0}
    .pe-editor textarea {display:block;box-sizing:border-box;width:100%;height:15vh;resize:vertical;
        margin-top:7px;background:var(--comfy-input-bg,#151515);color:inherit;border:1px solid #8886;
        border-radius:7px;padding:10px;font:var(--pe-working-text-size, 14px)/1.5 monospace}
    .pe-editor textarea:focus {outline:2px solid #52bc90}
    .pe-editor p {overflow-wrap:anywhere}
    .pe-editor .pe-code {position:relative;margin-top:7px;background:var(--comfy-input-bg,#151515);border-radius:7px}
    .pe-editor .pe-code div {position:absolute;inset:0;overflow:hidden;pointer-events:none}
    .pe-editor .pe-code textarea,.pe-editor .pe-code div {margin:0;padding:10px;border:1px solid transparent;
        box-sizing:border-box;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--pe-working-text-size, 14px)/1.5 monospace;
        scrollbar-gutter:stable;tab-size:4}
    .pe-editor .pe-code textarea {position:relative;background:transparent;color:transparent;
        caret-color:var(--input-text,#eee);border-color:#8886}
    .pe-editor .pe-code textarea::selection {background:#5896ff66;color:transparent}
    .pe-editor button.pe-check {padding:1px 5px;font-size:11px;margin-left:5px}
    .pe-editor .pe-wording-mark {text-decoration:underline dotted #53c59b 2px;text-underline-offset:3px}

    .pe-editor .pe-wording-review button:first-child {float:right;padding:4px 8px}
    .pe-editor .pe-wording-review > button:not(:first-child):not([data-vocab]) {width:100%;text-align:left;margin-top:8px;white-space:normal;overflow-wrap:anywhere}
    .pe-editor .pe-word-actions button {padding:3px 8px;margin:4px 6px 0 0;font-size:12px}
    .pe-editor .pe-wording-review small {display:block;opacity:.8;margin-top:4px}
    .pe-editor .pe-depth-0 {color:#f5c859}
    .pe-editor .pe-depth-1 {color:#62dbea}
    .pe-editor .pe-depth-2 {color:#d3a1ff}
    .pe-editor .pe-pair-active {color:#121417;background:#ffe277;border-radius:2px}
    .pe-editor .pe-token-5 {color:#ff7777;text-decoration:underline wavy}
    .pe-editor .pe-token-0 {opacity:.68}
    .pe-editor .pe-token-1 {color:color-mix(in srgb,currentColor 35%,#c865fa)}
    .pe-editor .pe-token-2 {color:color-mix(in srgb,currentColor 30%,#19c886)}
    .pe-editor .pe-token-3 {color:color-mix(in srgb,currentColor 30%,#f89c25)}
    dialog.pe-editor[open] {display:flex;flex-direction:column;gap:12px;resize:both;
        width:min(980px,92vw);height:min(670px,88dvh);max-width:96vw;min-width:min(360px,95vw);
        min-height:min(380px,90dvh);padding:18px;box-shadow:0 16px 70px #0005}
    dialog.pe-editor.expanded {width:96vw!important;height:94dvh!important;resize:none}
    .pe-editor.expanded header {cursor:default}
    .pe-editor header strong {margin-right:0}
    .pe-editor [data-action="history"] {width:36px;min-width:36px;padding:7px;display:grid;place-items:center}
    .pe-editor [data-action="history"] svg {width:18px;height:18px;display:block}
    .pe-editor button[role=switch] {display:flex;align-items:center;gap:7px;margin-right:auto;padding:5px 8px;border:0;background:transparent}
    .pe-editor button[role=switch]::before {content:"";width:36px;height:20px;border-radius:12px;
        background:radial-gradient(circle at 10px 10px,#eee 7px,transparent 8px),#686868}
    .pe-editor button[aria-checked=true]::before {background:radial-gradient(circle at 26px 10px,white 7px,transparent 8px),#09855c}
    .pe-editor details.pe-client summary::marker {color:#68afff}
    .pe-editor .pe-client small {float:right;opacity:.8;font:12px/22px monospace}
    .pe-editor .pe-client[data-error] small {color:#ff937e}
    .pe-editor .pe-client textarea {height:100%;min-height:80px;resize:none;margin:0}
    .pe-editor .pe-client label {gap:6px}
    .pe-editor details.pe-variables[open] {flex:none;min-height:0}
    .pe-editor .pe-vars > div {display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:9px 0}
    .pe-editor .pe-vars input {min-width:0;flex:1 1 90px;border:1px solid #8886;border-radius:6px;
        background:var(--comfy-input-bg,#151515);color:inherit;padding:7px}
    .pe-editor .pe-vars input:nth-child(2) {flex:2 1 160px}
    .pe-editor .pe-mapping-file {display:flex;flex:3 1 170px;min-width:0;flex-direction:column;gap:4px}
    .pe-editor .pe-mapping-file input {flex:auto;width:100%;box-sizing:border-box}
    .pe-editor .pe-mapping-file select {max-width:100%;background:var(--comfy-input-bg,#151515);color:inherit}
    .pe-editor .pe-mapping-rows input[type=number] {flex:0 0 70px}
    .pe-editor .pe-mapping-rows label {display:flex;align-items:center}
    .pe-editor .pe-client[open] {min-height:235px}
    .pe-editor .pe-client section {height:calc(100% - 55px)}
    .pe-editor .pe-vars span {flex:1 1 100px;color:#86d9b1;overflow-wrap:anywhere}
    .pe-editor .pe-vars button {padding:6px 9px}
    .pe-editor .pe-variables small {color:#ff937e}
    .pe-editor .pe-variables[hidden],.pe-editor .pe-client[hidden] {display:none}
    .pe-editor .pe-client-status {font-size:12px;color:#85bdfa}
    .pe-editor header span {font:12px monospace;opacity:.8}
    .pe-editor header strong::before {content:"";display:inline-block;width:10px;height:10px;
        margin-right:9px;border-radius:50%;background:#45c78c}
    .pe-editor main {display:flex;flex-direction:column;flex:1;gap:10px;overflow:auto;min-height:130px}
    .pe-editor details {border:1px solid #8885;border-radius:10px;padding:10px 14px;box-sizing:border-box}
    .pe-editor details[hidden] {display:none!important}
    .pe-editor details[open] {flex:1;min-height:168px;display:flex;flex-direction:column}
    .pe-editor details::details-content {flex:1;min-height:0}
    .pe-editor summary {font-weight:600;cursor:pointer;line-height:22px}
    .pe-editor .pe-plan {float:right;max-width:52%;height:23px;padding:0 8px;cursor:pointer;
        font:12px system-ui;background:var(--comfy-input-bg,#181818);color:inherit;
        border:1px solid #8887;border-radius:6px}
    .pe-editor .pe-chain {display:flex;gap:6px;overflow-x:auto;padding-top:6px;clear:both}
    .pe-editor .pe-chain:empty {display:none}
    .pe-editor .pe-chip {flex:none;display:flex;align-items:center;background:#45c78c16;
        border:1px solid #45c78c60;border-radius:7px;padding:1px 4px 1px 9px;cursor:grab}
    .pe-editor .pe-chip span {max-width:220px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;
        font:12px system-ui;margin-right:5px}
    .pe-editor .pe-chip.pe-paused {background:transparent;border-style:dashed}
    .pe-editor .pe-chip.pe-paused span {opacity:.7;text-decoration:line-through}
    .pe-editor .pe-chip button {border:0;padding:2px 5px;background:transparent;font:15px system-ui}
    .pe-editor .pe-chip button:hover {background:#8884}
    .pe-editor details[open]:has(.pe-chip) {min-height:210px}
    .pe-editor .pe-plan:hover {border-color:#45c78c}
    .pe-editor summary::marker {color:#38b77d}
    .pe-editor details:nth-child(2) summary::marker {color:#db8079}
    .pe-editor section {margin:0;padding-top:8px;height:100%;box-sizing:border-box}
    .pe-editor label {display:grid;grid-template-rows:auto 1fr;font-size:13px;min-width:0}
    .pe-editor label:has(.pe-lora-panel:not(:empty)) {grid-template-rows:auto minmax(76px,1fr) auto}
    .pe-editor .pe-lora-panel {min-width:0;box-sizing:border-box}
    .pe-editor .pe-lora-panel:empty {display:none}
    .pe-editor .pe-lora-toolbar {display:flex;align-items:center;gap:5px}
    .pe-editor .pe-lora-collapse {margin-inline-start:auto}
    .pe-editor .pe-lora-resize {height:10px;cursor:ns-resize;touch-action:none;display:grid;place-items:center}
    .pe-editor .pe-lora-resize::after {content:"";width:32px;height:3px;border-radius:4px;background:#8888}
    .pe-editor .pe-lora-resize:focus-visible {outline:2px solid #52bc90}
    .pe-editor .pe-lora-items {max-height:100px;overflow:auto;min-width:0}
    .pe-editor .pe-lora-items[style] {max-height:50dvh}
    .pe-editor .pe-lora-panel [hidden] {display:none!important}
    .pe-editor .pe-lora-row {display:flex;gap:3px;align-items:center;margin-top:4px}
    .pe-editor .pe-lora-row button {padding:3px 4px;font:13px system-ui}
    .pe-editor .pe-lora-row button:first-child {flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
        direction:rtl;text-align:left;background:#9764ef20;border-color:#9764ef75}
    .pe-editor .pe-lora-row[data-off=true] button:first-child {opacity:.65;text-decoration:line-through}
    .pe-editor .pe-lora-row input {appearance:textfield;width:50px;min-width:0;padding:4px 1px;text-align:center;
        border:1px solid #8885;border-radius:5px;background:var(--comfy-input-bg,#161616);color:inherit}
    .pe-editor .pe-lora-row input::-webkit-inner-spin-button {appearance:none}
    .pe-editor details[open]:has(.pe-lora-panel:not([data-collapsed]) .pe-lora-row) {min-height:calc(182px + var(--lora-height,128px))}
    @container (max-width:630px) {.pe-editor details[open]:has(.pe-lora-panel:not([data-collapsed]) .pe-lora-row) {min-height:calc(332px + var(--lora-height,128px))}}
    .pe-editor output {float:right;font:12px monospace}
    .pe-editor output[data-level] {padding:2px 6px;border-radius:5px;background:#8882}
    .pe-editor output[data-level=ok] {background:#32b6802b}
    .pe-editor output[data-level=near] {background:#f3ad3855}
    .pe-editor output[data-level=over] {background:#eb595950}
    .pe-editor .pe-code textarea {height:100%;min-height:76px;resize:none}
    .pe-editor p {margin:0;font-size:13px;opacity:.84}
    .pe-editor footer {border-top:1px solid #8884;padding-top:12px}
    .pe-editor footer label[hidden] {display:none}
    .pe-editor footer label:not([hidden]) {display:flex;gap:5px;align-items:center;cursor:pointer}
    .pe-editor main {container-type:inline-size}
    @container (max-width:630px) {.pe-editor details[open] {min-height:305px} .pe-editor details[open]:has(.pe-chip) {min-height:345px}}
    </style>
    <header><strong>PromptEnvy</strong><button role="switch" data-action="broadcast" title="Link clients by Director name and show shared variables and LoRA mappings.">Director broadcast</button><span></span><button data-action="import-image">Import image</button><button data-action="dictionary">Dictionary</button><button data-action="transfer">Transfer</button><button data-action="memory">Memory</button><button data-action="history" aria-label="Prompt history" title="Prompt history"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H20v18H7.5A2.5 2.5 0 0 1 5 17.5z"/><path d="M5 5v13M9 6h7M9 10h7M9 14h5"/></svg></button><button data-action="pairs">Pairs</button><button data-action="library" title="Save and insert snippets or reusable macros.">Library</button><button data-action="lists">Wildcards</button><button data-action="expand">Focus</button><button data-action="close">Close</button></header>
    <main></main><div class="pe-client-status" aria-live="polite" hidden></div>
    <div style="display:flex;gap:8px;align-items:center;justify-content:space-between"><p role="status"></p>
    <button data-action="stop-waiting" type="button" hidden title="Return to editing. Submitted ComfyUI jobs may continue.">Stop waiting</button>
    <button data-action="critique">Check prompts</button></div>
    <small data-pre-preview-note hidden></small>
    <footer><button data-action="recipe" title="Create and test recipes or bundles. Add them to each prompt using its cleanup menu.">Manage recipes</button>
    <button data-action="pre-preview" title="Choose cleanup to apply before the next preview opens">Pre-preview cleanup</button>
    <label hidden title="Apply both cleanup chains. Turn off to bypass them without deleting any steps."><input type="checkbox" data-action="cleanup"> Apply cleanup</label>
    <button data-action="api-debug">API debug</button><button data-action="resolve">Resolve</button><button data-action="reroll">Reroll</button>
    <button data-action="undo">Undo</button><button data-action="redo">Redo</button>
    <button data-action="save">Save templates</button><button data-action="fetch" hidden>Fetch clients</button>
    <button data-action="restore">Restore templates</button>
    <span hidden data-triggers><label style="display:inline-flex">Trigger ID <select style="max-width:14em"></select></label>
    <button type="button" data-action="execute" title="Queue this branch using current workflow values. Unsaved editor changes stay in the editor.">Execute</button></span>
    <button data-action="lock">Lock preview</button></footer>`;
    const button = name => dialog.querySelector('[data-action="' + name + '"]');
    const textSize = document.createElement("select");
    textSize.setAttribute("aria-label", "Working text size");
    textSize.title = "Working text size for templates, previews and Zen";
    for (const size of [14, 16, 18, 20, 22, 24, 28]) textSize.add(new Option("Text " + size, size));
    const textSizeKey = "PromptEnvy.editor.textSize";
    try { textSize.value = localStorage.getItem(textSizeKey) ?? "14"; } catch {}
    if (!textSize.value) textSize.value = "14";
    function updateTextSize() {
        dialog.style.setProperty("--pe-working-text-size", textSize.value + "px");
    }
    updateTextSize();
    textSize.onchange = () => {
        updateTextSize();
        try { localStorage.setItem(textSizeKey, textSize.value); } catch {}
    };
    button("expand").before(textSize);
    const status = dialog.querySelector("p");
    const cleanupStatus = dialog.querySelector("[data-pre-preview-note]");
    cleanupStatus.textContent = cleanupNote;
    cleanupStatus.hidden = !cleanupNote;
    button("pre-preview").onclick = () => configurePrePreview(node, {dialog, source, templates});
    const triggerGroup = dialog.querySelector("[data-triggers]");
    const triggerId = triggerGroup.querySelector("select");
    const execute = button("execute");
    const moveToTrigger = document.createElement("input");
    moveToTrigger.type = "checkbox";
    moveToTrigger.checked = node.properties.promptEnvyMoveToTrigger !== false;
    const moveLabel = document.createElement("label");
    moveLabel.append(moveToTrigger, "Move to trigger on execute");
    triggerGroup.append(moveLabel);
    moveToTrigger.onchange = () => {
        node.graph?.beforeChange?.();
        node.properties.promptEnvyMoveToTrigger = moveToTrigger.checked;
        node.graph?.afterChange?.();
    };
    for (const id of window.EnvyTrigger.ids()) triggerId.add(new Option(id, id));
    triggerGroup.hidden = !triggerId.options.length;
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
        const row = document.createElement("section");
        const panel = document.createElement("details");
        panel.innerHTML = `<summary>${key === "positive" ? "Positive" : "Negative"} prompt</summary>`;
        panel.hidden = key === "negative" && widget(node, "negative")?.hidden === true && !source.negative?.trim();
        panel.append(row);
        const meter = '<output title="Standard CLIP-L · 75 text tokens plus start and end per chunk"></output>';
        row.innerHTML = `<label><span>Template${meter}</span><textarea aria-label="${key} template"></textarea></label>
            <label><span>Editable preview${meter}</span><textarea aria-label="${key} preview"></textarea></label>`;
        const [template, output] = row.querySelectorAll("textarea");
        // Don't let a click on the panel resize handle activate the first button in its label.
        template.id = "pe-template-" + key;
        template.closest("label").htmlFor = template.id;
        template.onfocus = () => { activeSide = key; };
        templates[key] = template;
        template.value = source[key];
        const addLora = document.createElement("button");
        addLora.type = "button";
        addLora.className = "pe-check pe-lora-add";
        addLora.textContent = "+ LoRA";
        addLora.title = "Search LoRA paths or type <lora: in the template";
        addLora.setAttribute("aria-label", "Add LoRA to " + key);
        row.querySelector("output").before(addLora);
        editTools(template, node, key);
        loraControls(template, api, () => recommendationModel(node, template), enableDragging);
        const suggestions = document.createElement("button");
        suggestions.className = "pe-check";
        suggestions.textContent = "Suggestions";
        suggestions.setAttribute("aria-label", "Suggestions for " + key);
        addLora.before(suggestions);
        suggestions.onclick = event => {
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
            past.length = future.length = 0;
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
    dialog.querySelector("header").after(seedBar);
    button("pairs").onclick = () => openPairs(enableDragging, templates);
    button("library").onclick = () => openLibrary(api, enableDragging, (key, value, append) => {
        templates[key].closest("details").open = true;
        insertSnippet(templates[key], value, append);
    }, activeSide);
    button("dictionary").onclick = () => editWords(app.ui.settings, enableDragging, formatTag);
    button("lists").onclick = () => browseLists(dialog, seed);
    watchWildcards(dialog, status);
    attachImageImport(dialog, button("import-image"), templates, enableDragging, api);
    const connected = node.inputs?.some(input => input.link != null && input.name !== "adapter");
    const connectedHint = "Resolve or Reroll queues the connected prompt inputs only.";
    const count = liveCounts(dialog);
    let resolution;
    let valid = false;
    let hasResolvedPositive = false;
    const past = [], future = [];
    const checkPrompts = attachCritique(dialog, templates, fields, () => valid, enableDragging);
    function checkpointPreview() {
        past.push({...snapshot(), api_sources:apiSources});
        if (past.length > 30) past.shift();
        future.length = 0;
        refresh();
    }
    const refreshWording = editorWording(dialog, templates, fields, checkpointPreview);
    attachStash(dialog, seedBar, templates, fields, checkpointPreview, enableDragging, app.ui.settings);
    let apiSources = [];
    const snapshot = () => ({ seed, positive: fields.positive.value, negative: fields.negative.value });
    function refresh() {
        const busy = Boolean(resolution);
        button("stop-waiting").hidden = !busy;
        for (const select of dialog.querySelectorAll(".pe-plan,.pe-chip button")) select.disabled = busy;
        for (const panel of dialog.querySelectorAll(".pe-lora-panel,.pe-lora-add")) panel.inert = busy;
        checkPrompts();
        button("critique").disabled = button("transfer").disabled = button("memory").disabled = button("import-image").disabled = button("pairs").disabled = button("library").disabled = busy;
        queueMicrotask(count);
        for (const area of dialog.querySelectorAll("[data-seed-editor]")) area.inert = busy;
        const wired = node.inputs?.some(p => p.name === "seed" && p.link != null);
        dialog.querySelector("header span").textContent = externalSeed(node)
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
        for (const el of dialog.querySelectorAll("footer button")) el.disabled = busy;
        execute.disabled = busy || submitting;
        button("cleanup").disabled = busy;
        button("resolve").disabled = button("reroll").disabled = busy;
        button("lock").disabled = busy || !valid;
        button("undo").disabled = busy || !past.length;
        button("redo").disabled = busy || !future.length;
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
    function step(from, to) {
        to.push({...snapshot(), api_sources:apiSources});
        show(from.pop());
    }
    button("recipe").onclick = () => openRecipes(api, enableDragging,
        () => recipeSample({...source, seed}), connected);
    const assignments = {...node.properties.promptEnvyAssignments};
    recipeSelectors(dialog, source, assignments, side => {
        const other = side === "positive" ? "negative" : "positive";
        const keep = valid && side ? {[other]: fields[other].value} : {};
        valid = false;
        past.length = future.length = 0;
        if (connected) refresh();
        else resolve(seed, true, keep);
    });
    let variableTimer, variableRevision = 0;
    const currentPositive = () => hasResolvedPositive ? fields.positive.value : undefined;
    const director = attachDirector(dialog, node, button, () => seed, currentPositive, splitRow, controller.signal, () => {
        variableRevision++;
        valid = false;
        past.length = future.length = 0;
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
    button("undo").onclick = () => step(past, future);
    button("redo").onclick = () => step(future, past);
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
                const draft = {...source, locked:false, broadcast:true, variables:JSON.stringify(director.definitions()),
                    seed:nextSeed, macros:await macroData(api, {...source, locked:false})};
                signal.throwIfAborted();
                const clients = initial ? [] : director.clients().filter(needsSeedJob);
                if (connected || clients.length) {
                    status.textContent = "Waiting for connected inputs…";
                    const result = await queuePreview(app, api, node, draft, clients, signal);
                    nextSeed = result.seed;
                    return result;
                }
                const response = await api.fetchApi("/promptenvy/resolve", {
                    method:"POST", headers:{"Content-Type":"application/json"}, signal,
                    body:JSON.stringify({...draft, includePicks:true, variables:director.definitions()}),
                });
                const result = await response.json();
                if (!response.ok) throw new Error(result.error || "Resolution failed.");
                return result;
            });
            if (signal.aborted || !dialog.open || revision !== variableRevision) return;
            if (externalSeed(node) && !initial) {
                behavior = observed === undefined ? "" : observed === nextSeed ? " · likely FIXED" : " · changed, possibly randomized";
                observed = nextSeed;
            }
            if (!initial && valid) past.push({...snapshot(), api_sources:apiSources});
            if (past.length > 30) past.shift();
            future.length = 0;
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

async function recipeSample(values) {
    return {...values, locked: false, macros: await macroData(api, {...values, locked: false})};
}
