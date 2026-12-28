// The frame of Resolve & Preview: title bar, tools, prompt panels, status line and preview actions.
import { iconSize, iconSizes, setIconSize } from "../shared/button_style.js";
import { button, element, field, iconButton, iconSelect, menuButton, toolbar } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { names } from "../nodes/prompt_node.js";
import { styleClose } from "../shared/ui.js";

const textSizeKey = "PromptEnvy.editor.textSize";

// The icon of each action, and the kind of tool that colors it. Actions without a label show it on hover.
const actionIcons = {
    library: {icon:"books", kind:"write"},
    pairs: {icon:"cards", kind:"write"},
    lists: {icon:"asterisk", kind:"write"},
    dictionary: {icon:"book-open-text", kind:"write"},
    "import-image": {icon:"image", kind:"write"},
    history: {icon:"clock-counter-clockwise", kind:"keep"},
    memory: {icon:"brain", kind:"keep"},
    stash: {icon:"archive", kind:"keep"},
    transfer: {icon:"swap", kind:"keep"},
    recipe: {icon:"cooking-pot", kind:"refine"},
    "pre-preview": {icon:"broom", kind:"refine"},
    "api-debug": {icon:"bug", kind:"refine"},
    critique: {icon:"list-checks", kind:"refine"},
    broadcast: {icon:"broadcast", kind:"direct"},
    expand: {icon:"corners-out", unlabeled:true},
    fetch: {icon:"arrows-clockwise"},
    "stop-waiting": {icon:"stop"},
    execute: {icon:"lightning"},
    undo: {icon:"arrow-u-up-left", unlabeled:true},
    redo: {icon:"arrow-u-up-right", unlabeled:true},
    restore: {icon:"arrow-counter-clockwise"},
    save: {icon:"floppy-disk"},
    resolve: {icon:"play"},
    reroll: {icon:"dice-three"},
    lock: {icon:"lock-simple"},
    more: {icon:"dots-three"},
};

export function editorFrame() {
    const actions = {};
    function action(name, label, title = "", props = {}) {
        const {icon:image, kind, unlabeled} = actionIcons[name] ?? {};
        const control = unlabeled ? iconButton(image, label, null, {kind, title:title || label, ...props}) :
            button(label, null, {title, icon:image, kind, ...props});
        control.dataset.action = name;
        return actions[name] = control;
    }
    const dialog = element("dialog", {className:"pe-modal pe-panel pe-editor", ariaLabel:"Resolve & Preview"});
    const seedLabel = element("span");
    const broadcast = action("broadcast", "Director broadcast", "Link clients by Director name and show shared variables and LoRA mappings.");
    broadcast.setAttribute("role", "switch");
    const close = action("close", "");
    styleClose(close, "Close Resolve & Preview");
    const header = element("header", {className:"pe-modal-header"}, element("strong", {textContent:"PromptEnvy"}),
        seedLabel, iconSelect("text-t", textSizeSelect(dialog)), iconSelect("squares-four", iconSizeSelect()), action("expand", "Focus"), close);
    const critique = action("critique", "Check prompts");
    critique.append(element("span", {className:"pe-count"}));
    const tools = toolbar("Prompt tools", {
        "Insert":[
            action("library", "Library", "Save and insert snippets or reusable macros."),
            action("pairs", "Pairs", "Save and load positive and negative prompts together."),
            action("lists", "Wildcards", "Browse, test and edit wildcard lists."),
            action("import-image", "Import image", "Read prompts from an image."),
        ],
        "Saved work":[
            action("history", "History", "Prompt history"),
            action("memory", "Memory", "Save and restore snippets, variables and previews."),
            action("stash", "Stash", "Reuse text you set aside."),
        ],
        "Cleanup and checks":[
            action("pre-preview", "Pre-preview cleanup", "Choose cleanup to apply before the next preview opens"),
            critique,
        ],
        "Director":[broadcast],
        "Setup":[action("more", "More", "Dictionary, recipes, transfer and API debug")],
    });
    const more = menuButton(actions.more,
        action("dictionary", "Dictionary", "Edit your personal tag suggestions."),
        action("recipe", "Manage recipes", "Create and test recipes or bundles. Add them to each prompt using its cleanup menu."),
        action("transfer", "Transfer", "Export or import prompts and profile backups."),
        action("api-debug", "API debug", "Inspect saved Civitai responses."));

    const status = element("p");
    status.setAttribute("role", "status");
    const clientStatus = element("span", {className:"pe-client-status"});
    clientStatus.setAttribute("aria-live", "polite");
    const cleanupNote = element("small", {hidden:true});
    cleanupNote.dataset.prePreviewNote = "";
    const discardNote = element("small", {hidden:true, textContent:"You closed this editor with unsaved edits. Undo brings them back."});
    const cleanup = element("input", {type:"checkbox"});
    cleanup.dataset.action = "cleanup";
    actions.cleanup = cleanup;

    const triggerId = element("select");
    const moveToTrigger = element("input", {type:"checkbox"});
    const triggers = element("span", {hidden:true},
        element("label", {}, "Trigger ID ", triggerId),
        action("execute", "Execute", "Queue this branch using current workflow values. Unsaved editor changes stay in the editor."),
        element("label", {}, moveToTrigger, "Move to trigger on execute"));
    triggers.dataset.triggers = "";

    dialog.append(header, tools, more, element("main"),
        element("div", {className:"pe-client-bar", hidden:true}, clientStatus, action("fetch", "Fetch clients")),
        element("div", {className:"pe-editor-status"}, status,
            action("stop-waiting", "Stop waiting", "Return to editing. Submitted ComfyUI jobs may continue.", {hidden:true})),
        cleanupNote, discardNote,
        element("footer", {},
            action("undo", "Undo", "Undo · Ctrl/⌘+Z"), action("redo", "Redo", "Redo · Ctrl/⌘+Shift+Z"),
            element("label", {hidden:true, title:"Apply both cleanup chains. Turn off to bypass them without deleting any steps."}, cleanup, " Apply cleanup"),
            triggers,
            element("div", {className:"pe-editor-finish"},
                action("restore", "Restore templates", "Bring back the text from before the preview was locked."),
                action("save", "Save templates", "Put the templates on the node. Each run resolves them again."),
                action("resolve", "Resolve", "Preview with this seed · Ctrl/⌘+Enter"),
                action("reroll", "Reroll", "Preview with the next seed · Ctrl/⌘+Shift+Enter"),
                action("lock", "Lock preview", "Put this exact preview on the node.", {className:"pe-button-accept"}))));
    return {dialog, tools, actions, status, cleanupNote, discardNote, seedLabel, triggers, triggerId, moveToTrigger};
}

function textSizeSelect(dialog) {
    const select = field("select", "Working text size", {title:"Working text size for templates, previews and Zen"});
    for (const size of [14, 16, 18, 20, 22, 24, 28]) select.add(new Option(size, size));
    try { select.value = localStorage.getItem(textSizeKey) ?? "14"; } catch {}
    if (!select.value) select.value = "14";
    const update = () => dialog.style.setProperty("--pe-working-text-size", select.value + "px");
    update();
    select.onchange = () => {
        update();
        try { localStorage.setItem(textSizeKey, select.value); } catch {}
    };
    return select;
}

function iconSizeSelect() {
    const select = field("select", "Icon size", {title:"Icon size for buttons in every PromptEnvy window", onchange:() => setIconSize(select.value)});
    for (const size of iconSizes) select.add(new Option(size + "%", size));
    select.value = iconSize();
    return select;
}

// A template and its editable preview, side by side.
export function promptPanel(side) {
    const meter = () => element("output", {ariaLive:"off"});
    const template = field("textarea", side + " template", {id:"pe-template-" + side});
    const preview = field("textarea", side + " preview");
    const suggest = button("Suggest", null, {icon:"sparkle", kind:"write", ariaLabel:"Suggestions for " + side,
        title:"Suggestions · Tags that go with this template"});
    const addLora = button("LoRA", null, {className:"pe-lora-add", icon:"stack-plus", kind:"direct", ariaLabel:"Add LoRA to " + side,
        title:"Add LoRA · Browse your LoRAs or type <lora: in the template"});
    const row = element("section", {},
        // Naming the template keeps a click on the panel resize handle from activating the first button in its label.
        element("label", {htmlFor:template.id}, element("span", {}, "Template", suggest, addLora, meter()), template),
        element("label", {className:"pe-preview"}, element("span", {}, "Editable preview",
            element("b", {className:"pe-outdated", textContent:"Outdated"}), meter()), preview));
    const positive = side === names[0];
    const panel = element("details", {className:"pe-prompt"}, element("summary", {},
        icon(positive ? "plus-circle" : "minus-circle", positive ? "write" : "remove"),
        element("span", {className:"pe-prompt-title", textContent:(positive ? "Positive" : "Negative") + " prompt"}), icon("caret-down")), row);
    return {panel, row, template, preview, suggest};
}
