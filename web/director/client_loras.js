// The LoRA list under an Envyous Client's text. It edits the tags in that text, like the list in Resolve & Preview.
import { api } from "../../../scripts/api.js";
import { app } from "../../../scripts/app.js";
import { recommendationModel } from "../editor/autocomplete.js";
import { loraControls } from "../lora/loras.js";
import { refreshAfter } from "../nodes/node_widgets.js";
import { widget } from "../nodes/prompt_node.js";
import { element } from "../shared/components.js";
import { loadUIStyles } from "../shared/ui.js";
import { enableDragging } from "../shared/windows.js";

// The canvas view keeps a wider margin around it than Nodes 2.0.
export const barHeight = () => globalThis.LiteGraph?.vueNodesMode ? 34 : 54;

export function setupClientLoras(node) {
    const template = widget(node, "template");
    if (!node.addDOMWidget || !template) return;
    loadUIStyles();
    // Nodes 2.0 draws its own text box, so the list works on a copy of the text that is never shown.
    const copy = element("textarea", {hidden:true, value:template.value});
    const box = element("label", {className:"pe-node-loras", tabIndex:-1}, copy);
    // Like ComfyUI's text boxes, scroll instead of zooming once clicked.
    box.dataset.captureWheel = "true";
    // Keep ComfyUI from moving the node while a slider or row is dragged.
    box.addEventListener("pointerdown", event => event.stopPropagation());

    const field = node.addDOMWidget("Client LoRAs", "custom", box, {serialize:false, getMinHeight:barHeight, getMaxHeight:barHeight});
    // Under the text. Saved values are matched by position, so it must not take one.
    field.serialize = false;
    node.widgets.splice(node.widgets.indexOf(field), 1);
    node.widgets.splice(node.widgets.indexOf(template) + 1, 0, field);
    loraControls(copy, api, () => recommendationModel(node, copy), enableDragging, {onNode:true});

    copy.addEventListener("input", () => {
        if (copy.value === template.value) return;
        node.graph?.beforeChange?.();
        template.value = copy.value;
        template.callback?.(copy.value, app.canvas, node);
        node.graph?.afterChange?.();
        node.setDirtyCanvas?.(true, true);
    });
    function follow() {
        if (copy.value === template.value) return;
        copy.value = template.value;
        copy.dispatchEvent(new Event("input"));
    }
    refreshAfter(node, "configure", follow);
    const changed = template.callback;
    template.callback = function(...args) {
        const result = changed?.apply(this, args);
        follow();
        return result;
    };
}
