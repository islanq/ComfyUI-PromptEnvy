import { api } from "../../scripts/api.js";
import { app } from "../../scripts/app.js";
import { openApiDebug } from "./api_debug.js";
import { autocomplete } from "./autocomplete.js";
import { setupCommunity } from "./community_store.js";
import { envyLog, envyWarn, showWarning } from "./console.js";
import { conditionHistory, testCondition } from "./condition_store.js";
import { configure, setupWords } from "./dictionary.js";
import { closePreview, configurePrePreview, openEditor } from "./editor.js";
import { attachHistory, setupHistory } from "./history.js";
import { openInspector } from "./inspector.js";
import { monitorSetting, setupInspector } from "./inspector_recorder.js";
import { insertSnippet, openLibrary } from "./library.js";
import { macroData } from "./library_store.js";
import { loraCopyMenu } from "./lora_copy.js";
import { populateLoras } from "./lora_store.js";
import { rememberPicks } from "./memory_store.js";
import { buttonStyles, buttonStyleSetting, setButtonStyle, setupButtonStyle } from "./button_style.js";
import { modelPathModes, modelPathSetting, setModelPathMode } from "./model_paths.js";
import { apply, names, widget } from "./prompt_node.js";
import { mainMenu } from "./main_menu.js";
import { openPromptInput, trackCanvasPromptSelection } from "./quick_prompt.js";
import { watchSeeds } from "./seed_queue.js";
import { repeaterSelector, setupRepeater } from "./seed_repeater.js";
import { layoutSeeds, seedSelector, setupSeedNode } from "./seeds.js";
import { announceSetting, toggleChanged, trackSetting } from "./settings_store.js";
import { stashConfirmSetting } from "./stash_store.js";
import { addNodeIcon, setupNodeIcons } from "./node_icons.js";
import { maxId, spacesId, wordsId } from "./suggestions.js";
import { watchTextGenOutputs } from "./textgen_outputs.js";
import { setupThiefReceiver } from "./thief.js";
import { setupThiefAppearance } from "./thief_appearance.js";
import { openThiefReadout } from "./thief_readout.js";
import { thiefSnapshot } from "./thief_store.js";
import { budgetId, encoderId, families, filenameId } from "./token_store.js";
import { triggers } from "./trigger.js";
import { watchId } from "./wildcard_panel.js";
import { magnifierSetting, setupMagnifier } from "./magnifier.js";
import { enableDragging, placementSetting, sizeSetting } from "./windows.js";

const logSetting = "PromptEnvy.LoRAs.DisplayLoaded";
const forceSetting = "PromptEnvy.LoRAs.ForcePopulate";

function attachCondition(node) {
    let revision = 0;
    const test = widget(node, "history_count");
    if (!test) return;
    test.callback = async () => {
        const ticket = ++revision;
        function show(label) {
            if (ticket !== revision) return;
            test.label = label;
            node.setDirtyCanvas(true, true);
        }
        try {
            show("Testing…");
            const data = await testCondition(api, node);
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

// Call refresh each time ComfyUI has finished running one of the node's methods.
function refreshAfter(node, method, refresh) {
    const original = node[method];
    node[method] = function(...args) {
        const result = original?.apply(this, args);
        queueMicrotask(refresh);
        return result;
    };
}

function setupAdapterSide(node) {
    const side = widget(node, "side");
    if (!side) return;
    const refresh = () => {
        side.hidden = !(node.properties?.promptEnvyShowSide || side.value === "negative");
        (side.options ??= {}).hidden = side.hidden;
        node.setDirtyCanvas?.(true, true);
    };
    refreshAfter(node, "configure", refresh);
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

    refreshAfter(node, "configure", refresh);
    refreshAfter(node, "onConnectionsChange", refresh);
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
        ["macros", "Snippets", "Save, search and insert reusable text or a macro in either prompt.", "books", "write"],
        ["Prompt history", "Prompt History", "Review, rate or restore previous runs. Enable Record executed prompts in PromptEnvy settings to collect them.",
            "clock-counter-clockwise", "keep"],
        ["Seed & cache inspector", "Seed & Cache Inspector", "Start monitoring and queue two runs to compare seeds, inputs and cached nodes.",
            "fingerprint", "refine"],
        ["Edit Prompt", "Edit Prompt", "Edit the node’s text without opening Resolve & Preview.", "pencil-simple", "write"],
        ["Resolve / Preview", "Resolve & Preview", "Preview or lock resolved text, manage recipes and edit Director variables.", "eye", "main"],
    ];
    const toggleValues = new Map();
    for (const [key, label, tooltip, icon, kind] of controls) {
        const field = widget(node, key);
        if (!field) continue;
        field.label = label;
        if (icon) addNodeIcon(field, icon, kind);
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
            ENVY_THIEF_DATA: (node, name) => editorValue(node, name, () => thiefSnapshot(node, app.rootGraph ?? app.graph)),
            PROMPTENVY_SEED_SOURCE: seedSelector,
            ENVY_REPEATER_SOURCE: repeaterSelector,
            ENVY_INFO_PASSES: (node, name) => editorValue(node, name, () => "[]"),
            PROMPTENVY_LOG_LORAS: (node, name) => editorValue(node, name,
                () => app.ui.settings.getSettingValue(logSetting) === true),
            PROMPTENVY_HISTORY_COUNT(node, name) {
                const field = node.addWidget("button", name, "", () => {}, {serialize:true});
                field.label = "Test rule";
                field.serializeValue = () => conditionHistory(api, node);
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
        setupNodeIcons(app);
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
        settings.addSetting({
            id:buttonStyleSetting, name:"Button style", type:"combo", defaultValue:buttonStyles[0], options:buttonStyles,
            onChange(value) {
                setButtonStyle(value);
                app.canvas?.setDirty?.(true, true);
            },
            tooltip:"Icons only shows a button's name when you hover it. Buttons on nodes keep their text, and small icon buttons keep their icon.",
        });
        setupButtonStyle(settings.getSettingValue(buttonStyleSetting));
        for (const [id, name, defaultValue, tooltip] of [
            [sizeSetting, "Remember window size", true, "Restore the size of PromptEnvy windows when reopened."],
            [placementSetting, "Remember window placement", true, "Restore window positions when reopened."],
            [magnifierSetting, "Magnify text while selecting", true, "Show an enlarged view of the text above the pointer while you drag to select it."],
            [logSetting, "Display LoRAs loaded", false, "Print the LoRA path and model weight in the ComfyUI server console when a loader applies it."],
        ]) settings.addSetting({id, name, type:"boolean", defaultValue, tooltip,
            onChange:enabled => toggleChanged(id, name, enabled)});
        setupMagnifier(() => settings.getSettingValue(magnifierSetting) !== false);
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
        setupCommunity(app.ui.settings, api);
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
            id:"PromptEnvy.LocalAI.KeepLoaded", name:"Keep local model loaded (minutes)", type:"number", defaultValue:5,
            attrs:{min:0,max:60,step:1}, tooltip:"How long GGUF and ComfyUI text models stay in memory after a request. 0 unloads right away. Queueing a workflow always unloads them.",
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
            onChange:enabled => toggleChanged(wordsId, "Predict next words", enabled),
            id: wordsId, name: "Predict next words", type: "boolean", defaultValue: true,
            tooltip: "Offer the next word or phrase while you type, learned from your recorded prompts. Nothing leaves this ComfyUI server and browser.",
        });
        app.ui.settings.addSetting({
            onChange:enabled => toggleChanged(spacesId, "Auto remove underscores", enabled),
            id: spacesId, name: "Auto remove underscores", type: "boolean", defaultValue: false,
            tooltip: "Replace underscores with spaces in suggestions and inserted tags. Wildcards stay intact.",
        });
        const id = "PromptEnvy.Autocomplete.DictionaryURL";
        const warn = detail => showWarning(app, detail);
        for (const kind of ["History", "Snippets"]) {
            app.ui.settings.addSetting({
                id: "PromptEnvy.Storage." + kind + "Directory",
                name: kind + " directory", type: "text", defaultValue: "PromptEnvy",
                tooltip: "Folder relative to your ComfyUI user directory. Switching does not move files. Reload after changing.",
            });
        }
        // Problems a node worked around while the workflow kept running.
        api.addEventListener("promptenvy-warning", ({detail}) => warn(detail.message));
        setupHistory(app, api, warn, toggleChanged);
        setupInspector(api, settings, toggleChanged, app);
        for (const key of [monitorSetting, sizeSetting, placementSetting, magnifierSetting, logSetting, forceSetting, watchId, spacesId, wordsId, "PromptEnvy.History.Record"]) {
            trackSetting(key, settings.getSettingValue(key));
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
        if (["EnvyThiefWidget", "EnvyThiefKSampler", "EnvyThiefReceiver", "EnvyThiefReadWidget"].includes(node.comfyClass)) return setupThiefReceiver(node, () => app.rootGraph ?? app.graph ?? node.graph?.rootGraph ?? node.graph, enableDragging);
        if (node.comfyClass === "EnvyThief") return setupThiefAppearance(node, openThiefReadout);
        if (["EnvyTrigger", "EnvyGo"].includes(node.comfyClass)) return triggers(app, api).attach(node);
        if (node.comfyClass === "EnvyInfo") {
            addNodeIcon(node.addWidget("button", "API debug", null, () => openApiDebug(api, enableDragging), {serialize:false}), "bug", "refine");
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
            closePreview(node);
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
        node.addWidget("button", "Edit Prompt", null, () => openPromptInput(node), {serialize:false});
        node.addWidget("button", "Resolve / Preview", null, () => openEditor(node), { serialize: false });
        setupPromptMenu(node);
        layoutSeeds(node);
        setupNegativePrompt(node);
    },
});
