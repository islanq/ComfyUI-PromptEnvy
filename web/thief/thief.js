// The nodes that read other nodes through EnvyThief: their hidden snapshot, output type and the reader's own controls.
import { element, field as input, setOptions } from "../shared/components.js";
import { hideEditorValue } from "../nodes/node_widgets.js";
import { openWidgetRules } from "./thief_rules.js";
import { field, thiefSnapshot, widgetRules } from "./thief_store.js";
import { loadUIStyles } from "../shared/ui.js";

const outputTypes = ["INT", "FLOAT", "STRING", "BOOLEAN", "JSON"];

export function setupThiefReceiver(node, rootGraph = () => node.graph?.rootGraph ?? node.graph, enableDragging) {
    if (node.comfyClass === "EnvyThiefReceiver") return sendSnapshot(node, () => thiefSnapshot(node, rootGraph()));
    if (node.comfyClass === "EnvyThiefWidget") return followOutputType(node);
    if (node.comfyClass !== "EnvyThiefReadWidget") return;
    // The reader needs a snapshot only when it is wired straight to a Thief.
    if (field(node, "snapshot")) sendSnapshot(node, () => {
        const slot = node.inputs?.findIndex(input => input.name === "data" && input.link != null) ?? -1;
        const source = slot < 0 ? null : node.getInputNode?.(slot);
        return source?.comfyClass === "EnvyThief" ? thiefSnapshot(node, rootGraph(), "data") : "";
    });
    followOutputType(node, node.addDOMWidget && (update => readerControls(node, update, enableDragging)));
}

// Send what the Thief can see along with the queued workflow.
function sendSnapshot(node, read) {
    const snapshot = field(node, "snapshot");
    hideEditorValue(snapshot);
    snapshot.serializeValue = read;
}

// Name and type the output after the chosen widget. addControls can add controls that show the same choice.
function followOutputType(node, addControls) {
    let controls;
    function update() {
        const type = field(node, "data_type")?.value;
        const output = node.outputs?.[0];
        if (!output) return;
        output.type = type === "JSON" ? "STRING" : type;
        output.name = field(node, "widget_name")?.value || "value";
        controls?.show(type);
        node.setDirtyCanvas?.(true, true);
    }
    for (const name of ["widget_name", "data_type"]) {
        const widget = field(node, name);
        const callback = widget.callback;
        widget.callback = function(...args) {
            const result = callback?.apply(this, args);
            update();
            return result;
        };
    }
    if (addControls) controls = addControls(update);
    const configured = node.onConfigure;
    node.onConfigure = function(...args) {
        const result = configured?.apply(this, args);
        update();
        return result;
    };
    update();
}

// The reader's name, type and rules in one row, in place of its three widgets.
function readerControls(node, update, enableDragging) {
    loadUIStyles();
    for (const name of ["widget_name", "data_type", "rules"]) {
        const widget = field(node, name);
        if (widget) hideEditorValue(widget);
    }
    const change = (name, value) => {
        node.graph?.beforeChange?.();
        const widget = field(node, name);
        widget.value = value;
        widget.callback?.(value);
        node.graph?.afterChange?.();
    };
    const name = input("input", "Widget name", {type:"text", placeholder:"widget_name", oninput:() => change("widget_name", name.value)});
    const type = input("select", "Output type", {onchange:() => change("data_type", type.value)});
    setOptions(type, outputTypes.map(value => [value, value]));
    const rules = input("button", "Regex and replacement rules", {type:"button", title:"Regex matching rules and string replacements",
        onclick:() => openWidgetRules(node, update, enableDragging)});
    node.addDOMWidget("Widget", "custom", element("div", {className:"pe-thief-reader"}, name, type, rules), {
        serialize:false, getMinHeight:() => 28, getMaxHeight:() => 28,
    });
    node.setSize?.([Math.max(node.size[0], 280), node.computeSize()[1]]);
    return {show(chosen) {
        const {regex, replace} = widgetRules(node);
        name.value = field(node, "widget_name").value;
        name.placeholder = regex ? "^.*_name$" : "widget_name";
        type.value = chosen;
        // A dot marks active rules.
        rules.textContent = regex || replace.length ? "Rules •" : "Rules";
    }};
}
