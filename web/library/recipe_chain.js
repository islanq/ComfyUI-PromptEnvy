import { element, field, iconButton, iconSelect } from "../shared/components.js";
import { decodeRecipe, flattenRecipe, readRecipes, recipeLabel } from "./recipe_store.js";

export function recipeSelectors(dialog, source, assignments, changed) {
    const basic = [{type:"dedupe"}];
    const plan = source.recipe ? decodeRecipe(source.recipe) : {
        positive: source.cleanup ? basic : [], negative: source.cleanup ? basic : [],
    };
    const enabled = dialog.querySelector('[data-action="cleanup"]');
    function syncCleanup() {
        enabled.parentElement.hidden = !(plan.positive.length || plan.negative.length);
        enabled.checked = source.cleanup;
    }
    enabled.onchange = () => {
        source.recipe = JSON.stringify(plan);
        source.cleanup = enabled.checked;
        changed(null);
    };
    syncCleanup();
    const controls = [];
    const flatten = chain => chain.flatMap(item => item.paused ? [] : item.steps);
    for (const [index, side] of ["positive","negative"].entries()) {
        const header = dialog.querySelectorAll("summary")[index];
        const select = field("select", side + " cleanup", {
            className:"pe-plan", title:"Add cleanup steps, recipes or bundles to this prompt in execution order.",
            onclick:event => event.stopPropagation(),
        });
        const strip = field("span", side + " chain order", {className:"pe-chain", onclick:event => event.stopPropagation()});
        header.append(iconSelect("broom", select), strip);
        let chain, dragging;
        const choices = new Map();

        function commit(next) {
            if (select.disabled) return;
            const steps = flatten(next);
            const raw = JSON.stringify({...plan, [side]:steps});
            const allSteps = next.flatMap(item => item.steps);
            if (allSteps.length > 24 || raw.length > 65536) {
                dialog.querySelector('.pe-editor-status [role="status"]').textContent =
                    "Chain unchanged. Use up to 24 steps per prompt (including paused items) and 64 KiB total.";
                return;
            }
            chain = next;
            plan[side] = steps;
            const hasSteps = !!(plan.positive.length || plan.negative.length);
            source.cleanup = hasSteps && (enabled.parentElement.hidden || enabled.checked);
            source.recipe = hasSteps ? raw : "";
            syncCleanup();
            render();
            changed(side);
        }

        function move(from, to) {
            if (!Number.isInteger(from) || from === to || to < 0 || to >= chain.length) return;
            const next = chain.slice();
            next.splice(to, 0, next.splice(from, 1)[0]);
            commit(next);
        }

        function render() {
            assignments[side] = chain;
            strip.replaceChildren();
            chain.forEach((entry, i) => {
                const chip = element("span", {
                    className:"pe-chip" + (entry.paused ? " pe-paused" : ""), draggable:true,
                    title:entry.title + " · " + entry.steps.length + " steps",
                }, element("span", {textContent:(i + 1) + " · " + entry.title}));
                function action(icon, title, handler) {
                    chip.append(iconButton(icon, title + " " + entry.title, event => { event.preventDefault(); handler(); }));
                }
                action(entry.paused ? "play" : "pause", entry.paused ? "Resume" : "Pause", () =>
                    commit(chain.map((item, n) => n === i ? {...item, paused:!item.paused} : item)));
                if (i) action("arrow-left", "Move earlier", () => move(i, i - 1));
                if (i + 1 < chain.length) action("arrow-right", "Move later", () => move(i, i + 1));
                action("x", "Remove", () => commit(chain.filter((_, n) => n !== i)));
                chip.ondragstart = event => { dragging = i; event.dataTransfer.setData("text/plain", entry.title); };
                chip.ondragend = () => { dragging = undefined; };
                chip.ondragover = event => event.preventDefault();
                chip.ondrop = event => {
                    event.preventDefault();
                    move(dragging, i);
                    dragging = undefined;
                };
                strip.append(chip);
            });
        }

        function updateChoices(catalog, rename) {
            choices.clear();
            select.replaceChildren(new Option("Add cleanup", ""));
            select.add(new Option("Clear chain", "off"));
            function option(title, id, steps) {
                if (!steps.length) return;
                choices.set(id, {title, steps});
                select.add(new Option(title, id));
            }
            option("Basic cleanup", "basic", basic);
            for (const [name, raw] of catalog) {
                const entry = JSON.parse(raw);
                option(recipeLabel(name, entry), "saved:" + name, flattenRecipe(entry));
            }
            if (!chain) {
                const previous = assignments[side];
                const same = steps => JSON.stringify(steps) === JSON.stringify(plan[side]);
                if (Array.isArray(previous) && previous.every(p => p && Array.isArray(p.steps)) && same(flatten(previous))) {
                    chain = previous.slice();
                } else {
                    const match = [choices.get(previous), ...choices.values()].find(item => item && same(item.steps));
                    chain = plan[side].length ? [match || {title:"Workflow steps", steps:plan[side]}] : [];
                }
            }
            if (rename) chain = chain.map(item => item.title === rename.from ? {...item, title:rename.to} : item);
            render();
        }
        select.onchange = () => {
            const id = select.value;
            select.value = "";
            if (id === "off") commit([]);
            else if (choices.has(id)) commit([...chain, choices.get(id)]);
        };
        controls.push(updateChoices);
    }
    function refresh(event) {
        let catalog = new Map();
        try { catalog = readRecipes(); } catch { /* Keep embedded steps available. */ }
        for (const update of controls) update(catalog, event?.detail);
    }
    refresh();
    document.addEventListener("promptenvy-recipes", refresh);
    dialog.addEventListener("close", () => document.removeEventListener("promptenvy-recipes", refresh), {once:true});
}
