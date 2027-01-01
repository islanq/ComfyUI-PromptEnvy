// Reading and writing the prompt widgets on a node.
import { app } from "../../../scripts/app.js";
import { externalSeed } from "./seeds.js";

export const names = ["positive", "negative"];
export const widget = (node, name) => node.widgets.find(w => w.name === name);

export const negativeSetting = "PromptEnvy.Display.NegativePrompts";
export const negativeHidden = node => widget(node, "negative")?.hidden === true;

export function apply(node, values, original, transaction = true) {
    if (transaction) node.graph?.beforeChange?.();
    delete node.properties.promptEnvyApiSources;
    if (original) {
        node.properties.promptEnvyOriginal = original;
        if (values.locked) node.properties.promptEnvyLockedText = {
            positive:values.positive, negative:values.negative
        };
    } else {
        delete node.properties.promptEnvyOriginal;
        delete node.properties.promptEnvyLockedText;
    }
    for (const [name, value] of Object.entries(values)) {
        if (name === "recipe") {
            node.properties.promptEnvyRecipe = value;
            continue;
        }
        if (name === "seed" && externalSeed(node)) continue;
        const field = widget(node, name);
        field.value = value;
        field.callback?.(value, app.canvas, node);
    }
    if (transaction) node.graph?.afterChange?.();
    node.setDirtyCanvas(true, true);
}

export function previewTemplateSource(node, original = node.properties.promptEnvyOriginal) {
    const source = (widget(node, "locked").value && original) ? { ...original } : Object.fromEntries(
        [...names, "seed", "cleanup", "locked"].map(key => [key, widget(node, key)?.value])
    );
    // A direct edit made after Lock preview belongs in the next template draft.
    // Keep the original pair untouched for Restore templates.
    if (original && widget(node, "locked").value) {
        const baseline = node.properties.promptEnvyLockedText;
        for (const key of names) {
            const text = widget(node, key).value;
            if (baseline ? baseline[key] !== text : /<lora(?:-off)?:/i.test(text)) source[key] = text;
        }
    }
    source.recipe ??= node.properties.promptEnvyRecipe || "";
    return source;
}
