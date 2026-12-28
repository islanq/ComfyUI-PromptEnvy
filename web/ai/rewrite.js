// The menu that opens on selected text. It grows into Zen for longer edits.
// The menu's parts are in rewrite_menu.js, rewrite_fields.js, rewrite_presets.js and rewrite_generate.js. Zen starts in zen.js.
import { button, element, iconButton } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { textStyles } from "../shared/magnifier.js";
import { modelDebug, nativeMonitor } from "./model_controls.js";
import { modelPicker } from "./model_picker.js";
import { watchField } from "./rewrite_fields.js";
import { generate } from "./rewrite_generate.js";
import { selectionMenu } from "./rewrite_menu.js";
import { savedPresets } from "./rewrite_presets.js";
import { scriptDefaults } from "./rewrite_store.js";
import { savedAt } from "../shared/save_notice.js";
import { leaveZen, toggleZen } from "./zen.js";

export function attachRewrite(dialog, templates, fields, api, checkpoint, count, editorLayout, scriptSettings, {quick = false, surrounding = {}} = {}) {
    const panel = element("div", {className:"pe-rewrite", popover:"auto", role:"dialog", ariaLabel:"Selection tools"});
    panel.innerHTML = '<button>Rewrite</button><button>Expand</button><button>Condense</button>' +
        '<button>Alternatives</button><button>Custom</button><button>Model</button><button>Cancel</button>' +
        '<div hidden><textarea aria-label="Describe the edit" placeholder="Describe the edit"></textarea>' +
        '<select aria-label="Saved instructions"></select><button>Save</button><button>Remove</button><button>Run</button></div>' +
        '<small role="status"></small><div data-rewrites></div>';
    dialog.append(panel);
    const custom = panel.querySelector("div"), instructions = custom.querySelector("textarea");
    const status = panel.querySelector("small");
    const [rewrite, expand, condense, alternatives, edit, setup, cancel, save, remove, run] = panel.querySelectorAll("button");

    // Closing focuses the field again, which reports its selection as new. Remember it so the menu stays closed.
    function forget() {
        tools.dismissed = tools.active ?? tools.dismissed;
        tools.active = null;
    }

    // Everything the menu and Zen share.
    const tools = {
        api, dialog, panel, custom, instructions, status, checkpoint, count, editorLayout, quick, surrounding, cancel,
        presets:panel.querySelector("select"), results:panel.querySelector("[data-rewrites]"),
        actions:[rewrite, expand, condense, alternatives, edit],
        debug:modelDebug(cancel, editorLayout),
        // The selection being edited: {field, side, preview, original, start, end}. preview is true for a resolved prompt.
        // Zen adds the edited text, and generating adds mode, pending and review, which holds the replies.
        active:undefined,
        controller:undefined,  // Stops the request that is running.
        zen:null,              // Zen's body while it is open.

        // Keep the menu beside the selected text. Zen places itself.
        position() {
            if (tools.zen || !tools.active) return;
            const {left, top, bottom} = selectionBox(tools.active);
            const fits = bottom + 6 + panel.offsetHeight <= innerHeight - 8;
            const above = top - 6 - panel.offsetHeight;
            panel.style.left = Math.max(4, Math.min(left, innerWidth - panel.offsetWidth - 6)) + "px";
            panel.style.top = (fits ? bottom + 6 : above >= 4 ? above : Math.max(4, innerHeight - panel.offsetHeight - 8)) + "px";
        },
        select:(...selection) => select(tools, ...selection),
        close() {
            tools.controller?.abort();
            forget();
            panel.hidePopover();
        },
        applySelection:(...edit) => applySelection(tools, ...edit),
    };
    tools.refreshMonitor = nativeMonitor(panel, api, status, tools.position);
    addModelBar(tools, setup, scriptSettings);
    tools.zenButton = iconButton("flower-lotus", "Zen", () => toggleZen(tools));
    cancel.before(tools.zenButton);
    panel.onbeforetoggle = e => {
        if (e.newState !== "closed") return;
        leaveZen(tools);
        tools.controller?.abort();
        forget();
    };
    cancel.onclick = tools.close;
    cancel.hidden = true;
    tools.zenButton.dataset.expand = "";
    tools.menu = selectionMenu(tools);
    dialog.addEventListener("close", tools.close);
    for (const [side, template] of Object.entries(templates))
        for (const field of [template, fields[side]].filter(Boolean)) watchField(tools, field, side, field !== template);
    savedPresets(tools, save, remove);
    edit.onclick = () => {
        custom.hidden = false;
        tools.position();
        instructions.focus();
    };
    run.onclick = () => generate(tools, "Custom");
    for (const action of [rewrite, expand, condense, alternatives]) action.onclick = () => generate(tools, action.textContent);
}

// Where the selected text is on screen, kept inside its field.
function selectionBox({field, start, end}) {
    const box = field.getBoundingClientRect(), style = getComputedStyle(field);
    const mark = element("mark", {textContent:field.value.slice(start, end) || "\u200b"});
    const copy = element("div", {}, field.value.slice(0, start), mark, field.value.slice(end));
    copy.style.cssText = "position:fixed;visibility:hidden;box-sizing:border-box;";
    for (const name of textStyles) copy.style[name] = style[name];
    copy.style.width = field.clientWidth + "px";
    copy.style.left = box.left + field.clientLeft + "px";
    copy.style.top = box.top + field.clientTop - field.scrollTop + "px";
    field.parentElement.append(copy);
    const {left, top, bottom} = mark.getBoundingClientRect();
    copy.remove();
    const inside = y => Math.max(box.top, Math.min(box.bottom, y));
    return {left, top:inside(top), bottom:inside(bottom)};
}

// The button that shows the chosen model, and the picker it opens.
function addModelBar(tools, setup, scriptSettings) {
    const {api, custom, panel} = tools;
    const name = element("span", {textContent:"Model"});
    setup.replaceChildren(icon("robot", "direct"), name, icon("caret-down"));
    setup.title = "Choose a model";
    setup.setAttribute("aria-expanded", "false");
    const models = tools.models = modelPicker(api, scriptSettings, () => {
        name.textContent = models.summary();
        tools.zen?.syncProvider();
        tools.zen?.syncReferences?.();
        tools.refreshMonitor();
    }, () => { tools.showModels(false); setup.focus(); });
    tools.modelBar = element("div", {className:"pe-model-bar"}, setup, panel.querySelector(".pe-monitor"));
    tools.showModels = open => {
        models.toggle(open);
        setup.setAttribute("aria-expanded", String(!models.box.hidden));
        tools.position();
    };
    setup.onclick = () => tools.showModels();
    models.actions.append(button("Use for scripts", event => useForScripts(tools, scriptSettings, event.currentTarget),
        {icon:"brackets-curly", kind:"direct", title:"Save this model as the default for local script calls"}));
    custom.before(tools.modelBar, models.box);
}

async function useForScripts({models, status}, scriptSettings, control) {
    const config = models.config();
    const defaults = scriptDefaults(config);
    if (!defaults) {
        status.textContent = "Select a ComfyUI text encoder or a GGUF chat model first.";
        return;
    }
    control.disabled = true;
    try {
        for (const [key, value] of Object.entries(defaults))
            await scriptSettings.setSettingValue("PromptEnvy.Scripts." + key, value);
        status.textContent = "Saved default for " + (config.provider === "comfy" ? "local.textGen" : "local.ggufGen");
        models.render();
        savedAt("Saved in the active ComfyUI profile · comfy.settings.json · PromptEnvy.Scripts");
    } catch (error) { status.textContent = error.message; }
    finally { control.disabled = false; }
}

// Open the menu for the text selected in a field, without the spaces around it.
function select(tools, field, side, preview, {allowEmpty = false, range = [field.selectionStart, field.selectionEnd]} = {}) {
    const {active, dialog, panel} = tools;
    if (document.activeElement !== field || field.readOnly || field.disabled || !dialog.open) return;
    const original = field.value;
    const raw = original.slice(...range);
    const text = raw.trim();
    if (!text && !allowEmpty) return tools.close();
    const start = range[0] + raw.length - raw.trimStart().length;
    const end = start + text.length;
    if (active?.field === field && active.start === start && active.end === end && panel.matches(":popover-open")) return;
    tools.controller?.abort();
    leaveZen(tools);
    tools.debug.reset();
    tools.active = {field, side, preview, original, start, end};
    tools.custom.hidden = true;
    tools.showModels(false);
    tools.models.sync();
    tools.status.textContent = "";
    tools.results.replaceChildren();
    panel.showPopover();
    tools.position();
}

// Replace the selection, or add to it, unless the prompt changed since it was selected.
function applySelection(tools, value, append = false, signal) {
    if (!tools.active) return;
    const {field, original, start, end, preview} = tools.active;
    if (signal?.aborted || field.value !== original || field.disabled || field.readOnly) {
        tools.status.textContent = "Prompt changed. Select the text again.";
        return;
    }
    tools.close();
    if (preview) tools.checkpoint();
    field.focus();
    field.setSelectionRange(append ? end : start, end);
    const insert = append && end > 0 ? ", " + value : value;
    // Keep the browser's native undo transaction when available.
    if (!document.execCommand?.("insertText", false, insert)) {
        field.setRangeText(insert, append ? end : start, end, "end");
        field.dispatchEvent(new Event("input", {bubbles:true}));
    }
}
