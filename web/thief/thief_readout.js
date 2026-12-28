import { element } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { thiefReadout } from "./thief_store.js";
import { createModal, loadUIStyles, openModal } from "../shared/ui.js";

export async function openThiefReadout(node) {
    await loadUIStyles();
    const dialog = createModal("Envy Thief · Node data", "pe-thief-readout");
    const output = element("pre");
    output.textContent = thiefReadout(node) ?? "Connect a node output to the thief’s source input.";
    dialog.querySelector("header").prepend(icon("eye", "direct"));
    dialog.append(output);
    openModal(dialog);
}
