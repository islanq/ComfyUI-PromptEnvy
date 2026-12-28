// Connects features to the text boxes on nodes, whichever way ComfyUI draws them.
import { app } from "../../../scripts/app.js";
import { textBox } from "./node_widgets.js";
import { widget } from "./prompt_node.js";

const connections = new WeakMap();
const connected = new WeakSet();

// Call connect with the widget's text box, and with each new one Nodes 2.0 draws for it.
export function onTextBox(node, key, connect) {
    if (!connections.has(node)) connections.set(node, new Map());
    connections.get(node).set(key, connect);
    const field = textBox(widget(node, key));
    if (field) connect(field);
}

// Nodes 2.0 draws its own box and replaces it freely, so connect one when it is focused.
// The capture phase runs first, so connect can listen for this same focus.
document.addEventListener("focus", ({target}) => {
    if (!target.matches?.('[data-part="widget-textarea"] textarea') || connected.has(target)) return;
    const id = target.closest("[data-node-id]")?.dataset.nodeId;
    const node = id && app.canvas.graph?.getNodeById(id), label = target.labels[0]?.textContent;
    for (const [key, connect] of connections.get(node) ?? []) {
        const {label:shown, name} = widget(node, key) ?? {};
        if ((shown || name) !== label) continue;
        connected.add(target);
        return connect(target);
    }
}, true);
