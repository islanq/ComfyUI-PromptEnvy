// Compare two recorded runs side by side and record a preference. view is the shared object from history.js.
import { button, element } from "../shared/components.js";
import { gallery, promptPair } from "./history_card.js";
import { request } from "./history_store.js";

export function historyComparison(view) {
    const chosen = new Map();
    const panel = element("aside");

    // Add a run, replacing the oldest of two, or remove one that is already here.
    function toggle(entry) {
        if (chosen.has(entry.id)) chosen.delete(entry.id);
        else {
            if (chosen.size === 2) chosen.delete(chosen.keys().next().value);
            chosen.set(entry.id, entry);
        }
        const items = [...chosen.values()];
        panel.replaceChildren(...items.map((item, i) => element("div", {className:"pe-history-run"},
            element("b", {textContent:"AB"[i] + " · Seed " + item.seed}), gallery(view, item),
            ...promptPair(item), button("Remove from comparison", () => toggle(item), {icon:"x"}))));
        if (items.length === 2) panel.append(ballot(view, items));
        view.dialog.scrollTop = 0;
    }
    return {panel, toggle, drop:entry => { if (chosen.has(entry.id)) toggle(entry); }};
}

// Buttons that record which of two runs is better.
function ballot({api, learn}, [a, b]) {
    const bar = element("section", {className:"controls"});
    if (a.seed !== b.seed) {
        bar.textContent = "Different seeds. Choose matching seeds to record a preference.";
        return bar;
    }
    const choices = [button("Prefer A", () => vote(a.run)), button("Prefer B", () => vote(b.run)),
        button("Clear preference", () => vote(null))];
    const result = element("span", {role:"status"});
    bar.append(...choices, result);
    async function vote(winner) {
        choices.forEach(choice => { choice.disabled = true; });
        try {
            const {winner:chosen} = await request(api, "POST", {action:"preference", pair:[a.run,b.run], winner});
            if (winner !== undefined) learn();
            result.textContent = chosen ? "Preferred prompt · " + (chosen === a.run ? "A" : "B") : "No preference";
            for (const [i, item] of [a,b].entries()) {
                choices[i].ariaPressed = String(chosen === item.run);
                choices[i].disabled = chosen === item.run;
            }
            choices[2].disabled = !chosen;
        } catch {
            result.textContent = "Preference unavailable. Reopen history and try again.";
        }
    }
    vote();
    return bar;
}
