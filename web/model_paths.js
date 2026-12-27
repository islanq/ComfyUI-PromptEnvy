export const modelPathSetting = "PromptEnvy.Display.ModelPaths";
export const modelPathModes = ["Always", "Never", "On Hover"];
let mode = "Always";

export function setModelPathMode(value) {
    mode = modelPathModes.includes(value) ? value : "Always";
}

export const pathMode = () => mode;

export function pathOption(label, id, path, fullLabel = path ? label + " · " + path : label) {
    const option = new Option(mode === "Always" ? fullLabel : label, id);
    if (path) {
        option.dataset.path = path;
        if (mode === "On Hover") option.title = path;
    }
    return option;
}

export function modelOption(entry, id) {
    if (!entry?.path) return new Option(entry?.label || id, id);
    return pathOption(entry.short_label, id, entry.path, entry.label);
}

export function updatePathTooltip(select) {
    select.title = mode === "On Hover" ? select.selectedOptions[0]?.dataset.path || "" : "";
}
