import { button, element, emptyState, panelSection } from "../shared/components.js";
import { critiquePrompts } from "./critique_rules.js";
import { icon } from "../shared/icons.js";
import { createModal, loadUIStyles, openModal } from "../shared/ui.js";

// Any other finding shows a warning sign.
const findingIcons = {
    "Repeated tag":["copy", "keep"], "Repeated word":["copy", "keep"], "Repeated LoRA":["copy", "keep"],
    "Different weights":["scales", "refine"], "Different LoRA strengths":["scales", "refine"],
    "Opposing tags":["swap", "direct"], "Similar wording":["quotes", "keep"],
    "Both positive and negative":["warning-circle", "remove"],
};
const sideIcons = {positive:["plus-circle", "write"], negative:["minus-circle", "remove"]};

export function attachCritique(editor, templates, previews, current, drag) {
    const check = editor.querySelector('[data-action="critique"]');
    let timer;
    function scan() {
        const resolved = current();
        const fields = resolved ? previews : templates;
        const negative = fields.negative.closest("details")?.hidden ? "" : fields.negative.value;
        const findings = critiquePrompts(fields.positive.value, negative);
        check.querySelector(".pe-count").textContent = findings.length;
        check.ariaLabel = "Check prompts, " + findings.length + " found";
        check.title = resolved ? "Review editable previews" : "Review template text";
        return {fields, findings, resolved};
    }
    function schedule() {
        clearTimeout(timer);
        timer = setTimeout(scan, 180);
    }
    for (const field of [...Object.values(templates), ...Object.values(previews)]) {
        field.addEventListener("input", schedule);
    }
    editor.addEventListener("close", () => clearTimeout(timer), {once:true});
    check.onclick = async () => {
        await loadUIStyles();
        const {fields, findings, resolved} = scan();
        const status = element("p");
        const source = resolved ? "Editable previews" : "Templates · Unresolved expressions skipped";
        status.textContent = source + (findings.length ? " · Select a phrase to review it. Intentional combinations are fine." : "");
        if (findings.length > 100) status.textContent += " Showing the first 100.";

        const panel = createModal("Prompt check", "pe-panel pe-panel-small pe-critique", "Close Prompt check");
        panel.dataset.layout = "PromptEnvy.pe-editor.pe-lists.pe-critique.layout.v1";
        panel.querySelector("header").prepend(icon("list-checks", "write"));
        panel.append(status, element("div", {className:"pe-panel-scroll"}, ...findings.slice(0,100).map(({title, hits}) =>
            panelSection(title, ...findingIcons[title] ?? ["warning-circle", "refine"], element("div", {className:"pe-panel-row"}, ...hits.map(phrase))))));

        function phrase(hit) {
            return button(hit.side + " · " + (hit.raw.length > 80 ? hit.raw.slice(0,77) + "…" : hit.raw), () => {
                const target = fields[hit.side];
                if (current() !== resolved || target.disabled || target.value.slice(hit.start, hit.end) !== hit.raw) {
                    status.textContent = "Prompt changed. Close and check again.";
                    return;
                }
                panel.close();
                target.closest("details").open = true;
                target.focus();
                target.setSelectionRange(hit.start, hit.end);
            }, {icon:sideIcons[hit.side][0], kind:sideIcons[hit.side][1], content:true});
        }
        if (!findings.length) panel.lastChild.append(emptyState("check-circle", "write", "No issues found",
            "Checked for repeated, opposing and similar tags, different weights, and tags used in both prompts."));
        openModal(panel, drag);
    };
    return schedule;
}
