// The frame of Resolve & Preview: title bar, prompt panels, status line and actions.
import { button, element, field } from "./components.js";
import { names } from "./prompt_node.js";

const historyIcon = `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H20v18H7.5A2.5 2.5 0 0 1 5 17.5z"/><path d="M5 5v13M9 6h7M9 10h7M9 14h5"/></svg>`;
const textSizeKey = "PromptEnvy.editor.textSize";

export function editorFrame() {
    const actions = {};
    function action(name, label, title = "", props = {}) {
        const control = button(label, null, {title, ...props});
        control.dataset.action = name;
        return actions[name] = control;
    }
    const dialog = element("dialog", {className:"pe-modal pe-panel pe-editor"});
    const seedLabel = element("span");
    const broadcast = action("broadcast", "Director broadcast", "Link clients by Director name and show shared variables and LoRA mappings.");
    broadcast.setAttribute("role", "switch");
    const history = action("history", "", "Prompt history", {ariaLabel:"Prompt history", innerHTML:historyIcon});
    const header = element("header", {className:"pe-modal-header"}, element("strong", {textContent:"PromptEnvy"}),
        broadcast, seedLabel,
        action("import-image", "Import image"), action("dictionary", "Dictionary"), action("transfer", "Transfer"),
        action("memory", "Memory"), history, action("pairs", "Pairs"),
        action("library", "Library", "Save and insert snippets or reusable macros."), action("lists", "Wildcards"),
        textSizeSelect(dialog), action("expand", "Focus"), action("close", "Close"));

    const status = element("p");
    status.setAttribute("role", "status");
    const clientStatus = element("div", {className:"pe-client-status", hidden:true});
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

    dialog.append(header, element("main"), clientStatus,
        element("div", {className:"pe-editor-status"}, status,
            action("stop-waiting", "Stop waiting", "Return to editing. Submitted ComfyUI jobs may continue.", {hidden:true}),
            action("critique", "Check prompts")),
        cleanupNote,
        element("footer", {},
            action("recipe", "Manage recipes", "Create and test recipes or bundles. Add them to each prompt using its cleanup menu."),
            action("pre-preview", "Pre-preview cleanup", "Choose cleanup to apply before the next preview opens"),
            element("label", {hidden:true, title:"Apply both cleanup chains. Turn off to bypass them without deleting any steps."}, cleanup, " Apply cleanup"),
            action("api-debug", "API debug"), action("resolve", "Resolve"), action("reroll", "Reroll"),
            action("undo", "Undo"), action("redo", "Redo"), action("save", "Save templates"),
            action("fetch", "Fetch clients", "", {hidden:true}), action("restore", "Restore templates"),
            triggers, action("lock", "Lock preview", "", {className:"pe-button-accept"})));
    return {dialog, actions, status, cleanupNote, seedLabel, triggers, triggerId, moveToTrigger};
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
    const meter = () => element("output", {title:"Standard CLIP-L · 75 text tokens plus start and end per chunk"});
    const template = field("textarea", side + " template", {id:"pe-template-" + side});
    const preview = field("textarea", side + " preview");
    const suggest = button("Suggestions", null, {className:"pe-check", ariaLabel:"Suggestions for " + side});
    const addLora = button("+ LoRA", null, {className:"pe-check pe-lora-add", ariaLabel:"Add LoRA to " + side,
        title:"Search LoRA paths or type <lora: in the template"});
    const row = element("section", {},
        // Naming the template keeps a click on the panel resize handle from activating the first button in its label.
        element("label", {htmlFor:template.id}, element("span", {}, "Template", suggest, addLora, meter()), template),
        element("label", {}, element("span", {}, "Editable preview", meter()), preview));
    const panel = element("details", {},
        element("summary", {textContent:(side === names[0] ? "Positive" : "Negative") + " prompt"}), row);
    return {panel, row, template, preview, suggest};
}
