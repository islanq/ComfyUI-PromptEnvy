// Seed controls inside PromptEnvy windows.
import { button, field, iconSelect, setOptions } from "../shared/components.js";
import { act, choose, linkedSlot, onSeedEdited, seedSource, seedWidget, setSeed, sourceLabel, sources } from "../nodes/seeds.js";

// The seedActions, in the same order.
const actions = [["Randomize each time", "dice-three", "write"], ["New fixed random seed", "push-pin", "refine"], ["Use last seed", "clock-counter-clockwise", "keep"]];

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
    area.className = "pe-panel-row pe-seed-bar";
    container.append(area);
    function draw() {
        area.replaceChildren();
        const source = seedSource(node);
        if (linkedSlot(node) < 0 && sources(node).length) {
            const select = field("select", "Seed source");
            setOptions(select, ["Local", ...sources(node).map(sourceLabel)].map(label => [label, label]));
            select.value = source ? sourceLabel(source) : "Local";
            select.onchange = () => { choose(node, select.value); draw(); changed(); };
            area.append(iconSelect("broadcast", select));
        }
        area.hidden = !source && !area.childElementCount;
        if (!source) return;
        const input = field("input", "Broadcast seed", {type:"number", min:"-1", max:String(Number.MAX_SAFE_INTEGER),
            value:seedWidget(source, "seed").value});
        input.onchange = () => {
            try { setSeed(source, input.valueAsNumber); }
            catch (e) { alert(e.message); draw(); }
        };
        area.append(input, ...actions.map(([label, name, kind], i) => button(label, () => {
            try { act(source, i); } catch (e) { alert(e.message); }
        }, {icon:name, kind})));
    }
    draw();
    return area;
}
