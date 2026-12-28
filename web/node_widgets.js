// Small additions to ComfyUI's nodes and widgets that several PromptEnvy nodes share.

// Keep editor-only values in the API prompt and in the workflow widget slots.
export function hideEditorValue(field) {
    field.hidden = true;
    if (field.options) field.options.hidden = true;
    field.computeSize = () => [0, -4];
}

export function editorValue(node, name, serializeValue) {
    const field = node.addWidget("button", name, "", () => {}, {serialize:true, hidden:true});
    hideEditorValue(field);
    field.serializeValue = serializeValue;
    return {widget:field};
}

// Call refresh each time ComfyUI has finished running one of the node's methods.
export function refreshAfter(node, method, refresh) {
    const original = node[method];
    node[method] = function(...args) {
        const result = original?.apply(this, args);
        queueMicrotask(refresh);
        return result;
    };
}

// Add an entry to the node's right-click menu. makeItem runs each time the menu opens.
export function addMenuItem(node, makeItem) {
    const menu = node.getExtraMenuOptions;
    node.getExtraMenuOptions = function(canvas, options) {
        const result = menu?.call(this, canvas, options);
        options.push(makeItem());
        return result;
    };
}

// The text box of a widget. Newer ComfyUI versions wrap it in another element.
export function textBox(field) {
    const el = field?.inputEl ?? field?.element;
    return el instanceof HTMLTextAreaElement ? el : el?.querySelector?.("textarea");
}
