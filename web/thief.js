import {loadUIStyles} from "./ui.js";
import {openWidgetRules} from "./thief_rules.js";
import {field, thiefSnapshot, widgetRules} from "./thief_store.js";

function hide(widget) {
    widget.hidden = true;
    (widget.options ??= {}).hidden = true;
    widget.computeSize = () => [0, -4];
}

export function setupThiefReceiver(node, rootGraph = () => node.graph?.rootGraph ?? node.graph, enableDragging) {
    if (node.comfyClass === "EnvyThiefReadWidget") {
        const snapshot = field(node, "snapshot");
        if (snapshot) {
            hide(snapshot);
            snapshot.serializeValue = () => {
                const slot = node.inputs?.findIndex(input =>
                    input.name === "data" && input.link != null) ?? -1;
                const source = slot < 0 ? null : node.getInputNode?.(slot);
                return source?.comfyClass === "EnvyThief"
                    ? thiefSnapshot(node, rootGraph(), "data")
                    : "";
            };
        }
    }
    if (node.comfyClass === "EnvyThiefReceiver") {
        const snapshot = field(node, "snapshot");
        hide(snapshot);
        snapshot.serializeValue = () => thiefSnapshot(node, rootGraph());
        return;
    }
    if (!["EnvyThiefWidget", "EnvyThiefReadWidget"].includes(node.comfyClass)) return;
    let nameInput, typeInput, rulesButton;
    const update = () => {
        const type = field(node, "data_type")?.value;
        const output = node.outputs?.[0];
        if (!output) return;
        output.type = type === "JSON" ? "STRING" : type;
        output.name = field(node, "widget_name")?.value || "value";
        if (nameInput) nameInput.value = field(node, "widget_name").value;
        if (typeInput) typeInput.value = type;
        if (rulesButton) {
            const config = widgetRules(node);
            rulesButton.textContent = config.regex || config.replace.length ? "Rules •" : "Rules";
            nameInput.placeholder = config.regex ? "^.*_name$" : "widget_name";
        }
        node.setDirtyCanvas?.(true, true);
    };
    for (const name of ["widget_name", "data_type"]) {
        const widget = field(node, name);
        const callback = widget.callback;
        widget.callback = function(...args) {
            const result = callback?.apply(this, args);
            update();
            return result;
        };
    }
    if (node.comfyClass === "EnvyThiefReadWidget" && node.addDOMWidget) {
        loadUIStyles();
        for (const name of ["widget_name", "data_type", "rules"]) {
            const item = field(node, name);
            if (item) hide(item);
        }
        const row = document.createElement("div");
        row.className = "pe-thief-reader";
        nameInput = document.createElement("input");
        nameInput.type = "text";
        nameInput.placeholder = "widget_name";
        nameInput.setAttribute("aria-label", "Widget name");
        typeInput = document.createElement("select");
        typeInput.setAttribute("aria-label", "Output type");
        for (const value of ["INT", "FLOAT", "STRING", "BOOLEAN", "JSON"]) typeInput.add(new Option(value, value));
        const change = (name, value) => {
            node.graph?.beforeChange?.();
            const widget = field(node, name);
            widget.value = value;
            widget.callback?.(value);
            node.graph?.afterChange?.();
        };
        nameInput.oninput = () => change("widget_name", nameInput.value);
        typeInput.onchange = () => change("data_type", typeInput.value);
        rulesButton = document.createElement("button");
        rulesButton.type = "button";
        rulesButton.title = "Regex matching rules and string replacements";
        rulesButton.setAttribute("aria-label", "Regex and replacement rules");
        rulesButton.onclick = () => openWidgetRules(node, update, enableDragging);
        row.append(nameInput, typeInput, rulesButton);
        node.addDOMWidget("Widget", "custom", row, {
            serialize:false, getMinHeight:() => 28, getMaxHeight:() => 28,
        });
        node.setSize?.([Math.max(node.size[0], 280), node.computeSize()[1]]);
    }
    const configured = node.onConfigure;
    node.onConfigure = function(...args) {
        const result = configured?.apply(this, args);
        update();
        return result;
    };
    update();
}
