// The model list with its search, family tabs, filters and sorting. picker is the shared object from model_picker.js.
import { button, element, field, iconSelect, setOptions } from "../shared/components.js";
import { abilitiesOf, badges, size, speedText } from "./model_badges.js";
import { pathMode } from "./model_paths.js";
import { abilityFilters, compareFamilies, familyOf, modelOrders, passesFilters, shortName, speedOf, typeFilters, unusable } from "./model_store.js";
import { readRewrite, saveRewrite } from "./rewrite_store.js";

const all = "All";

export function modelList(picker) {
    const sort = field("select", "Sort models", {onchange:() => { saveRewrite("modelSort", sort.value); picker.render(); }});
    setOptions(sort, [["Name", "name"], ["Fastest here", "speed"], ["Smallest", "size"]]);
    sort.value = readRewrite("modelSort") ?? "name";
    const search = field("input", "Search models", {type:"search", placeholder:"Search all families", oninput:() => picker.render()});
    search.addEventListener("keydown", event => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        if (search.value.trim()) view.querySelector("button")?.click();
    });
    const families = element("div", {className:"pe-model-families", role:"group", ariaLabel:"Model family"});
    const filters = element("div", {className:"pe-model-filters", role:"group", ariaLabel:"Filter models"});
    const view = element("div", {className:"pe-model-list", role:"group", ariaLabel:"Models"});
    const checked = new Set();
    // picked is true once a family is chosen here, instead of following the chosen model.
    let family, picked = false;
    const buttonFor = id => [...view.querySelectorAll("button")].find(item => item.dataset.model === id);

    function drawFilters() {
        const available = group => group.filter(([label, , has]) => checked.has(label) || picker.rows.some(has));
        const box = ([label, title]) => {
            const input = element("input", {type:"checkbox", checked:checked.has(label), onchange:() => {
                if (input.checked) checked.add(label); else checked.delete(label);
                picker.render();
                [...filters.querySelectorAll("input")].find(other => other.ariaLabel === label)?.focus();
            }, ariaLabel:label});
            return element("label", {title}, input, label);
        };
        const groups = [available(abilityFilters), available(typeFilters)].filter(group => group.length);
        filters.hidden = !groups.length;
        filters.replaceChildren(...groups.map(group => element("span", {}, ...group.map(box))));
    }

    // One tab per family. Searching looks in all of them, so no tab is pressed then.
    function drawFamilies(names, countOf, searching) {
        families.replaceChildren(...[all, ...names].map(name => {
            const tab = button(name + " " + countOf(name), () => {
                family = name;
                picked = true;
                search.value = "";
                picker.render();
                families.querySelector("[aria-pressed=true]").focus();
            });
            tab.setAttribute("aria-pressed", String(!searching && name === family));
            return tab;
        }));
    }

    function rowButton(row, current) {
        const speed = speedOf(row);
        const kind = row.provider === "comfy" ? "ComfyUI" : row.provider !== "native" ? "" : row.backend === "transformers" ? "Folder · CPU only" : "GGUF";
        const facts = [kind, row.parameters, size(row.bytes)].filter(Boolean).join(" · ");
        const item = button("", () => picker.choose(row), {className:"pe-model-row", title:pathMode() === "On Hover" ? row.path ?? "" : ""});
        item.append(element("strong", {textContent:shortName(row.name)}),
            element("span", {textContent:speedText(speed), title:speed ? "Average here · " + speed.kind + " · " + speed.device : ""}),
            element("span", {className:"pe-model-foot"}, element("small", {textContent:facts}), badges(row, picker.defaultFor(row))));
        item.dataset.model = row.id;
        item.setAttribute("aria-pressed", String(row === current));
        return item;
    }

    // Sections are [title, rows]. Speed and size rank every family together.
    function drawRows(sections, current) {
        view.replaceChildren(...sections.flatMap(([name, found]) => {
            const title = sections.length > 1 && found.length ? [element("strong", {className:"pe-model-family", textContent:name})] : [];
            return [...title, ...found.toSorted(modelOrders[sort.value]).map(row => rowButton(row, current))];
        }));
        if (!view.children.length) view.append(element("p", {textContent:picker.rows.length ? "No models match." : picker.loading ? "Looking for models…" : "No models found."}));
    }

    // Draw everything again. Returns the models that match and can write text.
    function draw(current) {
        const focused = document.activeElement?.dataset?.model;
        const pool = picker.rows.filter(row => passesFilters(row, checked));
        const groups = Map.groupBy(pool, familyOf);
        const names = [...groups.keys()].sort(compareFamilies);
        if (family !== all && !groups.has(family)) family = current && groups.has(familyOf(current)) ? familyOf(current) : all;
        const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        drawFilters();
        drawFamilies(names, name => name === all ? pool.filter(row => row.writes !== false).length : groups.get(name).length, terms.length > 0);

        const shown = terms.length ? names : family === all ? names.filter(name => name !== unusable) : [family];
        const sections = shown.map(name => [name, (groups.get(name) ?? []).filter(row => matches(row, terms))]);
        drawRows(sort.value === "name" ? sections : [["", sections.flatMap(([, found]) => found)]], current);
        if (focused) buttonFor(focused)?.focus();
        return sections.filter(([name]) => name !== unusable).flatMap(([, found]) => found);
    }
    // Show every family again, starting from the chosen model's.
    function reset() {
        family = undefined;
        picked = false;
        search.value = "";
    }
    // The charts compare every model unless a family was chosen.
    function widen() {
        if (!picked) family = all;
    }
    // What hides some of the models, to name on the charts' Filter button.
    const narrowed = () => [...(family === all || search.value.trim() ? [] : [family]), ...checked];
    return {buttonFor, draw, families, filters, narrowed, reset, widen, search, sorting:iconSelect("sort-descending", sort), view};
}

function matches(row, terms) {
    const text = [row.name, row.path, row.family, ...(row.strengths ?? []), ...abilitiesOf(row).map(([, label]) => label), row.mtp ? "MTP" : ""].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
}
