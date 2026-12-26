import {createModal, loadUIStyles, styleClose} from "./ui.js";
import {attachStash, stashConfirmSetting} from "./stash.js";
import {modelPathSetting, modelPathModes, setModelPathMode} from "./model_paths.js";
import { triggers } from "./trigger.js";
import { savedAt } from "./save_notice.js";
import { openApiDebug } from "./api_debug.js";
import { watchTextGenOutputs } from "./textgen_outputs.js";
import { scriptCatalog, scriptContext, scriptOptions } from "./script_search.js";
import { wildcardMatches, wildcardAt } from "./wildcard_search.js";
import { mainMenu } from "./main_menu.js";
import { loraCopyMenu } from "./lora_copy.js";
import { thiefSnapshot, setupThiefReceiver } from "./thief.js";
import { envyLog, envyWarn } from "./console.js";
import { repeaterSelector, setupRepeater, layoutSeeds, needsSeedJob, seedSource, seedSelector, setupSeedNode, watchSeeds, externalSeed, broadcastValue, seedEditor, queuePreview } from "./seeds.js";
import { openLocalAI, attachRewrite } from "./local_ai.js";
import { openCommunity, setupCommunity } from "./community.js";
import { inputTags, modelContext, explainSuggestion, blendSuggestions, familyCheck } from "./recommendations.js";
import { attachCritique } from "./critique.js";
import { openTransfer } from "./transfer.js";
import { openMemory, rememberPicks } from "./memory.js";
import { attachImageImport } from "./image_import.js";
import { monitorSetting, setupInspector, openInspector } from "./inspector.js";
import { populateLoras, loraSearch, loraControls, loraIndex } from "./loras.js";
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

import { configure, matches, normalize, setupWords, personalMatches, editWords } from "./dictionary.js";

import { phraseMatches, loadWording, personalControls, personalIndex, setupHistory, attachHistory, learned, wordingOptions, wordingCounts, preferenceButtons, openVocabulary } from "./history.js";

import { macroData, openPairs, openLibrary, insertSnippet } from "./library.js";

import { cleanBeforePreview, openPrePreviewSettings, openRecipes, recipeSelectors } from "./recipes.js";

const names = ["positive", "negative"];
const widget = (node, name) => node.widgets.find(w => w.name === name);

function apply(node, values, original, transaction = true) {
    if (transaction) node.graph?.beforeChange?.();
    delete node.properties.promptEnvyApiSources;
    if (original) {
        node.properties.promptEnvyOriginal = original;
        if (values.locked) node.properties.promptEnvyLockedText = {
            positive:values.positive, negative:values.negative
        };
    } else {
        delete node.properties.promptEnvyOriginal;
        delete node.properties.promptEnvyLockedText;
    }
    for (const [name, value] of Object.entries(values)) {
        if (name === "recipe") {
            node.properties.promptEnvyRecipe = value;
            continue;
        }
        if (name === "seed" && externalSeed(node)) continue;
        const field = widget(node, name);
        field.value = value;
        field.callback?.(value, app.canvas, node);
    }
    if (transaction) node.graph?.afterChange?.();
    node.setDirtyCanvas(true, true);
}

function copyDirectorRows(rows) {
    // ComfyUI can wrap workflow properties in proxies. Copy the flat settings
    // records into plain objects so the editor can edit them independently.
    return Array.isArray(rows) ? rows.map(row => ({...row})) : [];
}

function attachDirector(dialog, node, button, getSeed, getPositive, splitRow, signal, onChange) {
    const toggle = button("broadcast"), fetchClients = button("fetch");
    const setting = widget(node, "broadcast");
    const main = dialog.querySelector("main");
    const message = dialog.querySelector(".pe-client-status");
    const value = (n, key) => widget(n, key)?.value;
    const group = n => String(value(n, "director") ?? "Main").trim();
    const active = () => (node.graph?._nodes ?? []).filter(n =>
        ["PromptEnvy", "EnvyousClient"].includes(n.comfyClass) && ![2, 4].includes(n.mode) &&
        group(n) === group(node));
    let enabled = !!setting?.value, rows = [], revision = 0, timer;
    const variables = copyDirectorRows(node.properties.promptEnvyVariables);
    const panel = document.createElement("details");
    panel.className = "pe-variables";
    panel.innerHTML = `<summary title="Define shared values once and reuse them in prompts and clients with {{Name}}.">Variables</summary><div class="pe-vars"></div>
        <button type="button">+ Add variable</button> <small role="status"></small>`;
    main.append(panel);
    const list = panel.querySelector(".pe-vars"), notice = panel.querySelector("small");
    let currentValues = {};
    function changed() {
        preview(250);
        onChange();
    }
    function draw() {
        list.replaceChildren();
        for (const item of variables) {
            const line = document.createElement("div");
            line.innerHTML = `<input aria-label="Variable name" placeholder="Hair" maxlength="64">
                <input aria-label="Variable template" placeholder="{silver|black} or __lighting__">
                <span></span><button>Lock</button><button>Reroll</button><button aria-label="Remove variable">×</button>`;
            const [name, template] = line.querySelectorAll("input");
            const [lock, roll, remove] = line.querySelectorAll("button");
            name.value = item.name;
            template.value = item.template;
            name.oninput = () => { item.name = name.value.trim(); changed(); };
            template.oninput = () => { item.template = template.value; changed(); };
            const locked = Object.hasOwn(item, "locked");
            lock.textContent = locked ? "Unlock" : "Lock";
            lock.disabled = !locked;
            template.disabled = roll.disabled = locked;
            lock.onclick = () => {
                if (locked) delete item.locked;
                else item.locked = currentValues[item.name];
                draw();
                changed();
            };
            roll.onclick = () => { item.roll = (item.roll || 0) + 1; changed(); };
            remove.onclick = () => { variables.splice(variables.indexOf(item), 1); draw(); changed(); };
            list.append(line);
        }
        panel.querySelector(":scope > button").disabled = variables.length >= 64;
    }
    panel.querySelector("button").onclick = () => {
        variables.push({name:"", template:""});
        draw();
        list.lastElementChild.querySelector("input").focus();
        changed();
    };
    draw();
    const mappings = copyDirectorRows(node.properties.promptEnvyMappings).map(row => ({source:"", ...row}));
    const mappingPanel = document.createElement("details");
    mappingPanel.className = "pe-variables pe-mappings";
    mappingPanel.innerHTML = `<summary>LoRA mappings</summary>
        <div class="pe-vars"><div>Default family
        <input list="pe-family-options" aria-label="Default family" placeholder="SDXL">
        <datalist id="pe-family-options"></datalist></div></div>
        <div>Replace a LoRA in the client prompt when its target family matches.</div>
        <div class="pe-vars pe-mapping-rows"></div>
        <button>+ Add mapping</button> <small role="status"></small>`;
    const defaultFamily = mappingPanel.querySelector("input");
    defaultFamily.value = node.properties.promptEnvyFamily || "";
    const mappingRows = mappingPanel.querySelector(".pe-mapping-rows");
    const addMapping = mappingPanel.querySelector("button");
    const mappingNotice = mappingPanel.querySelector("small");
    const familyOptions = mappingPanel.querySelector("datalist");
    function families() {
        const options = new Set(["SDXL","Krea2","Krea2 Raw","Krea2 Turbo","Flux","SD1.5","MOSS",defaultFamily.value.trim(),
            ...mappings.map(m => m.family.trim())]);
        familyOptions.replaceChildren(...[...options].filter(Boolean).map(name => new Option(name, name)));
    }
    defaultFamily.oninput = () => { families(); changed(); };
    const hasAlias = item => !item.source && /^[A-Za-z_][\w-]{0,63}$/.test(item.name) &&
        item.family && (item.disabled || item.path);
    function drawMappings() {
        mappingRows.replaceChildren();
        mappings.forEach((item, i) => {
            const line = document.createElement("div");
            line.innerHTML = `<input aria-label="Rule name" placeholder="Rule name" maxlength="100">
                <input aria-label="Mapping family" list="pe-family-options" placeholder="Family">
                <div class="pe-mapping-file">
                    <input aria-label="Source LoRA" placeholder="Source LoRA" autocomplete="off">
                    <select aria-label="Source LoRA matches" hidden></select>
                </div>
                <b aria-hidden="true">→</b>
                <div class="pe-mapping-file">
                    <input aria-label="Replacement LoRA" placeholder="Replacement LoRA" autocomplete="off">
                    <select aria-label="Replacement LoRA matches" hidden></select>
                </div>
                <input type="number" aria-label="Mapping weight" placeholder="1" step="any" min="-1000" max="1000">
                <label title="Omit the source LoRA from the matching client"><input type="checkbox"> Disabled</label>
                <button aria-label="Remove mapping">×</button>`;
            const [name, family, source, path, weight, disabled] = line.querySelectorAll("input");
            const [sourceMatches, pathMatches] = line.querySelectorAll("select");
            name.value = item.name;
            family.value = item.family;
            source.value = item.source;
            source.title = "Use a filename or relative path. Leave blank to keep an existing {{LoRA.Name}} reference.";
            path.value = item.path;
            weight.value = item.weight;
            disabled.checked = item.disabled;
            path.disabled = weight.disabled = item.disabled;
            function update(key, value) {
                const wasAlias = hasAlias(item);
                item[key] = value;
                if (wasAlias || hasAlias(item)) changed();
                else preview(250);
            }
            name.oninput = () => update("name", name.value.trim());
            family.oninput = () => { update("family", family.value.trim()); families(); };
            weight.oninput = () => update("weight", weight.value === "" ? null : weight.valueAsNumber);
            disabled.onchange = () => {
                path.disabled = weight.disabled = disabled.checked;
                pathMatches.hidden = true;
                update("disabled", disabled.checked);
            };
            function searchFile(input, matches, key) {
                async function suggest() {
                    const query = input.value;
                    try {
                        const paths = await loraIndex(api);
                        if (!line.isConnected || input.disabled || input.value !== query) return;
                        const terms = query.toLowerCase().split(/[\s\\/]+/).filter(Boolean);
                        const results = paths.filter(p => terms.every(t => p.key.includes(t))).slice(0,30);
                        matches.replaceChildren(new Option(results.length ? "Choose a match…" : "No matches", ""),
                            ...results.map(p => new Option(p.path, p.path)));
                        matches.hidden = false;
                    } catch { mappingNotice.textContent = "LoRA list unavailable. Enter a relative path."; }
                }
                input.onfocus = suggest;
                input.oninput = () => { update(key, input.value.trim()); suggest(); };
                matches.onchange = () => {
                    if (!matches.value) return;
                    input.value = matches.value;
                    matches.hidden = true;
                    update(key, input.value);
                };
            }
            searchFile(source, sourceMatches, "source");
            searchFile(path, pathMatches, "path");
            line.querySelector("button").onclick = () => {
                mappings.splice(i,1);
                drawMappings();
                if (hasAlias(item)) changed();
                else preview();
            };
            mappingRows.append(line);
        });
        addMapping.disabled = mappings.length >= 256;
        families();
    }
    addMapping.onclick = () => {
        mappings.push({name:"", family:defaultFamily.value.trim(), source:"", path:"", weight:1, disabled:false});
        drawMappings();
        mappingRows.lastElementChild.querySelector("input").focus();
        preview();
    };
    drawMappings();
    const config = () => enabled ? {definitions:variables, mappings, family:defaultFamily.value.trim()} : [];
    function preview(delay = 0) {
        clearTimeout(timer);
        const current = ++revision;
        notice.textContent = "";
        mappingNotice.textContent = "";
        if (!enabled || (!rows.length && !variables.length && !mappings.length)) return;
        for (const line of list.children) {
            line.querySelector("span").textContent = "…";
            const lock = line.querySelector("button");
            lock.disabled = lock.textContent === "Lock";
        }
        for (const row of rows) row.output.value = "Resolving…";
        timer = setTimeout(async () => {
            if (!dialog.open) return;
            const clients = rows.map(({client, input, target}) => ({family:target.value.trim(), name:value(client, "name"), template:input.value,
                seed_mode:externalSeed(client) ? "fixed" : value(client, "seed_mode"), seed_value:broadcastValue(client) ?? value(client, "seed_value")}));
            try {
                const response = await api.fetchApi("/promptenvy/director", {method:"POST",
                    signal:AbortSignal.any([signal, AbortSignal.timeout(30000)]),
                    headers:{"Content-Type":"application/json"}, body:JSON.stringify({
                        seed:getSeed(), clients, variables:config(), director:group(node), director_prompt:getPositive(),
                    })});
                const result = await response.json();
                if (current !== revision) return;
                if (!response.ok) throw new Error(result.error);
                const data = result.clients;
                currentValues = result.values;
                variables.forEach((item, i) => {
                    const line = list.children[i];
                    line.querySelector("span").textContent = currentValues[item.name];
                    line.querySelector("button").disabled = false;
                });
                rows.forEach(({output, panel}, i) => {
                    const client = rows[i].client;
                    if (needsSeedJob(client) && broadcastValue(client) == null) {
                        panel.querySelector("small").textContent = "External Seed: pending";
                        output.value = "Click Resolve to read the connected seed.";
                        return;
                    }
                    output.value = data[i].error ?? data[i].text;
                    panel.querySelector("small").textContent = data[i].error ? "Check client" :
                        (externalSeed(rows[i].client) ? "External" : value(rows[i].client, "seed_mode")) + " · Seed " + data[i].seed;
                    panel.toggleAttribute("data-error", !!data[i].error);
                });
            } catch (error) {
                if (current !== revision) return;
                notice.textContent = mappingNotice.textContent = error.message;
                for (const row of rows) row.output.value = error.message;
            }
        }, delay);
    }
    function discover() {
        const nodes = active();
        const unique = group(node) && nodes.filter(n => n.comfyClass === "PromptEnvy" &&
            (n === node || value(n, "broadcast"))).length === 1;
        const clients = unique ? nodes.filter(n => n.comfyClass === "EnvyousClient" &&
            value(n, "mode") === "Envyous Client") : [];
        const previous = new Map(rows.map(row => [row.client, row]));
        for (const row of rows) row.panel.remove();
        rows = clients.map(client => {
            const panel = document.createElement("details");
            panel.className = "pe-client";
            panel.innerHTML = `<summary><b></b><small></small></summary>
                <div class="pe-vars"><div>Target family <input list="pe-family-options" placeholder="Use default"></div></div>
                <section><label>Template <button type="button" class="pe-check pe-lora-add">+ LoRA</button><textarea></textarea></label>
                <label>Resolved preview<textarea readonly></textarea></label></section>`;
            const name = value(client, "name");
            panel.querySelector("b").textContent = name || "Unnamed client";
            const [input, output] = panel.querySelectorAll("textarea");
            const old = previous.get(client);
            const target = panel.querySelector("input");
            target.setAttribute("aria-label", name + " target family");
            target.value = old?.target.value ?? value(client, "family") ?? "";
            target.oninput = () => preview(250);
            const original = value(client, "template");
            input.value = old && old.input.value !== old.original ? old.input.value : original;
            panel.open = !!old?.panel.open;
            input.setAttribute("aria-label", name + " client template");
            input.title = ["prompt", "text", "loras"].map(field => "{{" + group(node) + "." + field + "}}").join(" · ");
            panel.querySelector(".pe-lora-add").setAttribute("aria-label", "Add LoRA to " + name);
            autocomplete(input, client, "positive", null, true);
            output.setAttribute("aria-label", name + " client preview");
            input.oninput = () => preview(300);
            seedEditor(client, panel, () => preview());
            splitRow(panel.querySelector("section"));
            main.append(panel);
            return {client, panel, input, output, original, target};
        });
        message.textContent = !unique ? "Choose one active director per name." : !rows.length ?
            "No Envyous Clients found for “" + group(node) + "”." :
            group(node) + " · " + rows.length + (rows.length === 1 ? " client" : " clients");
        preview();
    }
    function sync() {
        toggle.setAttribute("aria-checked", String(enabled));
        if (enabled) main.append(panel, mappingPanel);
        else { panel.remove(); mappingPanel.remove(); }
        fetchClients.hidden = message.hidden = !enabled;
        for (const row of rows) row.panel.hidden = !enabled;
        if (enabled) discover();
        else preview();
    }
    toggle.onclick = () => {
        enabled = !enabled;
        node.graph?.beforeChange?.();
        setting.value = enabled;
        setting.callback?.(enabled, app.canvas, node);
        node.graph?.afterChange?.();
        node.setDirtyCanvas(true, true);
        sync();
        onChange();
    };
    fetchClients.onclick = discover;
    sync();
    return {preview, clients: () => enabled ? rows.map(row => row.client) : [], definitions: config, restoreVariables(items) {
        variables.splice(0, variables.length, ...copyDirectorRows(items));
        draw();
        panel.open = true;
        changed();
    }, save() {
        if (!enabled) return;
        node.properties.promptEnvyVariables = copyDirectorRows(variables);
        node.properties.promptEnvyMappings = copyDirectorRows(mappings);
        node.properties.promptEnvyFamily = defaultFamily.value.trim();
        const changed = rows.filter(row => row.input.value !== row.original ||
            row.target.value.trim() !== (value(row.client, "family") || ""));
        if (!changed.length) return;
        node.graph?.beforeChange?.();
        for (const {client, input, target} of changed) {
            const family = widget(client, "family");
            if (family) {
                family.value = target.value.trim();
                family.callback?.(family.value, app.canvas, client);
            }
            const field = widget(client, "template");
            field.value = input.value;
            field.callback?.(field.value, app.canvas, client);
            client.setDirtyCanvas(true, true);
        }
        node.graph?.afterChange?.();
    }};
}

function splitColumns(dialog, library) {
    const key = library ? "PromptEnvy.library.split" : "PromptEnvy.editor.split";
    const rows = dialog.querySelectorAll(library ? "main" : "section");
    const style = document.createElement("style");
    style.textContent = `
        .pe-editor section.pe-split,.pe-library main.pe-split {
            display:grid;gap:0;grid-template-columns:minmax(0,var(--pe-left)) 16px minmax(0,1fr)}
        .pe-split > .pe-grip {display:grid;place-items:center;cursor:col-resize;
            touch-action:none;user-select:none;outline-offset:-3px}
        .pe-grip::before {content:"";height:38px;width:4px;border-radius:4px;background:#8888}
        .pe-grip:is(:hover,:focus-visible,:active)::before {background:#45c78c}
        .pe-editor main,.pe-library .pe-container {container-type:inline-size}
        @container (max-width:630px) {
            .pe-editor section.pe-split,.pe-library main.pe-split {grid-template-columns:1fr;gap:12px}
            .pe-split > .pe-grip {display:none}
        }`;
    dialog.append(style);
    let ratio = 50;
    try { ratio = Number(localStorage.getItem(key)) || 50; } catch {}
    function set(value) {
        ratio = Math.round(Math.max(25, Math.min(75, value)));
        dialog.style.setProperty("--pe-left", "clamp(220px, calc(" + ratio + "% - 8px), 100% - 236px)");
        for (const grip of dialog.querySelectorAll(".pe-grip")) grip.setAttribute("aria-valuenow", ratio);
    }
    function save() {
        try { localStorage.setItem(key, ratio); } catch {}
    }
    function splitRow(row) {
        row.classList.add("pe-split");
        const grip = document.createElement("div");
        grip.className = "pe-grip";
        grip.tabIndex = 0;
        grip.title = "Drag to resize · Double-click to reset";
        grip.setAttribute("role", "separator");
        grip.setAttribute("aria-label", library ? "Snippet columns" : "Template and preview");
        grip.setAttribute("aria-orientation", "vertical");
        grip.setAttribute("aria-valuemin", "25");
        grip.setAttribute("aria-valuemax", "75");
        row.firstElementChild.after(grip);
        grip.setAttribute("aria-valuenow", ratio);
        grip.onpointerdown = event => {
            if (!event.isPrimary || event.button !== 0) return;
            grip.setPointerCapture(event.pointerId);
            event.stopPropagation();
        };
        grip.onpointermove = event => {
            if (!grip.hasPointerCapture(event.pointerId)) return;
            const box = row.getBoundingClientRect();
            set(100 * (event.clientX - box.left) / box.width);
        };
        grip.onlostpointercapture = save;
        grip.ondblclick = () => { set(50); save(); };
        grip.onkeydown = event => {
            if (!["ArrowLeft", "ArrowRight", "Home"].includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            set(event.key === "Home" ? 50 : ratio + (event.key === "ArrowLeft" ? -2 : 2));
            save();
        };
    }
    rows.forEach(splitRow);
    set(ratio);
    return splitRow;
}

function openThiefReadout(node) {
    const slot = node.inputs?.findIndex(input => input.name === "source") ?? -1;
    const source = slot >= 0 ? node.getInputNode(slot) : null;
    const link = source ? node.getInputLink?.(slot) ?? node.graph?.links?.[node.inputs[slot].link] : null;
    const dialog = createModal("Envy Thief · Node data", "pe-thief-readout");
    dialog.style.width = "min(640px,92vw)";
    const output = document.createElement("pre");
    output.style.cssText = "margin:0;max-height:65dvh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text";
    const privateName = /password|secret|api[_\s-]*key|authorization|access[_\s-]*token|credential/i;
    if (source) {
        const widgets = (source.widgets ?? []).filter(widget => widget.type !== "button").map(widget => ({
            name: widget.name,
            value: privateName.test(widget.name) ? "[hidden]" : widget.value,
        }));
        const snapshot = {
            thief: node.properties?.["Name or ID"] || String(node.id),
            source: {id:source.id, title:source.title, type:source.comfyClass ?? source.type},
            connectedOutput: link?.origin_slot ?? null,
            widgets,
            inputs: (source.inputs ?? []).map(({name, type, link}) => ({name, type, link})),
            outputs: (source.outputs ?? []).map(({name, type, links}) => ({name, type, links})),
        };
        const seen = new WeakSet();
        output.textContent = JSON.stringify(snapshot, (key, value) => {
            if (privateName.test(key)) return "[hidden]";
            if (typeof value === "bigint") return String(value);
            if (value && typeof value === "object") {
                if (seen.has(value)) return "[repeated reference]";
                seen.add(value);
            }
            return value;
        }, 2);
    } else {
        output.textContent = "Connect a node output to the thief’s source input.";
    }
    dialog.append(output);
    dialog.addEventListener("close", () => dialog.remove(), {once:true});
    document.body.append(dialog);
    dialog.showModal();
}

function enableDragging(dialog) {
    if (dialog.className !== "pe-editor" && !dialog.matches(".pe-catalog,.pe-history,.pe-library")) {
        editorLayout(dialog, "PromptEnvy." + [...dialog.classList].join(".") + ".layout.v1", false);
    }
    if (dialog.classList.contains("pe-catalog")) editorLayout(dialog, "PromptEnvy.catalog.layout.v1");
    if (dialog.classList.contains("pe-history")) {
        const name = dialog.classList.contains("pe-cache-dashboard") ? "cacheDashboard" :
            dialog.classList.contains("pe-dashboard") ? "dashboard" : "history";
        editorLayout(dialog, "PromptEnvy." + name + ".layout.v1");
    }
    if (dialog.classList.contains("pe-library")) {
        editorLayout(dialog, dialog.classList.contains("pe-pairs") ? "PromptEnvy.pairs.layout.v1" : "PromptEnvy.library.layout.v1");
        splitColumns(dialog, true);
    }
    const header = dialog.querySelector("header");
    if (dialog.matches(".pe-memory,.pe-transfer,.pe-wildcards,.pe-recipes,.pe-vocab,.pe-critique")) {
        styleClose(header.querySelector("button"), "Close " + header.querySelector("strong").textContent);
    }
    header.title = "Drag to move · Double-click to center";
    let drag = null;

    function place(x, y) {
        const { width, height } = dialog.getBoundingClientRect();
        const left = Math.max(0, Math.min(x, window.innerWidth - width));
        const top = Math.max(0, Math.min(y, window.innerHeight - height));
        dialog.style.setProperty("margin", "0", "important");
        dialog.style.setProperty("inset", top + "px auto auto " + left + "px", "important");
    }

    header.onpointerdown = event => {
        if (dialog.classList.contains("expanded") || !event.isPrimary || event.button !== 0 || event.target.closest("button")) return;
        const box = dialog.getBoundingClientRect();
        drag = { id: event.pointerId, x: event.clientX - box.left, y: event.clientY - box.top };
        header.setPointerCapture(event.pointerId);
    };
    header.onpointermove = event => {
        if (drag?.id === event.pointerId) place(event.clientX - drag.x, event.clientY - drag.y);
    };
    header.onlostpointercapture = () => { drag = null; };
    header.ondblclick = event => {
        if (event.target.closest("button")) return;
        dialog.style.removeProperty("margin");
        dialog.style.removeProperty("inset");
    };

    function constrain() {
        if (!dialog.style.margin) return;
        const box = dialog.getBoundingClientRect();
        place(box.left, box.top);
    }
    const observer = new ResizeObserver(constrain);
    observer.observe(dialog);
    window.addEventListener("resize", constrain);
    dialog.addEventListener("close", () => {
        observer.disconnect();
        window.removeEventListener("resize", constrain);
    }, { once: true });
}

function highlight(field, layer) {
    const pattern = /(^\s*#.*)|(<lora(?:-off)?:[^>\n]+>)|(__[\w./-]+?__|\{\{\w+\}\}|\$\{\w+\})|(\d+(?:\.\d+)?::|:[+-]?\d+(?:\.\d+)?(?=\)))|("(?:\\.|[^"\\\n])*"|\\[()])|([()])/gim;
    const labels = ["Comment (skipped during resolution)", "LoRA tag", "Wildcard or input", "Weight"];
    const fragment = document.createDocumentFragment();
    let offset = 0;
    const pairs = [];
    const caret = document.activeElement === field && field.selectionStart === field.selectionEnd
        ? field.selectionStart : -1;
    const active = field.value[caret - 1] === ")" ? caret - 1 :
        field.value[caret] === "(" ? caret : field.value[caret - 1] === "(" ? caret - 1 : caret;
    const phrases = phraseMatches(field.value, field.dataset.wordingSide);
    function plain(end) {
        for (const item of phrases) {
            if (item.start < offset || item.end > end) continue;
            fragment.append(field.value.slice(offset, item.start));
            const mark = document.createElement("span");
            mark.className = "pe-wording-mark";
            mark.textContent = field.value.slice(item.start, item.end);
            mark.title = "Click for “" + item.target + "”";
            fragment.append(mark);
            offset = item.end;
        }
        fragment.append(field.value.slice(offset,end));
    }
    for (const match of field.value.matchAll(pattern)) {
        if (match[5]) continue;
        plain(match.index);
        const token = document.createElement("span");
        const kind = match.slice(1).findIndex(part => part !== undefined);
        token.title = labels[kind] ?? "Unmatched parenthesis";
        token.className = "pe-token-" + kind;
        if (match[6]) {
            if (match[0] === "(") pairs.push({token, index:match.index});
            else if (pairs.length) {
                const opening = pairs.pop();
                for (const mark of [opening.token, token]) {
                    mark.className = "pe-pair pe-depth-" + (pairs.length % 3);
                    mark.title = "Matching parentheses";
                    if (active === opening.index || active === match.index) mark.classList.add("pe-pair-active");
                }
            }
        }
        token.textContent = match[0];
        fragment.append(token);
        offset = match.index + match[0].length;
    }
    plain(field.value.length);
    fragment.append("\n");
    layer.replaceChildren(fragment);
    layer.scrollTop = field.scrollTop;
}

// Keep learned tags scoped to one node and the lifetime of this page.
const historyByNode = new WeakMap();
const vocabulary = {
    positive: [
        ["portrait face headshot fashion", "soft window light", "shallow depth of field", "studio lighting", "catchlights", "85mm lens"],
        ["landscape mountains forest nature", "soft morning mist", "golden hour", "wide angle", "atmospheric perspective", "sunset"],
        ["city cyberpunk night", "neon lights", "rainy streets", "cinematic lighting", "long exposure"],
        ["illustration anime painting", "watercolor", "ink outlines", "soft shading", "pastel colors", "digital painting"],
        ["photography photo", "film grain", "natural light", "sharp focus", "soft lighting", "high contrast"],
        ["", "portrait", "landscape", "cinematic composition", "volumetric lighting", "rim lighting", "depth of field"],
    ],
    negative: [
        ["", "blurry", "low resolution", "watermark", "text", "jpeg artifacts", "overexposed", "underexposed", "noise"],
        ["portrait", "extra fingers", "distorted face", "bad anatomy", "poorly drawn hands"],
    ],
};

function remember(node, side, value) {
    if (!historyByNode.has(node)) historyByNode.set(node, {positive: [], negative: []});
    const history = historyByNode.get(node)[side];
    const tags = value.toLowerCase().split(/[,\n]/).map(t => t.trim())
        .filter(t => /^[\p{L}\p{N}][\p{L}\p{N} '-]{1,47}$/u.test(t)).slice(0, 32);
    if (tags.length) history.unshift(new Set(tags));
    history.length = Math.min(30, history.length);
}

const maxId = "PromptEnvy.Autocomplete.MaxSuggestions";
const spacesId = "PromptEnvy.Autocomplete.RemoveUnderscores";
function formatTag(tag) {
    return app.ui.settings.getSettingValue(spacesId) ? tag.replaceAll("_", " ") : tag;
}

function suggestionLimit() {
    const value = Number(app.ui.settings.getSettingValue(maxId));
    return Number.isFinite(value) && value > 0 ? Math.min(50, Math.max(1, Math.floor(value))) : 6;
}

const communityByNode = new WeakMap();

function activeCommunity(node, side, context) {
    const active = communityByNode.get(node);
    if (!active || side !== "positive") return;
    const rating = app.ui.settings.getSettingValue("PromptEnvy.Community.MaximumRating") || "PG";
    if (context.ambiguous || active.model !== context.model || active.rating !== rating) {
        communityByNode.delete(node);
        return;
    }
    return active;
}

function editorSuggestions(node, side, used, upstream, context) {
    const history = [];
    learned(app, side, used, (tag, score, row) => history.push({...row, score}), upstream, context);
    const active = activeCommunity(node, side, context);
    const influence = key => Number(app.ui.settings.getSettingValue("PromptEnvy.Community." + key) ?? 50) / 100;
    const combined = blendSuggestions(history, active?.page.lab, used, upstream, influence("Overlap"), influence("Learned"));
    const weight = Number(app.ui.settings.getSettingValue("PromptEnvy.History.Personal") ?? 50) / 100;
    return blendSuggestions(combined, personalIndex(node, side), used, upstream, weight, weight, true);
}

async function suggestInstalledLoras(panel, list, field, active, context) {
    const stats = active.page.lab.loras;
    if (!stats.length) return;
    const section = document.createElement("section");
    list.append(section);
    try {
        const response = await api.fetchApi("/promptenvy/history", {
            method:"POST", headers:{"Content-Type":"application/json"},
            body:JSON.stringify({action:"lora_versions", versions:stats.map(s => s.version)}),
        });
        if (!response.ok) throw Error();
        const files = await response.json();
        for (const stat of stats) {
            const file = files[stat.version];
            if (!file || /[<>:{}|\r\n]/.test(file.name)) continue;
            const path = file.name.replaceAll("\\", "/");
            if (field.value.replaceAll("\\", "/").toLowerCase().includes(":" + path.toLowerCase() + ":")) continue;
            const check = familyCheck(file.base, active.page.model.base, context.family);
            if (check === "Potential mismatch") continue;
            const button = document.createElement("button");
            button.style.cssText = "display:block;white-space:normal;overflow-wrap:anywhere;margin:10px 0 4px";
            button.textContent = "+ LoRA · " + path;
            button.onclick = () => {
                panel.close();
                insertSnippet(field, "<lora:" + path + ":" + (stat.mean ?? 1) + ">", true);
            };
            const reason = document.createElement("small");
            reason.textContent = check + " · " + stat.images + " images · " +
                (stat.mean == null ? "No weights · default 1" : "mean " + stat.mean + " from " + stat.recorded);
            section.append(button, reason);
        }
        if (!section.childElementCount) section.textContent = "No new local LoRA matches. Run Civitai lookup in the LoRA browser to match versions.";
    } catch {
        section.textContent = "Local LoRA matches unavailable.";
    }
}

function showRecommendations(field, side, node, used, context, upstream) {
    const results = editorSuggestions(node, side, used, upstream, context);
    const active = activeCommunity(node, side, context);
    const reopen = () => {
        panel.close();
        showRecommendations(field, side, node, used, context, upstream);
    };
    const panel = document.createElement("dialog");
    panel.className = "pe-editor pe-lists pe-recommendations";
    panel.innerHTML = `<header><strong></strong><button>Done</button></header>
        <p></p><div style="overflow:auto;min-height:0"></div>`;
    panel.querySelector("strong").textContent = "Suggestions · " + side;
    const community = document.createElement("button");
    community.textContent = "Community";
    community.onclick = () => openCommunity(api, context, enableDragging, app.ui.settings,
        side === "positive" ? (page, name, rating) => {
            communityByNode.set(node, {page, name, rating, model:context.model});
            reopen();
        } : null).addEventListener("close", () => {
            if (panel.open && active && !activeCommunity(node, side, context)) reopen();
        });
    panel.querySelector("header").append(community);
    const ai = document.createElement("button");
    ai.textContent = "Local AI";
    ai.onclick = () => openLocalAI(api, field, side, results, enableDragging, value => {
        panel.close();
        field.setSelectionRange(0, field.value.length);
        insertSnippet(field, value, false);
    }, editorLayout);
    panel.querySelector("header").append(ai);
    const hint = panel.querySelector("p");
    personalControls(panel, node, side, api, reopen);
    hint.textContent = [context.model || (context.ambiguous ? "Multiple models" : "Model unknown"),
        context.label ? "Director · " + context.label : context.family && "Inferred · " + context.family,
        upstream.size && upstream.size + " upstream tags"].filter(Boolean).join(" · ");
    const list = panel.querySelector("div");
    if (active) {
        const off = document.createElement("button");
        off.textContent = "Disable community";
        off.onclick = () => { communityByNode.delete(node); reopen(); };
        hint.append(" · " + active.name + " · " + active.rating + " ", off);
        if (!results.length) list.textContent = "No new tag matches. Try another prompt or check influence settings.";
        suggestInstalledLoras(panel, list, field, active, context);
    } else if (!results.length && personalIndex(node, side)) {
        list.textContent = "No new personal matches. Try another tag or check Personal training influence.";
    } else if (!results.length) list.textContent = Number(app.ui.settings.getSettingValue("PromptEnvy.History.Learning")) ?
        "No new tags from recent history for this prompt. Try recording and rating more runs." :
        "Set History influence above zero in PromptEnvy settings to use recorded prompts.";
    for (const row of results.slice(0, suggestionLimit())) {
        const option = document.createElement("button");
        option.style.cssText = "display:block;margin:10px 0 4px;white-space:normal";
        option.textContent = formatTag(row.tag);
        option.onclick = () => {
            panel.close();
            insertSnippet(field, option.textContent, true);
        };
        const reason = document.createElement("small");
        reason.textContent = explainSuggestion(row);
        list.append(option, reason);
    }
    panel.querySelector("button").onclick = () => panel.close();
    panel.onclose = () => panel.remove();
    document.body.append(panel);
    panel.showModal();
    enableDragging(panel);
}

function recommendationModel(node, field) {
    const editor = field?.closest(".pe-editor");
    const active = editor?.querySelector('[data-action="broadcast"]')?.getAttribute("aria-checked") === "true";
    return modelContext(node, active ? editor.querySelector('[aria-label="Default family"]')?.value : "");
}

function predict(node, side, text, end, manual, field) {
    const left = text.slice(0, end);
    const fragment = left.slice(Math.max(left.lastIndexOf(","), left.lastIndexOf("\n")) + 1).trimStart();
    if ((!manual && fragment.length < 2) || !/^[\p{L}\p{N}_ '-]*$/u.test(fragment)
        || (end < text.length && !/^[ \t]*(?:,|\n|$)/.test(text.slice(end)))) return;
    const query = normalize(fragment);
    const context = (left.slice(0, left.length - fragment.length) + text.slice(end)).toLowerCase();
    const used = new Set(context.split(/[,\n]/).map(t => normalize(t.trim())));
    const upstream = inputTags(node, side, text);
    const words = new Set([context, ...upstream].join(" ").match(/[\p{L}\p{N}]+/gu));
    const scores = new Map();
    function add(term, score) {
        if (term.startsWith(query) && term !== query && !used.has(term))
            scores.set(term, (scores.get(term) ?? 0) + score);
    }
    for (const [keys, ...terms] of vocabulary[side]) {
        const relevant = keys.split(" ").some(key => words.has(key));
        for (const term of terms) add(term, relevant ? 5 : 1);
    }
    for (const tags of historyByNode.get(node)?.[side] ?? []) {
        const related = Array.from(tags).some(tag => used.has(tag));
        for (const term of tags) add(term, related ? 8 : 2);
    }
    const reasons = new Map();
    if (personalIndex(node, side) || communityByNode.has(node) || app.ui.settings.getSettingValue("PromptEnvy.History.Learning")) {
        for (const row of editorSuggestions(node, side, used, upstream, recommendationModel(node, field))) {
            add(row.tag, row.score);
            if (scores.has(row.tag)) reasons.set(row.tag, row);
        }
    }
    const limit = suggestionLimit();
    const preferred = [];
    for (const {tag, key} of personalMatches(query)) {
        if (used.has(key)) continue;
        preferred.push(tag);
        scores.delete(key);
        if (preferred.length === limit) break;
    }
    const seen = new Set([...scores.keys(), ...preferred.map(normalize)]);
    for (const {tag, key} of matches(query)) {
        if (key === query || used.has(key) || seen.has(key)) continue;
        scores.set(tag, 1);
        seen.add(key);
        if (seen.size >= limit) break;
    }
    const terms = Array.from(scores.keys()).sort((a, b) => scores.get(b) - scores.get(a));
    if (preferred.length || terms.length) return {reasons, terms: preferred.concat(terms).slice(0, limit), start: end - fragment.length};
}

const connectedFields = new WeakSet();

function autocomplete(field, node, side, beforeWording, wildcardOnly = false) {
    const wordingOnly = !!beforeWording;
    if (!(field instanceof HTMLTextAreaElement) || connectedFields.has(field)) return;
    connectedFields.add(field);
    const trigger = field.closest("label")?.querySelector(".pe-lora-add");
    const showLoras = !wordingOnly && (!wildcardOnly || node?.comfyClass === "EnvyousClient");
    const suggestLora = showLoras ? loraSearch(field, api, suggestionLimit, trigger, enableDragging) : () => false;
    const menu = document.createElement("div");
    menu.className = "pe-suggestions";
    menu.style.cssText = "position:fixed;z-index:2147483647;background:var(--comfy-menu-bg,#222);" +
        "color:var(--input-text,#eee);padding:6px;border:1px solid #888;border-radius:8px;" +
        "max-width:90vw;max-height:35vh;overflow:auto;font:13px monospace";
    let index = 0, choices, loading, ordinary, accepting = false;
    function close() {
        scriptRequest++;
        menu.remove();
        menu.replaceChildren();
    }
    function position() {
        const rect = field.getBoundingClientRect();
        menu.style.left = Math.max(0, Math.min(rect.left, innerWidth - menu.offsetWidth)) + "px";
        const y = rect.bottom + menu.offsetHeight <= innerHeight ? rect.bottom : rect.top - menu.offsetHeight;
        menu.style.top = Math.max(0, y) + "px";
    }
    function select(i) {
        const options = menu.children;
        index = (i + options.length) % options.length;
        Array.from(options).forEach((button, n) => {
            button.style.background = n === index ? "#28744e" : "transparent";
            button.style.color = n === index ? "white" : "inherit";
        });
        options[index].scrollIntoView({block: "nearest"});
    }
    async function load() {
        loading = true;
        try {
            const response = await api.fetchApi("/promptenvy/wildcards", {cache: "no-store"});
            if (!response.ok) throw new Error();
            const list = await response.json();
            if (!Array.isArray(list) || !list.every(n => typeof n === "string")) throw new Error();
            choices = list;
        } catch {
            choices = null;
        } finally {
            loading = false;
            if (!ordinary && menu.isConnected && document.activeElement === field) suggest();
        }
    }
    let scriptRequest = 0;
    async function offerScript(ctx) {
        const request = ++scriptRequest;
        const text = field.value;
        let result;
        try {
            result = scriptOptions(ctx, await scriptCatalog(api), suggestionLimit());
        } catch {
            if (request === scriptRequest) envyWarn("Could not load script suggestions");
            return;
        }
        if (!result || request !== scriptRequest || field.value !== text ||
            field.selectionEnd !== ctx.end || document.activeElement !== field) return;
        ordinary = false;
        menu.append(document.createTextNode(result.hint));
        for (const {label, value, next} of result.options) {
            const button = document.createElement("button");
            button.type = "button";
            button.style.cssText = "display:block;width:100%;text-align:left;padding:6px;border:0;font:inherit;cursor:pointer";
            button.textContent = label;
            button.onpointerdown = event => event.preventDefault();
            button.onclick = button.onEnter = () => {
                if (field.value !== text) return close();
                const suffix = text.slice(ctx.end);
                const insert = value.endsWith(", ") && /^\s*[,)]/.test(suffix) ? value.slice(0,-2) : value;
                field.setRangeText(insert, ctx.start, ctx.end, "end");
                close();
                accepting = true;
                try { field.dispatchEvent(new Event("input", {bubbles:true})); }
                finally { accepting = false; }
                if (next && insert === value) suggest();
            };
            menu.append(button);
        }
        (field.closest("dialog") || document.body).append(menu);
        position();
        if (menu.children.length) select(0);
    }
    function suggest(manual = false) {
        close();
        const end = field.selectionEnd;
        if (field.selectionStart !== end || field.disabled || field.readOnly) return;
        if (/^[ \t]*#/.test(field.value.slice(field.value.lastIndexOf("\n", end - 1) + 1, end))) return;
        const script = !wordingOnly && scriptContext(field.value, end);
        if (script) return void offerScript(script);
        if (suggestLora()) return;
        const prefix = !wordingOnly && wildcardAt(field.value, end);
        ordinary = !prefix;
        if (wildcardOnly && ordinary) return;
        const hits = prefix ? [] : phraseMatches(field.value, side).filter(m => m.start < end && end <= m.end);
        const prediction = hits.length ? {start:hits[0].start, stop:hits[0].end, terms:hits.slice(0,suggestionLimit()).map(m=>m.target)} :
            ordinary && !wordingOnly && predict(node, side, field.value, end, manual, field);
        if (wordingOnly && !hits.length) return;
        if (ordinary && !prediction) return;
        (field.closest("dialog") || document.body).append(menu);
        if (!ordinary && !choices) {
            if (choices === undefined && !loading) load();
            menu.textContent = loading ? "Loading wildcards…" : "Wildcard list unavailable. Restart ComfyUI and refresh.";
        } else {
            const matches = prediction?.terms ?? wildcardMatches(choices, prefix.query, suggestionLimit());
            if (!matches.length) menu.textContent = choices.length ? "No matching wildcards" : "No wildcard files found";
            for (const name of matches) {
                const option = document.createElement("button");
                option.type = "button";
                option.textContent = ordinary ? formatTag(name) : "__" + name + "__";
                option.style.cssText = "display:block;width:100%;text-align:left;padding:6px;border:0;font:inherit;cursor:pointer";
                const reason = prediction?.reasons?.get(normalize(name));
                if (reason) option.title = explainSuggestion(reason);
                option.onpointerdown = event => event.preventDefault();
                function accept(comma) {
                    if (hits.length) beforeWording?.();
                    let stop = prediction?.stop ?? prefix?.stop ?? end;
                    let insertion = option.textContent;
                    if (comma && !hits.length && !wildcardOnly) {
                        const separator = field.value.slice(stop).match(/^[ \t]*(?:,[ \t]*)?/)[0];
                        stop += separator.length;
                        insertion += field.value[stop] === "\n" ? "," : ", ";
                    }
                    field.setRangeText(insertion, prediction?.start ?? prefix.start, stop, "end");
                    close();
                    accepting = true;
                    try {
                        field.dispatchEvent(new Event("input", {bubbles: true}));
                    } finally {
                        accepting = false;
                    }
                };
                option.onclick = () => accept(true);
                option.onEnter = () => accept(false);
                menu.append(option);
            }
        }
        position();
        if (menu.children.length) select(0);
    }
    field.addEventListener("pe-wildcards", event => {
        choices = event.detail;
        if (!ordinary && menu.isConnected && document.activeElement === field) suggest();
    });
    field.addEventListener("focus", () => {
        if (!loading) choices = undefined;
        loadWording(api);
    });
    function dictionaryReady() {
        if (document.activeElement === field && !field.closest("[inert]")) suggest();
    }
    field.addEventListener("focus", () => {
        document.addEventListener("promptenvy-dictionary", dictionaryReady);
        document.addEventListener("promptenvy-wording", dictionaryReady);
    });
    field.addEventListener("blur", () => {
        document.removeEventListener("promptenvy-dictionary", dictionaryReady);
        document.removeEventListener("promptenvy-wording", dictionaryReady);
        close();
    });
    field.addEventListener("click", () => suggest());
    field.addEventListener("input", event => {
        if (accepting || event.isComposing) return close();
        suggest();
    });
    field.addEventListener("keydown", event => {
        if (event.isComposing) return;
        if (event.ctrlKey && event.code === "Space") {
            suggest(true);
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }
        if (!menu.isConnected) return;
        if (ordinary && (event.key === "Enter" || event.shiftKey || event.ctrlKey || event.metaKey)) {
            close();
            return;
        }
        const count = menu.children.length;
        if (event.key === "Escape") close();
        else if (count && event.key === "ArrowDown") select(index + 1);
        else if (count && event.key === "ArrowUp") select(index - 1);
        else if (count && event.key === "Tab") menu.children[index].click();
        else if (count && event.key === "Enter") menu.children[index].onEnter();
        else {
            if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) close();
            return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);
}

function editorWording(dialog, templates, fields, checkpoint) {
    attachRewrite(dialog, templates, fields, api, checkpoint,
        (text, options) => wordingCounts(api, app, text, options), editorLayout, app.ui.settings);
    loadWording(api);
    const popup = document.createElement("div");
    popup.popover = "auto";
    popup.className = "pe-wording-review";
    popup.setAttribute("role", "region");
    popup.setAttribute("aria-label", "Wording suggestions");
    dialog.append(popup);
    let active;
    function clear() {
        if (active) highlight(active.field, active.layer);
        active = null;
        popup.hidePopover();
    }
    popup.addEventListener("beforetoggle", event => {
        if (event.newState === "closed" && active) {
            highlight(active.field, active.layer);
            active = null;
        }
    });
    dialog.addEventListener("close", clear, {once:true});
    const controls = [];
    for (const [side, template] of Object.entries(templates)) {
        for (const field of [template, fields[side]]) {
            const layer = field.previousElementSibling;
            field.dataset.wordingSide = side;
            if (field !== template) autocomplete(field, null, side, checkpoint);
            const paint = () => highlight(field, layer);
            document.addEventListener("promptenvy-wording", paint);
            dialog.addEventListener("close", () => document.removeEventListener("promptenvy-wording", paint), {once:true});
            paint();
            const trigger = document.createElement("button");
            trigger.type = "button";
            trigger.className = "pe-check";
            trigger.textContent = "Wording";
            trigger.setAttribute("aria-label", "Check " + side + " wording in " + (field === template ? "template" : "preview"));
            field.closest("label").querySelector("output").before(trigger);
            controls.push({field, trigger});
            field.addEventListener("input", () => { if (active?.field === field) clear(); });
            trigger.onclick = async event => {
                event.preventDefault();
                const text = field.value;
                const token = active = {field, layer};
                const current = () => active === token && field.value === text && !field.disabled && dialog.open;
                popup.innerHTML = '<button type="button">Dismiss</button><button data-vocab type="button">Vocabulary</button><p aria-live="polite"></p>';
                popup.querySelector("button").onclick = clear;
                popup.querySelector("[data-vocab]").onclick = () => {
                    clear();
                    openVocabulary(api, enableDragging, side, () => trigger.click());
                };
                const note = popup.querySelector("p");
                note.textContent = "Checking saved prompts…";
                popup.showPopover();
                const box = trigger.getBoundingClientRect();
                popup.style.left = Math.max(6, Math.min(box.left, innerWidth - popup.offsetWidth - 8)) + "px";
                const top = Math.min(box.bottom + 32, innerHeight * .55);
                popup.style.top = top + "px";
                popup.style.maxHeight = (innerHeight - top - 10) + "px";
                try {
                    await loadWording(api);
                    const matches = phraseMatches(text, side);
                    const options = matches.length ? matches.slice(0,3).map(m => ({
                        ...m, label:text.slice(m.start,m.end) + " → " + m.target,
                        evidence:m.kind === "prefer" ? "Preferred wording" : "Personal synonym",
                        text:text.slice(0,m.start) + m.target + text.slice(m.end)
                    })) : await wordingOptions(api, text, side);
                    if (!current()) return;
                    if (!options.length) {
                        note.textContent = "No repeated tags or similar phrases found in history.";
                        return;
                    }
                    if (!matches.length) {
                        const marked = new Set(options.flatMap(option => option.indices));
                        layer.replaceChildren();
                        text.split(",").forEach((part, index) => {
                            if (index) layer.append(",");
                            if (!marked.has(index)) return layer.append(part);
                            const mark = document.createElement("span");
                            mark.className = "pe-wording-mark";
                            mark.textContent = part;
                            layer.append(mark);
                        });
                        layer.append("\n");
                        layer.scrollTop = field.scrollTop;
                    }
                    const {counts, family} = await wordingCounts(api, app, text, options);
                    if (!current()) return;
                    note.textContent = family + (counts ? " · Full prompt tokens" : " · Token counts unavailable");
                    options.forEach((option, i) => {
                        const choice = document.createElement("button");
                        choice.type = "button";
                        choice.textContent = option.label;
                        if (counts) choice.append(" · " + counts[0].tokens + " → " + counts[i+1].tokens);
                        const detail = document.createElement("small");
                        detail.textContent = option.evidence;
                        choice.append(detail);
                        choice.onclick = () => {
                            if (!current()) return;
                            if (field !== template) checkpoint();
                            clear();
                            field.focus();
                            field.setRangeText(option.text, 0, text.length, "end");
                            field.dispatchEvent(new Event("input", {bubbles:true}));
                        };
                        popup.append(choice);
                        preferenceButtons(api, popup, option, side, () => {
                            if (current()) { clear(); trigger.click(); }
                        });
                    });
                } catch (error) {
                    if (current()) note.textContent = error.message;
                }
            };
        }
    }
    return () => {
        for (const {field, trigger} of controls) trigger.disabled = field.disabled;
        if (active && active.field.disabled) clear();
    };
}

function editTools(field, node, side) {
    const wrap = document.createElement("div");
    wrap.className = "pe-code";
    field.before(wrap);
    const layer = document.createElement("div");
    layer.setAttribute("aria-hidden", "true");
    wrap.append(layer, field);
    field.spellcheck = false;
    field.title = (side ? "Ctrl+Space for tags or type __ for wildcards. " : "") + "Select text and press Ctrl/⌘ + ↑ or ↓ to change emphasis";
    const hint = field.title;
    if (side) autocomplete(field, node, side);
    field.addEventListener("input", () => highlight(field, layer));
    for (const event of ["selectionchange", "focus", "blur"]) {
        field.addEventListener(event, () => {
            if (/[()]/.test(field.value)) highlight(field, layer);
        });
    }
    field.onscroll = () => { layer.scrollTop = field.scrollTop; };
    field.onmousemove = event => {
        const token = Array.from(layer.children).find(span =>
            Array.from(span.getClientRects()).some(rect =>
                event.clientX >= rect.left && event.clientX <= rect.right &&
                event.clientY >= rect.top && event.clientY <= rect.bottom));
        field.title = token?.title ?? hint;
    };
    field.onkeydown = e => {
        if (e.isComposing) return;
        const arrow = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
        if ((e.ctrlKey || e.metaKey) && arrow && field.selectionStart !== field.selectionEnd) {
            const selected = field.value.slice(field.selectionStart, field.selectionEnd);
            const match = selected.match(/^\(([\s\S]+):([+-]?\d+(?:\.\d+)?)\)$/);
            const weight = Number(match?.[2] ?? 1) + arrow / 10;
            if (!Number.isFinite(weight)) return;
            field.setRangeText("(" + (match?.[1] ?? selected) + ":" + Number(weight.toFixed(4)) + ")",
                field.selectionStart, field.selectionEnd, "select");
            field.dispatchEvent(new Event("input", {bubbles: true}));
        } else return;
        e.preventDefault();
        e.stopPropagation();
    };
    highlight(field, layer);
    return () => highlight(field, layer);
}

const sizeSetting = "PromptEnvy.Windows.RememberSize";
const placementSetting = "PromptEnvy.Windows.RememberPlacement";
const logSetting = "PromptEnvy.LoRAs.DisplayLoaded";
const forceSetting = "PromptEnvy.LoRAs.ForcePopulate";

const toggleStates = new Map();
function toggleChanged(id, name, enabled) {
    const previous = toggleStates.get(id);
    toggleStates.set(id, enabled);
    if (typeof previous !== "boolean" || previous === enabled) return false;
    announceSetting(id, name, enabled);
    return true;
}

function announceSetting(id, name, enabled, silent = false) {
    if (typeof enabled !== "boolean") return;
    if (!silent) envyLog(name + ": " + (enabled ? "ACTIVATED" : "DEACTIVATED"));
    api.fetchApi("/promptenvy/setting", {method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({key:id.split(".").at(-1), enabled, silent, client_id:api.clientId})})
        .then(response => { if (!response.ok) throw Error("Restart ComfyUI to enable console updates."); })
        .catch(error => envyWarn("setting", error));
}

function editorLayout(dialog, key = "PromptEnvy.editor.layout.v1", rememberPanels = true) {
    const panels = rememberPanels ? Array.from(dialog.querySelectorAll("details")) : [];
    const expand = dialog.querySelector("[data-action=expand]");
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
    const rememberSize = app.ui.settings.getSettingValue(sizeSetting) !== false;
    const rememberPlacement = app.ui.settings.getSettingValue(placementSetting) !== false;
    if (!rememberPlacement) delete prefs.inset;
    function save() {
        if ((!dialog.open && !dialog.matches(":popover-open")) || dialog.classList.contains("expanded")) return;
        prefs = {
            width: rememberSize ? dialog.style.width : undefined, height: rememberSize ? dialog.style.height : undefined,
            inset: rememberPlacement ? dialog.style.inset : undefined, open: panels.map(panel => panel.open),
        };
        try { localStorage.setItem(key, JSON.stringify(prefs)); } catch {}
    }
    if (rememberSize) for (const prop of ["width", "height"]) {
        if (/^[\d.]+px$/.test(prefs[prop])) dialog.style[prop] = prefs[prop];
    }
    if (prefs.inset) {
        dialog.style.setProperty("margin", "0", "important");
        dialog.style.setProperty("inset", prefs.inset, "important");
    }
    panels.forEach((panel, i) => {
        panel.open = prefs.open?.[i] ?? !dialog.classList.contains("pe-catalog");
        panel.ontoggle = save;
    });
    if (expand) expand.onclick = () => {
        const expanded = dialog.classList.toggle("expanded");
        expand.textContent = expanded ? "Exit focus" : "Focus";
        if (expanded) {
            dialog.style.removeProperty("margin");
            dialog.style.removeProperty("inset");
        } else if (prefs.inset) {
            dialog.style.setProperty("margin", "0", "important");
            dialog.style.setProperty("inset", prefs.inset, "important");
        }
        window.dispatchEvent(new Event("resize"));
    };
    const observer = new MutationObserver(save);
    observer.observe(dialog, {attributes: true, attributeFilter: ["style"]});
    if (dialog.popover) return () => {
        save();
        observer.disconnect();
    };
    dialog.addEventListener("close", () => observer.disconnect(), {once: true});
}

const encoderId = "PromptEnvy.Tokens.Encoder";
const filenameId = "PromptEnvy.Tokens.SentencePieceFile";
const budgetId = "PromptEnvy.Tokens.Budget";
const families = ["CLIP-L", "LongCLIP", "Qwen 2.5 / 3 / VL / Krea 2", "Qwen 3.5",
    "T5-XXL", "UMT5-XXL", "Gemma 2"];

function liveCounts(dialog) {
    const fields = Array.from(dialog.querySelectorAll("textarea"));
    const badges = Array.from(dialog.querySelectorAll("output"));
    let timer, controller;
    function schedule() {
        clearTimeout(timer);
        controller?.abort();
        const signal = (controller = new AbortController()).signal;
        const setting = id => app.ui.settings.getSettingValue(id);
        const family = setting(encoderId) || "CLIP-L";
        const filename = (setting(filenameId) || "").trim();
        const label = family === families[2] ? "Qwen 2.5/3" : family;
        const capacity = {"CLIP-L": 75, LongCLIP: 246}[family];
        const budget = capacity || Math.max(0, Math.floor(Number(setting(budgetId)) || 0));
        const texts = fields.map(field => field.disabled ? "" : field.value);
        badges.forEach((badge, i) => {
            badge.title = family + " · Text only, excluding special tokens, padding and chat templates";
            badge.textContent = fields[i].disabled ? "—" : label + " …";
            badge.dataset.level = "";
        });
        timer = setTimeout(async () => {
            try {
                const response = await api.fetchApi("/promptenvy/tokens", {
                    method: "POST", headers: {"Content-Type": "application/json"},
                    body: JSON.stringify({texts, family, filename}), signal,
                });
                if (!response.ok) throw new Error();
                const result = await response.json();
                if (signal.aborted) return;
                badges.forEach((badge, i) => {
                    if (fields[i].disabled) return;
                    const {tokens, chunks} = result[i];
                    const over = capacity ? chunks > 1 : budget && tokens > budget;
                    badge.textContent = label + " " + tokens + (budget ? " / " + budget : " tokens")
                        + (capacity && chunks > 1 ? " · " + chunks + " chunks" : "");
                    badge.dataset.level = over ? "over" : budget && tokens >= budget * 0.86 ? "near" : "ok";
                });
            } catch {
                if (!signal.aborted) badges.forEach(badge => { badge.textContent = label + " unavailable";
                    badge.title = "Check the ComfyUI version and local tokenizer files. For Gemma 2 or UMT5, check the SentencePiece filename setting."; });
            }
        }, 300);
    }
    document.addEventListener("promptenvy-encoder", schedule);
    dialog.addEventListener("close", () => document.removeEventListener("promptenvy-encoder", schedule), {once: true});
    dialog.addEventListener("input", schedule);
    dialog.addEventListener("close", () => { clearTimeout(timer); controller?.abort(); }, {once: true});
    return schedule;
}

const watchId = "PromptEnvy.Wildcards.Watch";

function watchWildcards(editor, status) {
    if (!app.ui.settings.getSettingValue(watchId)) return;
    let version = "", lists, timer;
    const controller = new AbortController();
    async function poll() {
        try {
            if (document.hidden || !editor.open) return;
            const panel = editor.querySelector(".pe-wildcards[open]");
            const name = panel?.querySelector("select").value || "";
            const query = new URLSearchParams({version, name});
            const response = await api.fetchApi("/promptenvy/wildcards/watch?" + query,
                {cache: "no-store", signal: controller.signal});
            if (!response.ok) throw Error();
            const state = await response.json();
            if (!editor.open || !state.version) return;
            if (state.names) {
                if (version) status.textContent = "Wildcard files changed. Resolve again or queue to use the latest lists.";
                version = state.version;
                lists = state.names;
                for (const field of editor.querySelectorAll("textarea")) {
                    field.dispatchEvent(new CustomEvent("pe-wildcards", {detail:lists}));
                }
            }
            if (panel?.open && lists) panel.syncFiles?.(lists, name, state.revision);
        } catch {
            if (editor.open) status.textContent = "Wildcard check failed. Retrying automatically.";
        } finally {
            if (editor.open) timer = setTimeout(poll, 3000);
        }
    }
    editor.addEventListener("close", () => {
        clearTimeout(timer);
        controller.abort();
    }, {once:true});
    poll();
}

async function browseLists(editor, seed) {
    const panel = document.createElement("dialog");
    panel.className = "pe-editor pe-lists pe-wildcards";
    panel.innerHTML = `<header><strong>Wildcard lists</strong><button>Close</button></header>
        <input type="search" aria-label="Search wildcards" placeholder="Search wildcards · at d brigh">
        <select aria-label="Wildcard list"></select>
        <select aria-label="Wildcard matches" size="3" hidden></select>
        <textarea aria-label="List contents" spellcheck="false" placeholder="One option per line"></textarea>
        <p role="status"></p><footer><button>Test draft</button><button>Save shared list</button><button hidden>Reload from disk</button></footer>`;
    editor.append(panel);
    panel.showModal();
    enableDragging(panel);
    const select = panel.querySelector("select");
    const text = panel.querySelector("textarea");
    const status = panel.querySelector("p");
    const [close, test, save, reload] = panel.querySelectorAll("button");
    let revision, name, suffix, dirty = false, conflict = false, pending = true;
    autocomplete(text, null, null, null, true);
    const search = panel.querySelector("input");
    const results = panel.querySelector('[aria-label="Wildcard matches"]');
    function filterLists() {
        const query = search.value.trim();
        results.hidden = !query;
        select.hidden = !!query;
        if (!query) return;
        const matches = wildcardMatches(Array.from(select.options, item => item.value), query);
        results.replaceChildren(new Option(matches.length ? matches.length + " matches · Enter opens first" : "No matching wildcards", ""));
        for (const match of matches) results.add(new Option(match, match));
        results.disabled = !matches.length || pending;
    }
    search.oninput = filterLists;
    function openMatch(value) {
        if (!value || pending) return;
        search.value = "";
        filterLists();
        if (value !== name) {
            select.value = value;
            select.onchange();
        }
    }
    results.onchange = () => openMatch(results.value);
    search.onkeydown = event => {
        if (event.key === "Enter") {
            event.preventDefault();
            if (!results.hidden) openMatch(results.options[1]?.value);
        } else if (event.key === "ArrowDown" && !results.hidden && !results.disabled) {
            event.preventDefault();
            results.focus();
        }
    };
    const discard = () => !dirty || confirm("Discard unsaved list edits?");
    close.onclick = () => { if (discard()) panel.close(); };
    panel.oncancel = event => { if (!discard()) event.preventDefault(); };
    panel.onclose = () => panel.remove();
    panel.oninput = event => event.stopPropagation();
    text.oninput = () => { dirty = true; };
    function busy(value) {
        pending = value;
        search.disabled = select.disabled = reload.disabled = value;
        results.disabled = value || results.length < 2;
        text.disabled = test.disabled = value || !revision;
        save.disabled = value || !revision || conflict || text.readOnly;
    }
    async function run(action) {
        busy(true);
        status.textContent = "Working…";
        try {
            const response = await api.fetchApi("/promptenvy/list", {
                method: "POST", headers: {"Content-Type": "application/json"},
                body: JSON.stringify({name, action, text: text.value, revision, seed}),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error);
            if (action === "test") {
                status.textContent = "Seed " + seed + " · " + result.sample;
                seed = (seed + 1) % (2 ** 53);
            } else {
                revision = result.revision;
                dirty = false;
                if (action === "read") {
                    text.value = result.text;
                    text.readOnly = Boolean(result.external);
                    suffix = result.suffix || ".txt";
                    const hints = {
                        ".txt": "One option per line. # starts a comment.",
                        ".csv": "First column or a text, prompt, value or option header. Optional weight column.",
                        ".json": "Use a JSON array of strings.",
                        ".yaml": "Use a YAML sequence of strings.",
                        ".md": "Use a bulleted or numbered list.",
                    };
                    status.textContent = (text.readOnly ? "External · Read-only · " : "") + name + suffix + " · " + hints[suffix === ".yml" ? ".yaml" : suffix === ".markdown" ? ".md" : suffix];
                } else status.textContent = "Saved to " + result.location + ". Resolve again to refresh the preview.";
            }
        } catch (error) { status.textContent = error.message; }
        finally { busy(false); }
    }
    select.onchange = () => {
        if (!discard()) { select.value = name; return; }
        conflict = false;
        reload.hidden = true;
        name = select.value;
        revision = null;
        dirty = false;
        text.value = "";
        run("read");
    };
    reload.onclick = () => select.onchange();
    panel.syncFiles = (files, requested, diskRevision) => {
        if (pending || requested !== (name || "")) return;
        const removed = name && !files.includes(name);
        const options = removed && dirty ? [name, ...files] : files;
        if (options.length !== select.length || options.some((item,i) => item !== select.options[i].value)) {
            select.replaceChildren(...options.map(item => new Option(item, item)));
            if (options.includes(name)) select.value = name;
            filterLists();
        }
        if (dirty && (removed || diskRevision !== revision)) {
            conflict = true;
            save.disabled = true;
            reload.hidden = !!removed;
            status.textContent = removed ? "File removed. Copy your draft before closing." :
                "File changed on disk. Your draft is preserved. Copy it or reload from disk.";
        } else if (conflict && diskRevision === revision) {
            conflict = false;
            reload.hidden = true;
            save.disabled = false;
            status.textContent = "File restored. Your draft is preserved.";
        } else if (!files.length) {
            name = revision = null;
            text.value = "";
            busy(false);
            status.textContent = "No lists found in the wildcards folder.";
        } else if (!name || removed || (diskRevision && diskRevision !== revision)) {
            select.onchange();
        }
    };
    test.onclick = () => run("test");
    save.onclick = () => {
        if (confirm("Replace " + name + suffix + " for all users of this ComfyUI server?")) run("save");
    };
    busy(true);
    try {
        const response = await api.fetchApi("/promptenvy/wildcards");
        if (!response.ok) throw new Error();
        for (const item of await response.json()) select.add(new Option(item, item));
        if (select.length) select.onchange();
        else { busy(false); status.textContent = "No lists found in the wildcards folder."; }
    } catch { busy(false); status.textContent = "Could not load wildcard lists."; }
}

const canvasPromptSelections = new WeakMap();

function trackCanvasPromptSelection(node, name, field) {
    if (!(field instanceof HTMLTextAreaElement)) return;
    function remember() {
        canvasPromptSelections.set(node, {name, field, value:field.value,
            start:field.selectionStart, end:field.selectionEnd});
    }
    for (const event of ["focus", "select", "selectionchange", "input", "pointerup", "keyup"])
        field.addEventListener(event, () => {
            if (document.activeElement === field) remember();
        });
    field.addEventListener("blur", () => {
        if (field.selectionStart !== field.selectionEnd) remember();
    });
}

function canvasPromptSelection(node) {
    const saved = canvasPromptSelections.get(node);
    if (!saved) return null;
    const {name, field} = saved;
    const current = widget(node, name);
    if (!current || current.hidden || field.disabled || field.readOnly ||
            node.inputs?.some(input => input.name === name && input.link != null)) return null;
    const focused = document.activeElement === field;
    const value = focused ? field.value : saved.value;
    const start = focused ? field.selectionStart : saved.start;
    const end = focused ? field.selectionEnd : saved.end;
    const original = String(current.value ?? "");
    if (start >= end || end > value.length || original.replace(/\r\n?/g, "\n") !== value) return null;

    // The DOM normalizes CRLF to LF. Map its selection back to the stored prompt.
    function storedOffset(offset) {
        for (const match of original.matchAll(/\r\n/g)) {
            if (match.index >= offset) break;
            offset++;
        }
        return offset;
    }
    return {name, original, start:storedOffset(start), end:storedOffset(end)};
}

async function openPromptInput(node) {
    let selection = canvasPromptSelection(node);
    await loadUIStyles();
    if (!node.graph || document.querySelector("dialog:is(.pe-quick-prompt,.pe-editor)[open]")) return;

    const panel = createModal("Edit prompt", "pe-quick-prompt");
    const form = document.createElement("form");
    form.innerHTML = `<div class="pe-quick-fields"></div>
        <p role="status"></p>
        <footer>
            <button type="button" data-preview>Save &amp; open preview</button>
            <button class="pe-button-primary" type="submit">Save prompt</button>
        </footer>`;
    panel.append(form);

    const fields = form.querySelector(".pe-quick-fields");
    const status = form.querySelector("[role=status]");
    const save = form.querySelector('[type="submit"]');
    const hasLink = name => node.inputs?.some(input => input.name === name && input.link != null);
    const drafts = [];
    if (selection && (widget(node, selection.name)?.value !== selection.original || hasLink(selection.name))) selection = null;
    for (const name of selection ? [selection.name] : names) {
        const current = widget(node, name);
        if (!current || (name === "negative" && current.hidden)) continue;
        const group = document.createElement("div");
        group.className = "pe-quick-field";
        const heading = document.createElement("div");
        heading.className = "pe-quick-field-heading";
        const label = document.createElement("label");
        label.htmlFor = "pe-quick-" + name;
        label.textContent = (name === "positive" ? "Positive prompt" : "Negative prompt") +
            (selection ? " · Selected text" : "");
        const text = document.createElement("textarea");
        text.id = label.htmlFor;
        const original = String(current.value ?? "");
        text.value = selection ? original.slice(selection.start, selection.end) : original;
        text.spellcheck = false;
        text.readOnly = !!hasLink(name);
        if (text.readOnly) label.append(" · Connected input");
        heading.append(label);
        group.append(heading, text);
        fields.append(group);
        if (!text.readOnly) autocomplete(text, node, name);
        drafts.push({name, current, text, original, initial:text.value});
    }
    if (!drafts.length) return;
    const editable = drafts.filter(({text}) => !text.readOnly);
    save.disabled = !editable.length;
    if (editable.length) {
        const templates = Object.fromEntries(editable.map(({name, text}) => [name, text]));
        attachRewrite(panel, templates, {}, api, undefined,
            (text, choices) => wordingCounts(api, app, text, choices), editorLayout, app.ui.settings, {quick:true});
    }
    if (widget(node, "locked")?.value)
        status.textContent = "This node is locked. Saved text will be used literally until you unlock it.";
    else if (save.disabled)
        status.textContent = "Edit the connected prompt at its source.";

    function saveChanges() {
        const edits = drafts.filter(({text, initial}) => !text.readOnly && text.value !== initial);
        if (!node.graph) {
            status.textContent = "This node is no longer in the workflow.";
            return false;
        }
        if (edits.some(({name, current, original}) =>
                hasLink(name) || widget(node, name) !== current || String(current.value ?? "") !== original)) {
            status.textContent = "The node’s prompt or connection changed. Close and reopen this editor.";
            return false;
        }
        if (edits.length) {
            const graph = node.graph;
            graph.beforeChange?.();
            try {
                delete node.properties.promptEnvyApiSources;
                for (const {current, text, original} of edits) {
                    const value = selection
                        ? original.slice(0, selection.start) + text.value + original.slice(selection.end)
                        : text.value;
                    current.value = value;
                    current.callback?.(value, app.canvas, node);
                }
            } finally {
                graph.afterChange?.();
            }
            node.setDirtyCanvas?.(true, true);
        }
        return true;
    }

    form.onsubmit = event => {
        event.preventDefault();
        if (saveChanges()) panel.close();
    };
    form.querySelector("[data-preview]").onclick = () => {
        if (!saveChanges()) return;
        panel.close();
        openEditor(node);
    };
    panel.addEventListener("close", () => panel.remove(), {once:true});
    document.body.append(panel);
    panel.showModal();
    enableDragging(panel);
    (drafts.find(({text}) => !text.readOnly) || drafts[0]).text.focus();
}

function previewTemplateSource(node, original = node.properties.promptEnvyOriginal) {
    const source = (widget(node, "locked").value && original) ? { ...original } : Object.fromEntries(
        [...names, "seed", "cleanup", "locked"].map(key => [key, widget(node, key)?.value])
    );
    // A direct edit made after Lock preview belongs in the next template draft.
    // Keep the original pair untouched for Restore templates.
    if (original && widget(node, "locked").value) {
        const baseline = node.properties.promptEnvyLockedText;
        for (const key of names) {
            const text = widget(node, key).value;
            if (baseline ? baseline[key] !== text : /<lora(?:-off)?:/i.test(text)) source[key] = text;
        }
    }
    source.recipe ??= node.properties.promptEnvyRecipe || "";
    return source;
}

function configurePrePreview(node, editor) {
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

async function openEditor(node) {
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
    .pe-tag-graph {min-width:0}
    .pe-tag-graph > div:first-child {display:flex;align-items:center;gap:6px;flex-wrap:wrap}
    .pe-tag-graph select {margin-left:auto}
    .pe-network {position:relative;display:grid;place-items:center;height:244px;margin:6px 0;background:#101717;color:#eee;border-radius:10px}
    .pe-network svg {position:absolute;inset:0;width:100%;height:100%;stroke:var(--accent);opacity:.7}
    .pe-network strong,.pe-network span {display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .pe-network strong {position:absolute;width:29%;padding:8px 3px;text-align:center;border-radius:8px;background:var(--accent);color:#111}
    .pe-editor .pe-network button {position:absolute;transform:translateY(-50%);width:28%;padding:4px;background:#202828;color:var(--accent);font:12px/17px sans-serif}
    .pe-network span {color:white}
    dialog.pe-lists.pe-community[open] {height:min(850px,90dvh);overflow:auto}
    .pe-community > div:last-child {min-height:180px;flex:1}
    dialog.pe-lists[open] {width:min(520px,90vw);height:min(480px,85dvh)}
    .pe-lists textarea {flex:1;min-height:120px}
    .pe-wildcards input, .pe-lists select {background:var(--comfy-input-bg,#151515);color:inherit;padding:8px}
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

async function conditionHistory(node) {
    if (widget(node, "source")?.value !== "history matches") return "";
    if (node.inputs?.some(i => ["key","source"].includes(i.name) && i.link != null))
        throw new Error("History matches requires a local source and key.");
    const q = widget(node,"key")?.value || "";
    const response = await api.fetchApi("/promptenvy/history?" + new URLSearchParams({count:"1", q}), {cache:"no-store"});
    const data = await response.json();
    if (!response.ok || !Number.isSafeInteger(data.count)) throw new Error("History count unavailable");
    return String(data.count);
}

function attachCondition(node) {
    let revision = 0;
    const test = widget(node, "history_count");
    if (!test) return;
    test.callback = async () => {
        const ticket = ++revision;
        const rule = Object.fromEntries(["source","operator","query","key","invert","true_index","false_index","text"]
            .map(key => [key, widget(node,key)?.value]));
        const payload = {rule, links:{}};
        let upstream;
        function show(label) {
            if (ticket !== revision) return;
            test.label = label;
            node.setDirtyCanvas(true, true);
        }
        try {
            show("Testing…");
            rule.history_count = await conditionHistory(node);
            for (const [slot,input] of (node.inputs || []).entries()) {
                if (input.link == null) continue;
                const parent = node.getInputNode(slot);
                const link = node.getInputLink?.(slot) ?? node.graph?.links?.[input.link];
                if (!["text","metadata","lora_stack"].includes(input.name) || parent?.comfyClass !== "PromptEnvy" ||
                    !link || (upstream && upstream !== parent) || parent.inputs?.some(i => i.link != null))
                    throw new Error("Queue to test connected inputs. Preview supports one direct PromptEnvy source with local settings.");
                upstream = parent;
                payload.links[input.name] = link.origin_slot;
            }
            if (upstream) {
                const values = Object.fromEntries(["positive","negative","seed","cleanup","locked","broadcast"]
                    .map(key => [key, widget(upstream,key)?.value]));
                const props = upstream.properties;
                payload.upstream = {...values, macros:await macroData(api, values), recipe:props.promptEnvyRecipe || "",
                    variables:JSON.stringify({definitions:props.promptEnvyVariables || [],
                        family:props.promptEnvyFamily || "", mappings:props.promptEnvyMappings || []})};
            }
            const response = await api.fetchApi("/promptenvy/condition", {method:"POST",
                headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload)});
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || "Rule test failed");
            show("Test · " + data[2]);
        } catch (error) {
            if (ticket !== revision) return;
            show("Test rule · check inputs");
            app.extensionManager?.toast?.add({severity:"warn",summary:"PromptEnvy Condition",detail:error.message,life:7000});
        }
    };
    const executed = node.onExecuted;
    node.onExecuted = function(message, ...args) {
        executed?.call(this, message, ...args);
        if (message?.promptenvy_branch?.length) {
            revision++;
            test.label = "Last run · " + message.promptenvy_branch[0];
            node.setDirtyCanvas(true,true);
        }
    };
    const changed = node.onWidgetChanged;
    node.onWidgetChanged = function(...args) {
        revision++;
        test.label = "Test rule";
        return changed?.apply(this,args);
    };
}

// Keep editor-only values in the API prompt and in the workflow widget slots.
function hideEditorValue(field) {
    field.hidden = true;
    if (field.options) field.options.hidden = true;
    field.computeSize = () => [0, -4];
}

function editorValue(node, name, serializeValue) {
    const field = node.addWidget("button", name, "", () => {}, {serialize:true, hidden:true});
    hideEditorValue(field);
    field.serializeValue = serializeValue;
    return {widget:field};
}

function setupAdapterSide(node) {
    const side = widget(node, "side");
    if (!side) return;
    const refresh = () => {
        side.hidden = !(node.properties?.promptEnvyShowSide || side.value === "negative");
        (side.options ??= {}).hidden = side.hidden;
        node.setDirtyCanvas?.(true, true);
    };
    const configure = node.configure;
    node.configure = function(...args) {
        const result = configure.apply(this, args);
        queueMicrotask(refresh);
        return result;
    };
    const menu = node.getExtraMenuOptions;
    node.getExtraMenuOptions = function(canvas, options) {
        const result = menu?.call(this, canvas, options);
        options.push({
            content: side.hidden ? "Show prompt side" : "Hide prompt side",
            disabled: side.value === "negative",
            callback: () => {
                node.properties.promptEnvyShowSide = !!side.hidden;
                refresh();
            },
        });
        return result;
    };
    refresh();
}

function setupNegativePrompt(node) {
    const field = widget(node, "negative");
    if (!field) return;

    // Keep the original output indices for saved workflows and API links.
    const negativeOutput = slot => ["negative", "negative_clean"].includes(slot?.name);
    const hit = node.getSlotInPosition;
    if (hit) node.getSlotInPosition = function(...args) {
        const found = hit.apply(this, args);
        return field.hidden && negativeOutput(found?.output) ? null : found;
    };
    const wrapped = new WeakSet();
    const drawSlots = node.drawSlots;
    if (drawSlots) node.drawSlots = function(...args) {
        for (const slot of node.outputs ?? []) {
            if (!negativeOutput(slot) || wrapped.has(slot) || typeof slot.draw !== "function") continue;
            const draw = slot.draw;
            Object.defineProperty(slot, "draw", {configurable:true, writable:true, value:function(...args) {
                if (!field.hidden || this.links?.length) return draw.apply(this, args);
            }});
            wrapped.add(slot);
        }
        return drawSlots.apply(this, args);
    };
    function inUse() {
        return Boolean(String(field.value ?? "").trim()
            || node.properties?.promptEnvyOriginal?.negative?.trim()
            || node.inputs?.some(input => input.name === "negative" && input.link != null)
            || node.outputs?.some(output => ["negative", "negative_clean"].includes(output.name) && output.links?.length));
    }

    function refresh() {
        const hidden = !(node.properties?.promptEnvyShowNegative || inUse());
        if (!!field.hidden === hidden) return;
        const previousHeight = node.computeSize()[1];
        field.hidden = hidden;
        field.options ??= {};
        field.options.hidden = hidden;
        const minimum = node.computeSize()[1];
        node.setSize([node.size[0], Math.max(minimum, node.size[1] + minimum - previousHeight)]);
        node.setDirtyCanvas?.(true, true);
    }

    const configure = node.configure;
    node.configure = function(...args) {
        const result = configure.apply(this, args);
        queueMicrotask(refresh);
        return result;
    };
    const connections = node.onConnectionsChange;
    node.onConnectionsChange = function(...args) {
        const result = connections?.apply(this, args);
        queueMicrotask(refresh);
        return result;
    };
    const changed = field.callback;
    field.callback = function(...args) {
        const result = changed?.apply(this, args);
        refresh();
        return result;
    };
    const menu = node.getExtraMenuOptions;
    node.getExtraMenuOptions = function(canvas, options) {
        const result = menu?.call(this, canvas, options);
        options.push({
            content: field.hidden ? "Show negative prompt" : "Hide negative prompt",
            disabled: inUse(),
            callback: () => {
                node.graph?.beforeChange?.();
                node.properties.promptEnvyShowNegative = !!field.hidden;
                refresh();
                node.graph?.afterChange?.();
            },
        });
        return result;
    };
    refresh();
}

function setupPromptMenu(node) {
    const cleanup = widget(node, "cleanup");
    if (cleanup) hideEditorValue(cleanup);
    const controls = [
        ["seed", "Seed", "Controls wildcard and choice selection. Use the same seed and inputs to repeat a prompt."],
        ["control_after_generate", "Seed Control", "Keep the seed fixed, increment or decrement it, or randomize it for the next generation."],
        ["locked", "Locked", "Use the current text literally, skipping expansion and cleanup. Restore templates in Resolve & Preview to recover the originals."],
        ["broadcast", "Broadcast", "Share the seed, variables and base adapter with Envyous Clients using this Director name."],
        ["director", "Director", "Enter the same name on each client. Enable only one broadcaster per name."],
        ["macros", "Snippets", "Save, search and insert reusable text or a macro in either prompt."],
        ["Prompt history", "Prompt History", "Review, rate or restore previous runs. Enable Record executed prompts in PromptEnvy settings to collect them."],
        ["Seed & cache inspector", "Seed & Cache Inspector", "Start monitoring and queue two runs to compare seeds, inputs and cached nodes."],
        ["Resolve / Preview", "Resolve & Preview", "Preview or lock resolved text, manage recipes and edit Director variables."],
    ];
    const toggleValues = new Map();
    for (const [key, label, tooltip] of controls) {
        const field = widget(node, key);
        if (!field) continue;
        field.label = label;
        if (key === "locked" || key === "broadcast") {
            const previous = field.callback;
            toggleValues.set(field,field.value);
            field.callback = function(enabled, ...args) {
                const result = previous?.call(this, enabled, ...args);
                if (toggleValues.get(field) !== enabled && !app.configuringGraph && !node.graph?.configuring) announceSetting(label, label, enabled);
                toggleValues.set(field,enabled);
                return result;
            };
        }
        field.tooltip = tooltip;
        if (field.options) field.options.tooltip = tooltip;
    }

    const menu = node.getExtraMenuOptions;
    node.getExtraMenuOptions = function(canvas, options) {
        const result = menu?.call(this, canvas, options);
        options.push({content:"Pre-preview cleanup…", callback:() => configurePrePreview(node)});
        return result;
    };

    // Before this layout, the Snippets placeholder and Broadcast occupied
    // each other's slots. Only Broadcast can contain a boolean.
    const serialized = node.widgets.filter(w => w.serialize !== false);
    const broadcast = serialized.findIndex(w => w.name === "broadcast");
    const macros = serialized.findIndex(w => w.name === "macros");
    const configure = node.configure;
    if (broadcast < 0 || macros < 0 || !configure) return;
    node.configure = function(info, ...args) {
        const values = info?.widgets_values;
        if (Array.isArray(values) && typeof values[macros] === "boolean" && typeof values[broadcast] !== "boolean") {
            const migrated = values.slice();
            [migrated[broadcast], migrated[macros]] = [values[macros], values[broadcast]];
            info = {...info, widgets_values:migrated};
        }
        const result = configure.call(this, info, ...args);
        for (const field of toggleValues.keys()) toggleValues.set(field,field.value);
        return result;
    };
}

app.registerExtension({
    name: "PromptEnvy.Preview",
    ...mainMenu(app, api, openEditor),
    getNodeMenuItems(node) {
        return loraCopyMenu(app, app.canvas, node);
    },
    getCanvasMenuItems(canvas) {
        return loraCopyMenu(app, canvas);
    },
    getCustomWidgets() {
        return {
            ENVY_THIEF_DATA: (node, name) => editorValue(node, name, () => thiefSnapshot(node)),
            PROMPTENVY_SEED_SOURCE: seedSelector,
            ENVY_REPEATER_SOURCE: repeaterSelector,
            ENVY_INFO_PASSES: (node, name) => editorValue(node, name, () => "[]"),
            PROMPTENVY_LOG_LORAS: (node, name) => editorValue(node, name,
                () => app.ui.settings.getSettingValue(logSetting) === true),
            PROMPTENVY_HISTORY_COUNT(node, name) {
                const field = node.addWidget("button", name, "", () => {}, {serialize:true});
                field.label = "Test rule";
                field.serializeValue = () => conditionHistory(node);
                return {widget:field};
            },
            PROMPTENVY_VARIABLES(node, name) {
                return editorValue(node, name, () => JSON.stringify({
                    definitions:node.properties.promptEnvyVariables || [],
                    family:node.properties.promptEnvyFamily || "", mappings:node.properties.promptEnvyMappings || []
                }));
            },
            PROMPTENVY_RECIPE(node, name) {
                return editorValue(node, name, () => node.properties.promptEnvyRecipe || "");
            },
            PROMPTENVY_LIBRARY(node, name) {
                const library = node.addWidget("button", name, "", () => {
                    openLibrary(api, enableDragging, (side, value, append) => {
                        const target = widget(node, side);
                        const el = target.inputEl ?? target.element;
                        const field = el instanceof HTMLTextAreaElement ? el : el?.querySelector?.("textarea");
                        if (field) insertSnippet(field, value, append);
                        else apply(node, {[side]: target.value + (target.value ? ", " : "") + value},
                            node.properties.promptEnvyOriginal);
                    });
                }, {serialize: true});
                library.label = "Snippets";
                library.serializeValue = () => macroData(api, {
                    positive: widget(node, "positive").value,
                    negative: widget(node, "negative").value,
                    locked: widget(node, "locked").value,
                });
                return {widget: library};
            },
        };
    },
    setup() {
        window.EnvyTrigger = triggers(app, api);
        watchSeeds(app, api, watchTextGenOutputs(app, api));
        const settings = app.ui.settings;
        settings.addSetting({
            id: stashConfirmSetting, name: "Confirm before deleting stash entries",
            type: "boolean", defaultValue: true,
        });
        settings.addSetting({
            id:modelPathSetting, name:"Always show full paths", type:"combo", defaultValue:"Always",
            options:modelPathModes, onChange:setModelPathMode,
            tooltip:"Control path visibility in PromptEnvy model menus.",
        });
        setModelPathMode(settings.getSettingValue(modelPathSetting));
        for (const [id, name, defaultValue, tooltip] of [
            [sizeSetting, "Remember window size", true, "Restore the size of PromptEnvy windows when reopened."],
            [placementSetting, "Remember window placement", true, "Restore window positions when reopened."],
            [logSetting, "Display LoRAs loaded", false, "Print the LoRA path and model weight in the ComfyUI server console when a loader applies it."],
        ]) settings.addSetting({id, name, type:"boolean", defaultValue, tooltip,
            onChange:enabled => toggleChanged(id, name, enabled)});
        let synced;
        const syncLogging = () => {
            if (!api.clientId || api.clientId === synced) return;
            synced = api.clientId;
            announceSetting(logSetting, "Display LoRAs loaded", settings.getSettingValue(logSetting) === true, true);
        };
        syncLogging();
        api.addEventListener("status", syncLogging);
        api.addEventListener("reconnected", () => { synced = undefined; syncLogging(); });
        api.addEventListener("executed", ({detail}) => {
            if (settings.getSettingValue(logSetting) === true)
                for (const message of detail.output?.promptenvy_load_log || []) envyLog(message);
        });
        settings.addSetting({id:forceSetting, name:"Force LoRA populate", type:"boolean", defaultValue:false,
            tooltip:"Switch on to rebuild the local LoRA catalog now. Resets when finished.",
            async onChange(enabled) {
                if (!toggleChanged(forceSetting, "Force LoRA populate", enabled) || !enabled) return;
                try { await populateLoras(api, true); }
                catch (error) { alert(error.message); }
                finally { await settings.setSettingValue(forceSetting, false); }
            }});
        setTimeout(() => populateLoras(api).catch(error => envyWarn("LoRA index", error)), 1000);
        setupCommunity(app.ui.settings);
        for (const [key, name, hint] of [
            ["TextModel", "TextGen model", "Installed text encoder filename or relative path."],
            ["EncoderType", "TextGen encoder type", "ComfyUI CLIP type. Defaults to krea2 when available."],
            ["GGUFModel", "GGUF model", "Installed GGUF filename, full path or model ID."],
        ]) app.ui.settings.addSetting({
            id: "PromptEnvy.Scripts." + key, name, type:"text", defaultValue:"", tooltip:hint,
        });
        app.ui.settings.addSetting({
            id:"PromptEnvy.Scripts.GGUFLayers", name:"GGUF GPU layers", type:"number", defaultValue:0,
            attrs:{min:-1,max:256,step:1}, tooltip:"0 for CPU, -1 for full GPU, or the number of layers to offload.",
        });
        app.ui.settings.addSetting({
            id: "PromptEnvy.Scripts.ResolutionOrder", name: "Resolution order", type: "combo",
            options: ["As written", "Local text first", "Functions first"], defaultValue: "As written",
            tooltip: "Choose which operations draw from the seed first. Choices and wildcards used as arguments always resolve before their function.",
        });
        const onChange = () => queueMicrotask(() => document.dispatchEvent(new Event("promptenvy-encoder")));
        app.ui.settings.addSetting({
            onChange:enabled => toggleChanged(watchId, "Watch wildcard files", enabled),
            id: watchId, name: "Watch wildcard files", type: "boolean", defaultValue: false,
            tooltip: "Check shared lists every three seconds while the editor is visible. Reopen the editor after changing this setting.",
        });
        app.ui.settings.addSetting({
            id: encoderId, name: "Text encoder family", type: "combo", options: families,
            defaultValue: "CLIP-L", onChange,
            tooltip: "Preview token counter only. Choose the tokenizer used by your workflow.",
        });
        app.ui.settings.addSetting({
            id: budgetId, name: "Non-CLIP text token budget", type: "number", defaultValue: 0,
            attrs: {min: 0, step: 1}, onChange,
            tooltip: "Optional content-token warning threshold. 0 shows counts only.",
        });
        app.ui.settings.addSetting({
            id: filenameId, name: "SentencePiece encoder filename", type: "text", defaultValue: "", onChange,
            tooltip: "Gemma 2 or UMT5 only. Leave blank for discovery or enter the exact relative text_encoders filename.",
        });
        app.ui.settings.addSetting({
            id: maxId, name: "Max suggestions", type: "slider", defaultValue: 6,
            attrs: {min: 1, max: 50, step: 1},
            tooltip: "Maximum number of tag or wildcard suggestions.",
        });
        app.ui.settings.addSetting({
            onChange:enabled => toggleChanged(spacesId, "Auto remove underscores", enabled),
            id: spacesId, name: "Auto remove underscores", type: "boolean", defaultValue: false,
            tooltip: "Replace underscores with spaces in suggestions and inserted tags. Wildcards stay intact.",
        });
        const id = "PromptEnvy.Autocomplete.DictionaryURL";
        const warn = detail => {
            envyWarn(detail);
            app.extensionManager?.toast?.add({severity: "warn", summary: "PromptEnvy", detail, life: 7000});
        };
        for (const kind of ["History", "Snippets"]) {
            app.ui.settings.addSetting({
                id: "PromptEnvy.Storage." + kind + "Directory",
                name: kind + " directory", type: "text", defaultValue: "PromptEnvy",
                tooltip: "Folder relative to your ComfyUI user directory. Switching does not move files. Reload after changing.",
            });
        }
        setupHistory(app, api, warn, toggleChanged);
        setupInspector(api, settings, toggleChanged, app);
        for (const key of [monitorSetting, sizeSetting, placementSetting, logSetting, forceSetting, watchId, spacesId, "PromptEnvy.History.Record"]) {
            toggleStates.set(key, settings.getSettingValue(key));
        }
        setupWords(app.ui.settings);
        let timer;
        app.ui.settings.addSetting({
            id, name: "Remote tag dictionary URL", type: "text", defaultValue: "",
            tooltip: "Raw UTF-8 tag or tag,count lines. Leave blank for bundled autocomplete.txt.",
            onChange(value) {
                clearTimeout(timer);
                timer = setTimeout(() => configure(value, warn), 600);
            },
        });
        configure(app.ui.settings.getSettingValue(id), warn);
    },
    nodeCreated(node) {
        if (["EnvyThiefWidget", "EnvyThiefKSampler", "EnvyThiefReceiver", "EnvyThiefReadWidget"].includes(node.comfyClass)) return setupThiefReceiver(node);
        if (node.comfyClass === "EnvyThief") {
            node.addProperty("Name or ID", "", "string");
            node.addProperty("Appearance", "Thief", "enum", {values:["Thief", "Cat"]});
            if (!node.addDOMWidget) return;
            node.color = "transparent";
            node.bgcolor = "transparent";
            const left = new URL("./assets/envy-thief.svg", import.meta.url).href;
            const right = new URL("./assets/envy-thief-right.svg", import.meta.url).href;
            const face = document.createElement("div");
            face.style.cssText = "display:grid;place-items:center;height:100%;pointer-events:none";
            const look = document.createElement("button");
            look.type = "button";
            look.setAttribute("aria-label", "Switch thief gaze");
            look.style.cssText = "display:block;height:100%;max-width:100%;aspect-ratio:800/1544;border:0;padding:0;background:transparent;cursor:pointer;pointer-events:auto";
            const image = document.createElement("img");
            const cat = new URL("./assets/envy-cat.svg", import.meta.url).href;
            image.alt = "";
            image.draggable = false;
            image.style.cssText = "display:block;width:100%;height:100%;object-fit:contain;pointer-events:none";
            let lookingRight = false;
            function updateAppearance(appearance = node.properties.Appearance) {
                const isCat = appearance === "Cat";
                image.src = isCat ? cat : lookingRight ? right : left;
                look.style.aspectRatio = isCat ? "544 / 972" : "800 / 1544";
                look.setAttribute("aria-label", isCat ? "Inspect connected node with cat" : "Switch thief gaze and inspect connected node");
            }
            const onPropertyChanged = node.onPropertyChanged;
            node.onPropertyChanged = function(name, value, previous) {
                const result = onPropertyChanged?.call(this, name, value, previous);
                if (result !== false && name === "Appearance") updateAppearance(value);
                return result;
            };
            updateAppearance();
            look.onclick = () => {
                if (node.properties.Appearance !== "Cat") lookingRight = !lookingRight;
                updateAppearance();
                openThiefReadout(node);
            };
            look.append(image);
            face.append(look);
            node.addDOMWidget("Thief", "image", face, {
                serialize:false, getMinHeight:() => 224, getMaxHeight:() => 224,
            });
            node.setSize(node.computeSize());
            return;
        }
        if (["EnvyTrigger", "EnvyGo"].includes(node.comfyClass)) return triggers(app, api).attach(node);
        if (node.comfyClass === "EnvyInfo") {
            node.addWidget("button", "API debug", null, () => openApiDebug(api, enableDragging), {serialize:false});
            return;
        }
        if (node.comfyClass === "EnvyAdaptationLoader") return setupAdapterSide(node);
        if (node.comfyClass === "EnvySeedRepeater") return setupRepeater(node);
        if (node.comfyClass === "EnvySeed") return setupSeedNode(node);
        if (node.comfyClass === "EnvyousClient" || node.comfyClass === "PromptEnvySweep") {
            for (const key of node.comfyClass === "EnvyousClient" ? ["template"] : ["positive", "negative", "values"]) {
                const w = widget(node, key);
                const el = w?.inputEl ?? w?.element;
                autocomplete(el instanceof HTMLTextAreaElement ? el : el?.querySelector?.("textarea"), node, key, null, true);
            }
            if (node.comfyClass === "EnvyousClient") layoutSeeds(node);
            return;
        }
        if (node.comfyClass === "PromptEnvyCondition") return attachCondition(node);
        if (node.comfyClass !== "PromptEnvy") return;
        const removed = node.onRemoved;
        node.onRemoved = function(...args) {
            if (activePreview?.node === node) releasePreview(activePreview);
            return removed?.apply(this, args);
        };
        for (const key of names) {
            const w = widget(node, key);
            const el = w?.inputEl ?? w?.element;
            const field = el instanceof HTMLTextAreaElement ? el : el?.querySelector?.("textarea");
            autocomplete(field, node, key);
            trackCanvasPromptSelection(node, key, field);
        }
        attachHistory(node, app, api, apply, enableDragging);
        const recorded = node.onExecuted;
        node.onExecuted = function(message, ...args) {
            for (const picks of message?.promptenvy_picks || []) rememberPicks(api, picks);
            return recorded?.call(this, message, ...args);
        };
        node.addWidget("button", "Seed & cache inspector", null, () => openInspector(enableDragging, api, app), {serialize:false});
        node.addWidget("button", "Edit Prompt", null, () => openPromptInput(node), {serialize:false, tooltip:"Edit the node’s text without opening Resolve & Preview."});
        node.addWidget("button", "Resolve / Preview", null, () => openEditor(node), { serialize: false });
        setupPromptMenu(node);
        layoutSeeds(node);
        setupNegativePrompt(node);
    },
});
