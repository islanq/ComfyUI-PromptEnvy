// Opens and closes Zen, the roomy version of the selection menu, and connects its three parts:
// the text and instructions (zen_input.js), the result (zen_result.js) and the settings (zen_sampling.js, zen_controls.js).
import { element, setIcon, setLabel } from "../shared/components.js";
import { generate, stopGenerating } from "./rewrite_generate.js";
import { appear, leaveCopy } from "../shared/fade.js";
import { styleClose } from "../shared/ui.js";
import { systemPromptControls } from "./zen_controls.js";
import { instructionEditor, sourceEditor } from "./zen_input.js";
import { resultView } from "./zen_result.js";
import { zenControls } from "./zen_sampling.js";

const markup = `
    <div class="pe-zen-columns">
    <div class="pe-zen-input">
    <div class="pe-zen-caption"><strong>Your text</strong><small></small></div>
    <textarea aria-label="Selected text"></textarea>
    <label class="pe-zen-option" title="Sends up to 240 characters on each side for context"><input type="checkbox" data-context>
        Let the model read the text around it</label>
    <div class="pe-zen-instructions"><div class="pe-zen-caption"><strong>Instructions</strong></div>
    <textarea aria-label="Custom instructions" placeholder="Describe your changes…"></textarea>
    <div class="pe-zen-presets"></div></div></div>
    <div class="pe-zen-output">
    <div class="pe-zen-caption"><strong>Result</strong><small aria-live="polite"></small></div>
    <textarea readonly aria-label="Final result" placeholder="Choose a template or describe your edit, then generate."></textarea>
    <div class="pe-zen-ding" hidden></div>
    <div hidden><small>Choices · hover to preview, click to select</small><div class="pe-zen-options"></div></div></div></div>
    <div class="pe-zen-actions"><button data-generate>Generate</button>
    <button disabled></button><button disabled></button></div>`;

const hiddenInZen = ({actions, menu}) => [...actions, menu.stash];

// Open Zen, go back to the menu, or grow a launched result into the full window.
export function toggleZen(tools) {
    const {panel, zen, zenButton} = tools;
    leaveCopy(panel);
    appear(panel);
    if (!zen) return openZen(tools);
    if (panel.classList.contains("pe-launch")) {
        panel.classList.remove("pe-launch");
        panel.querySelector(".pe-zen-grip strong").textContent = "Zen";
        setIcon(zenButton, "corners-in", "Compact");
        zen.render();
        return;
    }
    leaveZen(tools);
    tools.position();
}

// Put the shared controls back in the menu.
export function leaveZen(tools) {
    const {cancel, debug, modelBar, models, panel, results, status, zen, zenButton} = tools;
    if (!zen) return;
    // Disconnect before the shared popover returns to compact dimensions.
    zen.stopLayout();
    panel.style.width = panel.style.height = "";
    cancel.before(zenButton, debug.open);
    models.box.before(modelBar);
    results.before(status);
    panel.querySelector(".pe-zen-grip").remove();
    for (const key of ["margin","inset","position"]) panel.style.removeProperty(key);
    zen.remove();
    tools.zen = null;
    tools.showModels(false);
    tools.refreshMonitor();
    panel.classList.remove("pe-zen", "pe-launch");
    setIcon(zenButton, "flower-lotus", "Zen");
    for (const action of hiddenInZen(tools)) action.hidden = false;
}

function openZen(tools) {
    const {api, custom, debug, editorLayout, instructions, modelBar, models, panel, zenButton} = tools;
    panel.style.removeProperty("inset");
    panel.classList.add("pe-zen");
    for (const action of hiddenInZen(tools)) action.hidden = true;
    const editingCustom = !custom.hidden;
    custom.hidden = true;
    setIcon(zenButton, "corners-in", "Compact");
    const zen = tools.zen = element("div", {className:"pe-zen-body", innerHTML:markup});
    panel.append(zen);
    zen.models = models;
    zenControls(panel, zen);
    systemPromptControls(api, zen);
    models.sync();
    // Other sources are listed when the picker opens, since their server may be off.
    const provider = models.config()?.provider ?? "native";
    const ready = ["native", "comfy"].includes(provider) ? models.load() : undefined;

    const generateButton = zen.querySelector("[data-generate]");
    const resetLabel = () => setLabel(generateButton, "sparkle", "Generate");
    const result = resultView(tools, zen);
    const source = sourceEditor(tools, zen);
    const {picker, command} = instructionEditor(tools, zen, editingCustom, resetLabel);
    const isEmpty = () => !command.value.trim() && !zen.systemPrompt()?.trim();
    generateButton.onclick = () => {
        if (tools.active.pending) return stopGenerating(tools);
        if (isEmpty()) return command.focus();
        const mode = ["Rewrite","Expand","Condense","Alternatives"].includes(picker.value) ? picker.value : "Custom";
        if (mode === "Custom") instructions.value = command.value;
        generate(tools, mode);
    };
    command.onkeydown = e => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            if (!tools.active.pending) generateButton.click();
        }
    };
    zen.render = () => {
        const {pending, review} = tools.active;
        source.render();
        setLabel(generateButton, pending ? "stop" : "sparkle", pending ? "Cancel" : review ? "Regenerate" : "Generate");
        result.render(review);
    };

    const grip = panel.querySelector(".pe-zen-grip");
    const exit = element("button");
    styleClose(exit, "Close Zen");
    exit.onpointerdown = event => event.stopPropagation();
    exit.onclick = tools.close;
    grip.append(modelBar, zenButton, debug.open, exit);

    // Run an instruction from the menu, showing only the result.
    zen.launch = async value => {
        picker.value = value;
        picker.dispatchEvent(new Event("change"));
        if (!picker.value || picker.value === "Custom") return;
        if (models.usesComfy()) await ready;
        if (tools.zen !== zen || !tools.active) return;
        if (!models.config()) {
            tools.status.textContent = "Choose a model in Zen first.";
            return tools.showModels(true);
        }
        panel.classList.add("pe-launch");
        grip.querySelector("strong").textContent = "Launch · " + picker.selectedOptions[0].text;
        setIcon(zenButton, "corners-out", "Open Zen");
        result.showSurroundings();
        generateButton.click();
    };
    zen.render();
    zen.stopLayout = editorLayout(panel, "PromptEnvy.zen.layout.v1", false,
        {boxes:[source.box, command, ...result.boxes], refit:zen.keepVisible});
    if (!models.config()) tools.showModels(true);
}
