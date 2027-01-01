// PromptEnvy's entries in ComfyUI's settings, and what changing them does. They are added in the order shown here.
import { buttonStyles, buttonStyleSetting, setButtonStyle, setupButtonStyle } from "./shared/button_style.js";
import { setupCommunity } from "./community/community_store.js";
import { envyLog, envyWarn, showWarning } from "./shared/console.js";
import { configure, setupWords } from "./editor/dictionary.js";
import { setupHistory } from "./history/history.js";
import { chooseTabLayout } from "./nodes/attached.js";
import { tabLayouts } from "./nodes/attached_store.js";
import { setSignalStyle } from "./director/signals.js";
import { signalStyles } from "./director/signals_store.js";
import { monitorSetting, setupInspector } from "./inspector/inspector_recorder.js";
import { refreshNegativePrompts } from "./nodes/node_prompt.js";
import { negativeSetting } from "./nodes/prompt_node.js";
import { populateLoras } from "./lora/lora_store.js";
import { magnifierSetting, setupMagnifier } from "./shared/magnifier.js";
import { modelPathModes, modelPathSetting, setModelPathMode } from "./ai/model_paths.js";
import { announceSetting, toggleChanged, trackSetting } from "./settings_store.js";
import { stashConfirmSetting } from "./library/stash_store.js";
import { maxId, spacesId, wordsId } from "./history/suggestions.js";
import { budgetId, encoderId, families, filenameId, wordCounter } from "./editor/token_store.js";
import { watchId } from "./editor/wildcard_panel.js";
import { placementSetting, sizeSetting } from "./shared/windows.js";

export const logSetting = "PromptEnvy.LoRAs.DisplayLoaded";
const tabLayoutSetting = "PromptEnvy.Display.AdapterTabs";
const signalSetting = "PromptEnvy.Display.Signals";
const forceSetting = "PromptEnvy.LoRAs.ForcePopulate";
const dictionarySetting = "PromptEnvy.Autocomplete.DictionaryURL";
// Switches whose changes are reported in the server console.
const reported = [monitorSetting, sizeSetting, placementSetting, magnifierSetting, negativeSetting, logSetting, forceSetting,
    watchId, spacesId, wordsId, "PromptEnvy.History.Record"];

// warn shows a problem to the user.
export function setupSettings(app, api, warn) {
    const {settings} = app.ui;
    addWindowSettings(settings, app);
    addLoraSettings(settings, api, app);
    setupCommunity(settings, api);
    addModelSettings(settings);
    addEditorSettings(settings);
    for (const kind of ["History", "Snippets"]) settings.addSetting({
        id:"PromptEnvy.Storage." + kind + "Directory", name:kind + " directory", type:"text", defaultValue:"PromptEnvy",
        tooltip:"Folder relative to your ComfyUI user directory. Switching does not move files. Reload after changing.",
    });
    setupHistory(app, api, warn, toggleChanged);
    setupInspector(api, settings, toggleChanged, app);
    // ComfyUI reports saved values while settings are added, so only later changes count.
    for (const id of reported) trackSetting(id, settings.getSettingValue(id));
    setupWords(settings);
    addDictionarySetting(settings, warn);
}

// An on or off setting whose changes are reported.
function addSwitch(settings, id, name, defaultValue, tooltip) {
    settings.addSetting({id, name, type:"boolean", defaultValue, tooltip, onChange:enabled => toggleChanged(id, name, enabled)});
}

function addWindowSettings(settings, app) {
    settings.addSetting({
        id:negativeSetting, name:"Enable negative prompts", type:"boolean", defaultValue:false,
        tooltip:"Show the negative prompt on PromptEnvy nodes, in Resolve & Preview and in Pre-preview cleanup. When off, negative text already on a node is kept and still used by its connections.",
        onChange(enabled) {
            toggleChanged(negativeSetting, "Enable negative prompts", enabled);
            // Nodes read the new value once it is saved.
            queueMicrotask(() => refreshNegativePrompts(app.rootGraph ?? app.graph));
        },
    });
    settings.addSetting({id:stashConfirmSetting, name:"Confirm before deleting stash entries", type:"boolean", defaultValue:true});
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
    settings.addSetting({
        id:tabLayoutSetting, name:"Attached adapter tabs", type:"combo", defaultValue:tabLayouts[0], options:tabLayouts, onChange:chooseTabLayout,
        tooltip:"Vertical tabs hang beside the node and take less room between nodes. Horizontal tabs stay on one row.",
    });
    chooseTabLayout(settings.getSettingValue(tabLayoutSetting));
    settings.addSetting({
        id:signalSetting, name:"Broadcast lights", type:"combo", defaultValue:signalStyles[0], options:signalStyles, onChange:setSignalStyle,
        tooltip:"The colored lights around a broadcasting PromptEnvy node and its clients. Still keeps the colors without the movement.",
    });
    setSignalStyle(settings.getSettingValue(signalSetting));
    addSwitch(settings, sizeSetting, "Remember window size", true, "Restore the size of PromptEnvy windows when reopened.");
    addSwitch(settings, placementSetting, "Remember window placement", true, "Restore window positions when reopened.");
    addSwitch(settings, magnifierSetting, "Magnify text while selecting", true, "Show an enlarged view of the text above the pointer while you drag to select it.");
    setupMagnifier(() => settings.getSettingValue(magnifierSetting) !== false);
}

function addLoraSettings(settings, api, app) {
    const logs = () => settings.getSettingValue(logSetting) === true;
    addSwitch(settings, logSetting, "Display LoRAs loaded", false,
        "Print the LoRA path and model weight in the ComfyUI server console when a loader applies it.");
    // Tell the server the current choice on every new connection, since it forgets when it restarts.
    let synced;
    const syncLogging = () => {
        if (!api.clientId || api.clientId === synced) return;
        synced = api.clientId;
        announceSetting(logSetting, "Display LoRAs loaded", logs(), true);
    };
    syncLogging();
    api.addEventListener("status", syncLogging);
    api.addEventListener("reconnected", () => { synced = undefined; syncLogging(); });
    api.addEventListener("executed", ({detail}) => {
        if (logs()) for (const message of detail.output?.promptenvy_load_log || []) envyLog(message);
        for (const message of detail.output?.promptenvy_warnings || []) showWarning(app, message);
    });

    // Works like a button: it switches itself off when the catalog is ready.
    settings.addSetting({id:forceSetting, name:"Force LoRA populate", type:"boolean", defaultValue:false,
        tooltip:"Switch on to rebuild the local LoRA catalog now. Resets when finished.",
        async onChange(enabled) {
            if (!toggleChanged(forceSetting, "Force LoRA populate", enabled) || !enabled) return;
            try { await populateLoras(api, true); }
            catch (error) { alert(error.message); }
            finally { await settings.setSettingValue(forceSetting, false); }
        }});
    // Leave ComfyUI a moment to finish loading first.
    setTimeout(() => populateLoras(api).catch(error => envyWarn("LoRA index", error)), 1000);
}

// Models that scripts and Zen use.
function addModelSettings(settings) {
    for (const [key, name, tooltip] of [
        ["TextModel", "TextGen model", "Installed text encoder filename or relative path."],
        ["EncoderType", "TextGen encoder type", "ComfyUI CLIP type. Defaults to krea2 when available."],
        ["GGUFModel", "GGUF model", "Installed GGUF filename, full path or model ID."],
    ]) settings.addSetting({id:"PromptEnvy.Scripts." + key, name, type:"text", defaultValue:"", tooltip});
    settings.addSetting({
        id:"PromptEnvy.Scripts.GGUFLayers", name:"GGUF GPU layers", type:"number", defaultValue:0,
        attrs:{min:-1,max:256,step:1}, tooltip:"0 for CPU, -1 for full GPU, or the number of layers to offload.",
    });
    settings.addSetting({
        id:"PromptEnvy.LocalAI.KeepLoaded", name:"Keep local model loaded (minutes)", type:"number", defaultValue:5,
        attrs:{min:0,max:60,step:1}, tooltip:"How long GGUF and ComfyUI text models stay in memory after a request. 0 unloads right away. Queueing a workflow always unloads them.",
    });
}

function addEditorSettings(settings) {
    settings.addSetting({
        id:"PromptEnvy.Scripts.ResolutionOrder", name:"Resolution order", type:"combo",
        options:["As written", "Local text first", "Functions first"], defaultValue:"As written",
        tooltip:"Choose which operations draw from the seed first. Choices and wildcards used as arguments always resolve before their function.",
    });
    addSwitch(settings, watchId, "Watch wildcard files", false,
        "Check shared lists every three seconds while the editor is visible. Reopen the editor after changing this setting.");
    // Counts are drawn again once the new value is saved.
    const onChange = () => queueMicrotask(() => document.dispatchEvent(new Event("promptenvy-encoder")));
    settings.addSetting({
        id:encoderId, name:"Prompt counter", type:"combo", options:[wordCounter, ...families], defaultValue:wordCounter, onChange,
        tooltip:"Count words and characters in the editor, or the tokens of the text encoder your workflow uses. CLIP models such as SDXL read 75 tokens at a time.",
    });
    settings.addSetting({
        id:budgetId, name:"Non-CLIP text token budget", type:"number", defaultValue:0, attrs:{min:0, step:1}, onChange,
        tooltip:"Used when the prompt counter shows tokens. Optional warning threshold. 0 shows counts only.",
    });
    settings.addSetting({
        id:filenameId, name:"SentencePiece encoder filename", type:"text", defaultValue:"", onChange,
        tooltip:"Gemma 2 or UMT5 only. Leave blank for discovery or enter the exact relative text_encoders filename.",
    });
    settings.addSetting({
        id:maxId, name:"Max suggestions", type:"slider", defaultValue:6, attrs:{min:1, max:50, step:1},
        tooltip:"Maximum number of tag or wildcard suggestions.",
    });
    addSwitch(settings, wordsId, "Predict next words", true,
        "Offer the next word or phrase while you type, learned from your recorded prompts. Nothing leaves this ComfyUI server and browser.");
    addSwitch(settings, spacesId, "Auto remove underscores", false,
        "Replace underscores with spaces in suggestions and inserted tags. Wildcards stay intact.");
}

function addDictionarySetting(settings, warn) {
    let timer;
    settings.addSetting({
        id:dictionarySetting, name:"Remote tag dictionary URL", type:"text", defaultValue:"",
        tooltip:"Raw UTF-8 tag or tag,count lines. Leave blank for bundled autocomplete.txt.",
        // Wait until typing stops.
        onChange(value) {
            clearTimeout(timer);
            timer = setTimeout(() => configure(value, warn), 600);
        },
    });
    configure(settings.getSettingValue(dictionarySetting), warn);
}
