// The LoRA browser's cards and folder list.
import { button, element, iconButton, setLabel } from "../shared/components.js";
import { countFolders } from "./lora_catalog.js";
import { loraPicture, pathKey } from "./lora_store.js";

function thumbnail(api, item) {
    const frame = element("figure");
    setLabel(frame, "image", "No preview");
    if (item.preview || item.cover) frame.replaceChildren(element("img", {
        loading:"lazy", alt:item.title || item.path, onerror:() => { setLabel(frame, "image", "Preview unavailable"); },
        src:loraPicture(api, item),
    }));
    return frame;
}

// One LoRA. library holds the favorites, usage and selected path. update() shows their current state, given the paths in the prompt.
export function catalogCard({api, library, toggle, favorite, details}, item) {
    const label = item.label;
    const main = button("", () => toggle(item), {className:"pe-lora-card", ariaLabel:"Add " + item.path});
    const facts = element("small");
    main.append(thumbnail(api, item), element("b", {textContent:label}), facts, element("small", {className:"pe-lora-path", textContent:item.path}));
    const isFavorite = () => library.favorites.has(pathKey(item.path));
    const star = iconButton("star", "Favorite " + item.path, () => favorite(item.path, !isFavorite()), {className:"pe-card-icon pe-toggle"});
    const el = element("article", {}, main, star,
        iconButton("info", "Details for " + label, () => details(item), {className:"pe-card-icon", title:"Details", disabled:!item.loaded}));
    function update(present) {
        const uses = library.usage.uses[item.path], date = library.usage.modified[item.path];
        star.ariaPressed = String(isFavorite());
        star.title = isFavorite() ? "Remove favorite" : "Add favorite";
        main.ariaPressed = String(present.has(item.path));
        el.toggleAttribute("data-selected", item.path === library.selected);
        main.title = [item.path, item.words?.join(", "), date && "File date " + new Date(date).toLocaleDateString()].filter(Boolean).join("\n");
        facts.textContent = item.loaded ? [item.base || "Unknown family", item.author, uses && "used " + uses + "×"].filter(Boolean).join(" · ") :
            "Reading metadata…";
    }
    return {el, update};
}

// Top folders, plus the subfolders on the way to the chosen one.
export function folderList(changed) {
    const panel = element("nav", {className:"pe-lora-tree", ariaLabel:"LoRA folders"});
    let chosen = "", counts = new Map();
    const parent = path => path.replace(/[^/]+\/$/, "");

    function choice(path) {
        const el = button(path ? path.split("/").at(-2) : "All LoRAs", () => {
            chosen = path;
            draw();
            changed();
        }, {icon:!path ? "stack" : chosen.startsWith(path) ? "folder-open" : "folder", kind:path ? "refine" : "direct", content:true,
            ariaCurrent:String(path === chosen), title:path || "All LoRAs"});
        el.style.paddingInlineStart = 8 + 12 * Math.max(0, path.split("/").length - 2) + "px";
        el.append(element("small", {textContent:counts.get(path)}));
        return el;
    }
    function draw() {
        if (!counts.has(chosen)) chosen = "";
        const focused = panel.contains(document.activeElement);
        panel.replaceChildren(...[...counts.keys()].sort((a, b) => a.localeCompare(b, undefined, {numeric:true}))
            .filter(path => chosen.startsWith(parent(path))).map(choice));
        if (focused) panel.querySelector("[aria-current=true]").focus();
    }
    return {panel, chosen:() => chosen, show(items) {
        counts = countFolders(items);
        draw();
    }};
}
