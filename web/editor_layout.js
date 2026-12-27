// The frame of Resolve & Preview: title bar, tools, prompt panels, status line and preview actions.
import { button, element, field, toolbar } from "./components.js";
import { names } from "./prompt_node.js";
import { styleClose } from "./ui.js";

const textSizeKey = "PromptEnvy.editor.textSize";

// The icon of each action, and the kind of tool that colors it.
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
    undo: {icon:"arrow-u-up-left"},
    redo: {icon:"arrow-u-up-right"},
    restore: {icon:"arrow-counter-clockwise"},
    save: {icon:"floppy-disk"},
    resolve: {icon:"play"},
    reroll: {icon:"dice-three"},
    lock: {icon:"lock-simple"},
};

export function editorFrame() {
    const actions = {};
    function action(name, label, title = "", props = {}) {
        const control = button(label, null, {title, ...actionIcons[name], ...props});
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
        seedLabel, textSizeSelect(dialog), action("expand", "Focus"), close);
    const tools = toolbar("Prompt tools", {
        "Insert":[
            action("library", "Library", "Save and insert snippets or reusable macros."),
            action("pairs", "Pairs", "Save and load positive and negative prompts together."),
            action("lists", "Wildcards", "Browse, test and edit wildcard lists."),
            action("dictionary", "Dictionary", "Edit your personal tag suggestions."),
            action("import-image", "Import image", "Read prompts from an image."),
        ],
        "Saved work":[
            action("history", "History", "Prompt history"),
            action("memory", "Memory", "Save and restore snippets, variables and previews."),
            action("stash", "Stash", "Reuse text you set aside."),
            action("transfer", "Transfer", "Export or import prompts and profile backups."),
        ],
        "Cleanup and checks":[
            action("recipe", "Manage recipes", "Create and test recipes or bundles. Add them to each prompt using its cleanup menu."),
            action("pre-preview", "Pre-preview cleanup", "Choose cleanup to apply before the next preview opens"),
            action("critique", "Check prompts"),
            action("api-debug", "API debug"),
        ],
        "Director":[broadcast],
    });

    const status = element("p");
    status.setAttribute("role", "status");
    const clientStatus = element("span", {className:"pe-client-status"});
    clientStatus.setAttribute("aria-live", "polite");
    const cleanupNote = element("small", {hidden:true});
    cleanupNote.dataset.prePreviewNote = "";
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

    dialog.append(header, tools, element("main"),
        element("div", {className:"pe-client-bar", hidden:true}, clientStatus, action("fetch", "Fetch clients")),
        element("div", {className:"pe-editor-status"}, status,
            action("stop-waiting", "Stop waiting", "Return to editing. Submitted ComfyUI jobs may continue.", {hidden:true})),
        cleanupNote,
        element("footer", {},
            action("undo", "Undo"), action("redo", "Redo"),
            element("label", {hidden:true, title:"Apply both cleanup chains. Turn off to bypass them without deleting any steps."}, cleanup, " Apply cleanup"),
            triggers,
            element("div", {className:"pe-editor-finish"},
                action("restore", "Restore templates"), action("save", "Save templates"),
                action("resolve", "Resolve"), action("reroll", "Reroll"),
                action("lock", "Lock preview", "", {className:"pe-button-accept"}))));
    return {dialog, tools, actions, status, cleanupNote, seedLabel, triggers, triggerId, moveToTrigger};
}

function textSizeSelect(dialog) {
    const select = field("select", "Working text size", {title:"Working text size for templates, previews and Zen"});
    for (const size of [14, 16, 18, 20, 22, 24, 28]) select.add(new Option("Text " + size, size));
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

// A template and its editable preview, side by side.
export function promptPanel(side) {
    const meter = () => element("output", {ariaLive:"off", title:"Standard CLIP-L · 75 text tokens plus start and end per chunk"});
    const template = field("textarea", side + " template", {id:"pe-template-" + side});
    const preview = field("textarea", side + " preview");
    const suggest = button("Suggestions", null, {className:"pe-check", ariaLabel:"Suggestions for " + side});
    const addLora = button("+ LoRA", null, {className:"pe-check pe-lora-add", ariaLabel:"Add LoRA to " + side,
        title:"Browse your LoRAs or type <lora: in the template"});
    const row = element("section", {},
        // Naming the template keeps a click on the panel resize handle from activating the first button in its label.
        element("label", {htmlFor:template.id}, element("span", {}, "Template", suggest, addLora, meter()), template),
        element("label", {}, element("span", {}, "Editable preview", meter()), preview));
    const panel = element("details", {},
        element("summary", {textContent:(side === names[0] ? "Positive" : "Negative") + " prompt"}), row);
    return {panel, row, template, preview, suggest};
}
