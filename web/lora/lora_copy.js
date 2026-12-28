import { showPrompt } from "../shared/ui.js";

const decimal = new Intl.NumberFormat("en-US", {useGrouping:false, maximumSignificantDigits:17});

function strength(value) {
    const text = decimal.format(value);
    return text.includes(".") ? text : text + ".0";
}

function tag(name, model, clip, disabled) {
    if (typeof name !== "string" || !name.trim() || /^none$/i.test(name.trim()) ||
        /[:<>{}|\r\n]/.test(name) || !Number.isFinite(model) || !Number.isFinite(clip)) return [];
    const weights = strength(model) + (model === clip ? "" : ":" + strength(clip));
    return ["<lora" + (disabled ? "-off" : "") + ":" + name + ":" + weights + ">"];
}

function nodeTags(node) {
    const widgets = node.widgets ?? [];
    const disabled = node.mode === 2 || node.mode === 4;
    if ((node.comfyClass ?? node.type) === "Power Lora Loader (rgthree)") {
        const clipInput = node.inputs?.find(input => input.name === "clip");
        return widgets.flatMap(({name, value}) => {
            if (!/^lora_\d+$/.test(name) || typeof value?.on !== "boolean") return [];
            const {lora, strength: model, strengthTwo, on} = value;
            const clip = clipInput && clipInput.link == null ? 0 : strengthTwo ?? model;
            return tag(lora, model, clip, disabled || !on);
        });
    }
    const values = ["lora_name", "strength_model", "strength_clip"];
    if (node.inputs?.some(input => values.includes(input.name) && input.link != null)) return [];
    const [name, model, clip] = values.map(key => widgets.find(widget => widget.name === key)?.value);
    return tag(name, model, clip ?? 0, disabled);
}

function copyOnHttp(text) {
    const previous = document.activeElement;
    const field = document.createElement("textarea");
    field.value = text;
    field.readOnly = true;
    field.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    document.body.append(field);
    try {
        field.select();
        return document.execCommand("copy");
    } finally {
        field.remove();
        previous?.focus?.({preventScroll:true});
    }
}

export function loraCopyMenu(app, canvas, node) {
    const selected = Array.from(canvas?.selectedItems ?? Object.values(canvas?.selected_nodes ?? {}));
    const nodes = node && !selected.includes(node) ? [node] : selected;
    const tags = nodes.flatMap(nodeTags);
    if (!tags.length) return [];
    return [{
        content:"Copy LoRA tags",
        async callback() {
            const text = tags.join(", ");
            try {
                if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
                else if (!copyOnHttp(text)) throw Error("Clipboard unavailable");
            } catch {
                await showPrompt({title:"Select and copy LoRA tags", message:text});
                return;
            }
            app.extensionManager?.toast?.add({severity:"success", summary:"PromptEnvy",
                detail:"Copied " + tags.length + (tags.length === 1 ? " LoRA tag." : " LoRA tags."), life:3000});
        },
    }];
}
