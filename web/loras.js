import { button, element, field as labeled } from "./components.js";
import { browseLoras } from "./lora_browser.js";
import { loraDetails } from "./lora_info.js";
import { freshLoraIndex, loraIndex, readLora, removeTag } from "./lora_store.js";

function sortTags(text, tags, pattern) {
    const name = tag => tag[2].split(/[\\/]/).pop();
    const sorted = tags.toSorted((a, b) => name(a).localeCompare(name(b), undefined,
        {numeric:true, sensitivity:"base"}) || a[2].localeCompare(b[2]));
    let i = 0;
    return text.replace(pattern, () => sorted[i++][0]);
}

export function loraControls(field, api, getContext = () => ({}), enableDragging = () => {}) {
    const panel = element("div", {className:"pe-lora-panel"});
    field.closest("label").append(panel);
    let collapsed = false;
    let listHeight;
    function draw() {
        const text = field.value;
        const pattern = /<lora(-off)?:([^:<>\r\n]+):([+-]?(?:\d+(?:\.\d*)?|\.\d+))(?::([+-]?(?:\d+(?:\.\d*)?|\.\d+)))?>/gi;
        const tags = [...text.matchAll(pattern)];
        const scroll = panel.querySelector(".pe-lora-items")?.scrollTop ?? 0;
        panel.replaceChildren();
        if (!tags.length) return;
        const bar = element("div", {className:"pe-lora-toolbar"});
        const list = element("div", {className:"pe-lora-items"});
        const handle = element("div", {className:"pe-lora-resize", tabIndex:0, role:"separator", ariaOrientation:"horizontal",
            ariaLabel:"Resize LoRA list", title:"Drag upward to enlarge the LoRA list"});
        // These buttons sit inside the template's label. Keep a click from focusing the template.
        const tool = (label, click, props = {}) => button(label, event => { event.preventDefault(); click(); }, {className:"pe-check", ...props});
        const toggle = tool("", () => { collapsed = !collapsed; updateVisibility(); }, {className:"pe-check pe-lora-collapse"});

        function updateVisibility() {
            panel.toggleAttribute("data-collapsed", collapsed);
            list.hidden = handle.hidden = collapsed;
            toggle.textContent = collapsed ? "Expand LoRAs" : "Collapse LoRAs";
            toggle.setAttribute("aria-expanded", String(!collapsed));
        }

        function resize(height, limit) {
            listHeight = Math.max(36, Math.min(limit, Math.round(height)));
            list.style.height = listHeight + "px";
        }

        const maxHeight = () => Math.max(36, Math.min(innerHeight * .5,
            list.offsetHeight + field.offsetHeight - 76));
        let drag;
        handle.onpointerdown = event => {
            if (event.button !== 0) return;
            event.preventDefault();
            drag = {id:event.pointerId, y:event.clientY, height:list.offsetHeight, limit:maxHeight()};
            handle.setPointerCapture(event.pointerId);
        };
        handle.onpointermove = event => {
            if (drag?.id === event.pointerId) resize(drag.height + drag.y - event.clientY, drag.limit);
        };
        handle.onlostpointercapture = () => { drag = undefined; };
        handle.onkeydown = event => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            event.stopPropagation();
            resize(list.offsetHeight + (event.key === "ArrowUp" ? 16 : -16), maxHeight());
        };
        if (listHeight != null) list.style.height = listHeight + "px";
        panel.append(handle, bar, list);
        updateVisibility();
        function commit(next) {
            if (field.disabled || field.value !== text) return;
            const cursor = field.selectionStart;
            const top = field.scrollTop;
            field.value = next;
            field.setSelectionRange(cursor, cursor);
            field.scrollTop = top;
            field.dispatchEvent(new Event("input", {bubbles:true}));
        }
        if (tags.length > 1) bar.append(tool("Sort LoRAs A–Z", () => commit(sortTags(text, tags, pattern)),
            {title:"Order by filename, keeping all other text in place"}));
        bar.append(tool("Strip paths", () => commit(text.replace(pattern, (raw, off, path, weight, clip) =>
            "<lora" + (off || "") + ":" + path.split(/[\\/]/).pop() + ":" + weight + (clip == null ? "" : ":" + clip) + ">")),
        {title:"Keep only the filename in each LoRA tag"}),
        tool("Save as stack", () => browseLoras(field, api, () => loraIndex(api), enableDragging, {saveStack:true})), toggle);
        for (const [i, tag] of tags.entries()) {
            const [, off, path, value, clip] = tag;
            const clipWeight = clip == null ? "" : ":" + clip;
            const row = element("div", {className:"pe-lora-row"});
            row.dataset.off = !!off;
            function edit(replacement, other) {
                commit(text.replace(pattern, (raw, disabled, name, weight, clip, offset) =>
                    offset === tag.index ? replacement : offset === other?.index ? tag[0] : raw));
            }
            function control(symbol, title, click, props = {}) {
                const name = title + " " + path;
                row.append(tool(symbol, click, {className:"", title:name, ariaLabel:name, ...props}));
            }
            control(path, off ? "Enable" : "Disable", () =>
                edit("<lora" + (off ? "" : "-off") + ":" + path + ":" + value + clipWeight + ">"), {ariaPressed:String(!off)});
            const update = weight => {
                if (!Number.isFinite(weight) || Math.abs(weight) >= 1e12) return draw();
                const rounded = Number(weight.toFixed(6));
                edit("<lora" + (off || "") + ":" + path + ":" + (Number.isInteger(rounded) ? rounded.toFixed(1) : rounded) + clipWeight + ">");
            };
            function insert(word, partner) {
                if (partner) {
                    const key = name => name.replaceAll("\\", "/").toLowerCase();
                    if (tags.some(t => key(t[2]) === key(partner))) return false;
                } else if (text.split(/[,\n]/).some(tag => tag.trim().toLowerCase() === word.toLowerCase())) return false;
                const end = tag.index + tag[0].length;
                commit(text.slice(0,end) + ", " + word + text.slice(end));
                return true;
            }
            control("ⓘ", "LoRA info", () => loraDetails(api, path, readLora(api, path), insert, update, getContext(),
                () => browseLoras(field, api, () => freshLoraIndex(api), enableDragging)));
            control("−", "Decrease", () => update(Number(value) - .1));
            const input = labeled("input", "Weight " + path, {type:"number", step:"0.1", value,
                onchange:() => update(input.valueAsNumber),
                onkeydown:event => {
                    event.stopPropagation();
                    if (event.key === "Enter") { event.preventDefault(); input.blur(); }
                }});
            row.append(input);
            control("+", "Increase", () => update(Number(value) + .1));
            control("↑", "Move up", () => edit(tags[i-1][0], tags[i-1]), {disabled:i === 0});
            control("↓", "Move down", () => edit(tags[i+1][0], tags[i+1]), {disabled:i === tags.length-1});
            control("×", "Remove", () => commit(removeTag(text, tag)));
            list.append(row);
            if (path === selectedPath && !off) {
                selectedPath = null;
                const hints = element("div", {className:"pe-lora-hints"});
                row.after(hints);
                readLora(api, path, {hints:true}).then(data => {
                    if (!hints.isConnected) return;
                    for (const word of [...new Set([...data.words, ...data.triggers])].slice(0, 5)) {
                        const chip = button("+ " + word, () => { if (!insert(word)) chip.disabled = true; },
                            {className:"pe-check", title:"Insert trigger for " + path});
                        hints.append(chip);
                    }
                }).catch(() => { /* The info button can retry and show the error. */ });
            }
        }
        list.scrollTop = scroll;
    }
    let selectedPath;
    field.addEventListener("pe-lora-insert", event => { selectedPath = event.detail; draw(); });
    field.addEventListener("input", draw);
    draw();
}
