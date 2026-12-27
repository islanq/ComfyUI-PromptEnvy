import { button, element } from "./components.js";
import { critiquePrompts } from "./critique_rules.js";
import { createModal, loadUIStyles, openModal } from "./ui.js";

export function attachCritique(editor, templates, previews, current, drag) {
    const check = editor.querySelector('[data-action="critique"]');
    let timer;
    function scan() {
        const resolved = current();
        const fields = resolved ? previews : templates;
        const findings = critiquePrompts(fields.positive.value, fields.negative.value);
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
        status.textContent = source + (findings.length ? " · Select a phrase to review it. Intentional combinations are fine." :
            " · No matching issues found.");
        if (findings.length > 100) status.textContent += " Showing the first 100.";

        const panel = createModal("Prompt check", "pe-panel pe-panel-small pe-critique", "Close Prompt check");
        panel.dataset.layout = "PromptEnvy.pe-editor.pe-lists.pe-critique.layout.v1";
        panel.append(status, element("div", {className:"pe-panel-scroll"}, ...findings.slice(0,100).map(({title, hits}) =>
            element("div", {}, element("strong", {textContent:title}), element("br"), ...hits.map(phrase)))));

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
            });
        }
        openModal(panel, drag);
    };
    return schedule;
}
