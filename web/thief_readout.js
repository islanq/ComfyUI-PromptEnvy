import { createModal } from "./ui.js";

export function openThiefReadout(node) {
    const slot = node.inputs?.findIndex(input => input.name === "source") ?? -1;
    const source = slot >= 0 ? node.getInputNode(slot) : null;
    const link = source ? node.getInputLink?.(slot) ?? node.graph?.links?.[node.inputs[slot].link] : null;
    const dialog = createModal("Envy Thief · Node data", "pe-thief-readout");
    dialog.style.width = "min(640px,92vw)";
    const output = document.createElement("pre");
    output.style.cssText = "margin:0;max-height:65dvh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text";
    const privateName = /password|secret|api[_\s-]*key|authorization|access[_\s-]*token|credential/i;
    if (source) {
        const widgets = (source.widgets ?? []).filter(widget => widget.type !== "button").map(widget => ({
            name: widget.name,
            value: privateName.test(widget.name) ? "[hidden]" : widget.value,
        }));
        const snapshot = {
            thief: node.properties?.["Name or ID"] || String(node.id),
            source: {id:source.id, title:source.title, type:source.comfyClass ?? source.type},
            connectedOutput: link?.origin_slot ?? null,
            widgets,
            inputs: (source.inputs ?? []).map(({name, type, link}) => ({name, type, link})),
            outputs: (source.outputs ?? []).map(({name, type, links}) => ({name, type, links})),
        };
        const seen = new WeakSet();
        output.textContent = JSON.stringify(snapshot, (key, value) => {
            if (privateName.test(key)) return "[hidden]";
            if (typeof value === "bigint") return String(value);
            if (value && typeof value === "object") {
                if (seen.has(value)) return "[repeated reference]";
                seen.add(value);
            }
            return value;
        }, 2);
    } else {
        output.textContent = "Connect a node output to the thief’s source input.";
    }
    dialog.append(output);
    dialog.addEventListener("close", () => dialog.remove(), {once:true});
    document.body.append(dialog);
    dialog.showModal();
}
