// Seed controls inside PromptEnvy windows.
import { act, choose, linkedSlot, onSeedEdited, seedActions, seedSource, seedWidget, setSeed, sourceLabel, sources } from "./seeds.js";

const editorSeeds = new WeakMap();
onSeedEdited(source => {
    for (const area of document.querySelectorAll("[data-seed-editor]")) editorSeeds.get(area)?.(source);
});

export function seedEditor(node, container, changed) {
    const area = document.createElement("div");
    area.dataset.seedEditor = "";
    editorSeeds.set(area, updated => {
        if (seedSource(node) !== updated) return;
        const input = area.querySelector("input");
        if (input) input.value = seedWidget(updated, "seed").value;
        changed();
    });
    area.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;align-items:center";
    container.append(area);
    function draw() {
        area.replaceChildren();
        const source = seedSource(node);
        if (linkedSlot(node) < 0 && sources(node).length) {
            const select = document.createElement("select");
            select.setAttribute("aria-label", "Seed source");
            for (const label of ["Local", ...sources(node).map(sourceLabel)]) select.add(new Option(label, label));
            select.value = source ? sourceLabel(source) : "Local";
            select.onchange = () => { choose(node, select.value); draw(); changed(); };
            area.append(select);
        }
        area.style.display = source || area.childElementCount ? "flex" : "none";
        if (!source) return;
        const input = document.createElement("input");
        input.type = "number";
        input.min = "-1";
        input.max = String(Number.MAX_SAFE_INTEGER);
        input.style.width = "170px";
        input.setAttribute("aria-label", "Broadcast seed");
        input.value = seedWidget(source, "seed").value;
        input.onchange = () => {
            try { setSeed(source, input.valueAsNumber); }
            catch (e) { alert(e.message); draw(); }
        };
        area.append(input);
        seedActions.forEach((text, i) => {
            const button = document.createElement("button");
            button.textContent = text;
            button.onclick = () => {
                try { act(source, i); } catch (e) { alert(e.message); }
            };
            area.append(button);
        });
    }
    draw();
    return area;
}
