// The Variables panel in Resolve & Preview: shared values that prompts and clients reuse with {{Name}}.
import { setIcon } from "../shared/components.js";
import { copyDirectorRows } from "./director_store.js";

// changed is called after every edit. items is the live list, saved on the node by director.js.
export function variablesPanel(saved, changed) {
    const items = copyDirectorRows(saved);
    let currentValues = {};
    const panel = document.createElement("details");
    panel.className = "pe-variables";
    panel.innerHTML = `<summary title="Define shared values once and reuse them in prompts and clients with {{Name}}.">Variables</summary><div class="pe-vars"></div>
        <button type="button">+ Add variable</button> <small role="status"></small>`;
    const list = panel.querySelector(".pe-vars"), add = panel.querySelector("button");

    function draw() {
        list.replaceChildren(...items.map(variableRow));
        add.disabled = items.length >= 64;
    }
    function variableRow(item) {
        const line = document.createElement("div");
        line.innerHTML = `<input aria-label="Variable name" placeholder="Hair" maxlength="64">
                <input aria-label="Variable template" placeholder="{silver|black} or __lighting__">
                <span></span><button>Lock</button><button>Reroll</button><button type="button" class="pe-icon-button"></button>`;
        const [name, template] = line.querySelectorAll("input");
        const [lock, roll, remove] = line.querySelectorAll("button");
        setIcon(remove, "x", "Remove variable");
        name.value = item.name;
        template.value = item.template;
        name.oninput = () => { item.name = name.value.trim(); changed(); };
        template.oninput = () => { item.template = template.value; changed(); };
        // Lock keeps the value on show. It stays off until the preview has one.
        const locked = Object.hasOwn(item, "locked");
        lock.textContent = locked ? "Unlock" : "Lock";
        lock.disabled = !locked;
        template.disabled = roll.disabled = locked;
        lock.onclick = () => {
            if (locked) delete item.locked;
            else item.locked = currentValues[item.name];
            draw();
            changed();
        };
        roll.onclick = () => { item.roll = (item.roll || 0) + 1; changed(); };
        remove.onclick = () => { items.splice(items.indexOf(item), 1); draw(); changed(); };
        return line;
    }
    add.onclick = () => {
        items.push({name:"", template:""});
        draw();
        list.lastElementChild.querySelector("input").focus();
        changed();
    };
    draw();
    return {
        panel, items, notice:panel.querySelector("small"),
        showLoading() {
            for (const line of list.children) {
                line.querySelector("span").textContent = "…";
                const lock = line.querySelector("button");
                lock.disabled = lock.textContent === "Lock";
            }
        },
        showValues(values) {
            currentValues = values;
            items.forEach((item, i) => {
                const line = list.children[i];
                line.querySelector("span").textContent = currentValues[item.name];
                line.querySelector("button").disabled = false;
            });
        },
        restore(rows) {
            items.splice(0, items.length, ...copyDirectorRows(rows));
            draw();
            panel.open = true;
            changed();
        },
    };
}
