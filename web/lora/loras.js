import { button, element, field as labeled, iconButton, menuButton, setIcon } from "../shared/components.js";
import { browseLoras } from "./lora_browser.js";
import { loraCard } from "./lora_cache.js";
import { slidePanel } from "../shared/slide.js";
import { loraIndex, loraPicture, pathKey, removeTag } from "./lora_store.js";

const pattern = /<lora(-off)?:([^:<>\r\n]+):([+-]?(?:\d+(?:\.\d*)?|\.\d+))(?::([+-]?(?:\d+(?:\.\d*)?|\.\d+)))?>/gi;
const filename = path => pathKey(path).split("/").pop();

function writeTag([, off, path, weight, clip], changes = {}) {
    const next = {off:!!off, path, weight, ...changes};
    return "<lora" + (next.off ? "-off" : "") + ":" + next.path + ":" + next.weight + (clip == null ? "" : ":" + clip) + ">";
}

function sortTags(tags) {
    return tags.toSorted((a, b) => filename(a[2]).localeCompare(filename(b[2]), undefined,
        {numeric:true, sensitivity:"base"}) || a[2].localeCompare(b[2]));
}

// onNode makes it a bar that stays when there are no LoRAs and opens its list upward.
export function loraControls(field, api, getContext = () => ({}), enableDragging = () => {}, {onNode = false} = {}) {
    const panel = element("div", {className:"pe-lora-panel"});
    field.closest("label").append(panel);
    let collapsed = onNode, listHeight, note = "";
    let text, tags = [], drawn = "", rows = [];

    // The panel sits inside the template's label. Keep a click from focusing the template.
    panel.addEventListener("click", event => { if (event.target.tagName !== "INPUT") event.preventDefault(); });

    function commit(next) {
        if (field.disabled || field.value !== text) return;
        const cursor = field.selectionStart;
        const top = field.scrollTop;
        field.value = next;
        field.setSelectionRange(cursor, cursor);
        field.scrollTop = top;
        field.dispatchEvent(new Event("input", {bubbles:true}));
    }
    // Write one tag into each tag's place. The words around them stay where they are.
    function replaceTags(values) {
        let i = 0;
        commit(text.replace(pattern, () => values[i++]));
    }
    const edit = (i, changes) => replaceTags(tags.map((tag, n) => n === i ? writeTag(tag, changes) : tag[0]));
    function move(from, to) {
        const order = tags.map(tag => tag[0]);
        order.splice(to, 0, ...order.splice(from, 1));
        replaceTags(order);
    }
    function setWeight(i, weight) {
        if (!Number.isFinite(weight) || Math.abs(weight) >= 1e12) return draw(true);
        const rounded = Number(weight.toFixed(6));
        edit(i, {weight:Number.isInteger(rounded) ? rounded.toFixed(1) : rounded});
    }
    const hasWord = word => text.split(/[,\n]/).some(tag => tag.trim().toLowerCase() === word.toLowerCase());
    function insert(i, word) {
        const end = tags[i].index + tags[i][0].length;
        commit(text.slice(0, end) + ", " + word + text.slice(end));
    }
    async function stripPaths() {
        const before = text;
        const count = {};
        for (const {path} of await loraIndex(api)) {
            const name = filename(path).toLowerCase();
            count[name] = (count[name] ?? 0) + 1;
        }
        if (text !== before) return;
        const shared = tag => count[filename(tag[2]).toLowerCase()] > 1;
        const kept = tags.filter(tag => filename(tag[2]) !== tag[2] && shared(tag)).length;
        note = kept ? "Kept " + kept + (kept === 1 ? " folder" : " folders") + ". Another LoRA has the same filename." : "";
        drawn = "";
        replaceTags(tags.map(tag => shared(tag) ? tag[0] : writeTag(tag, {path:filename(tag[2])})));
    }

    function header(list, handle) {
        const active = tags.filter(tag => !tag[1]).length;
        const toggle = iconButton("caret-down", "", toggleList, {className:"pe-lora-toggle"});
        function show() {
            panel.toggleAttribute("data-collapsed", collapsed);
            // On a node the list slides, so the style hides it.
            list.hidden = collapsed && !onNode;
            handle.hidden = collapsed;
            setIcon(toggle, onNode ? "caret-up" : "caret-down", collapsed ? "Show the LoRA list" : "Hide the LoRA list");
            toggle.setAttribute("aria-expanded", String(!collapsed));
        }
        function toggleList() {
            collapsed = !collapsed;
            if (onNode) return show();
            const top = list.scrollTop;
            slidePanel(panel, () => {
                show();
                panel.closest("details")?.style.setProperty("--lora-height", panel.offsetHeight + "px");
            }, collapsed && (() => {
                list.hidden = handle.hidden = false;
                list.scrollTop = top;
            }));
        }
        const add = onNode ? [button("Add LoRA", () => browseLoras(field, api, () => loraIndex(api), enableDragging, {context:getContext()}),
            {icon:"stack-plus", kind:"direct", title:"Search your LoRAs and add them to this text"})] : [];
        if (!tags.length) return element("div", {className:"pe-lora-toolbar"}, element("b", {textContent:"LoRAs · none yet"}), element("small"), ...add);
        const strip = (label, props) => button(label, () => stripPaths().catch(error => { note = error.message; draw(true); }),
            {title:"Keep only the filename in each LoRA tag", ...props});
        const more = iconButton("dots-three", "More LoRA actions");
        const menu = menuButton(more,
            button("Sort LoRAs A–Z", () => replaceTags(sortTags(tags).map(tag => tag[0])),
                {title:"Order by filename, keeping all other text in place", disabled:tags.length < 2}),
            ...onNode ? [] : [strip("Strip paths")],
            button("Save as stack", () => browseLoras(field, api, () => loraIndex(api), enableDragging, {saveStack:true}),
                {title:"Save these LoRAs to use again"}));
        show();
        return element("div", {className:"pe-lora-toolbar"}, element("b", {textContent:"LoRAs · " + active + " of " + tags.length + " on"}),
            element("small", {role:"status", textContent:note, title:note}),
            ...onNode ? [strip("Strip", {disabled:!tags.some(tag => filename(tag[2]) !== tag[2]), ariaLabel:"Strip paths"})] : [], ...add, toggle, more, menu);
    }

    function resizer(list) {
        const handle = element("div", {className:"pe-lora-resize", tabIndex:0, role:"separator", ariaOrientation:"horizontal",
            ariaLabel:"Resize LoRA list", title:"Drag upward to enlarge the LoRA list"});
        function resize(height, limit) {
            listHeight = Math.max(36, Math.min(limit, Math.round(height)));
            list.style.height = listHeight + "px";
        }
        const maxHeight = () => Math.max(36, Math.min(innerHeight * .5, list.offsetHeight + field.offsetHeight - 76));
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
        return handle;
    }

    function grip(i, item, list) {
        const path = tags[i][2];
        const handle = iconButton("dots-six-vertical", "Move " + path, null, {className:"pe-lora-grip", title:"Drag to reorder, or press ↑ or ↓"});
        let target;
        function mark(next) {
            target = next;
            rows.forEach((row, n) => { row.item.dataset.drop = n !== target || n === i ? "" : n < i ? "before" : "after"; });
        }
        handle.onpointerdown = event => {
            if (event.button !== 0) return;
            handle.setPointerCapture(event.pointerId);
            item.dataset.moving = "";
            target = i;
        };
        handle.onpointermove = event => {
            if (target === undefined) return;
            const box = list.getBoundingClientRect();
            if (event.clientY < box.top + 12) list.scrollTop -= 8;
            if (event.clientY > box.bottom - 12) list.scrollTop += 8;
            const below = rows.findIndex(row => event.clientY < row.item.getBoundingClientRect().bottom);
            mark(below < 0 ? rows.length - 1 : below);
        };
        handle.onpointerup = () => {
            const to = target;
            target = undefined;
            if (to !== undefined && to !== i) move(i, to);
        };
        handle.onlostpointercapture = () => {
            mark(undefined);
            delete item.dataset.moving;
        };
        handle.onkeydown = event => {
            const to = i + ({ArrowUp:-1, ArrowDown:1}[event.key] ?? 0);
            if (to === i) return;
            event.preventDefault();
            event.stopPropagation();
            if (tags[to]) move(i, to);
        };
        return handle;
    }

    function weightControls(i) {
        const [, , path, value, clip] = tags[i];
        const current = Number(value);
        const input = labeled("input", "Weight " + path, {type:"number", step:"0.1", value,
            title:clip == null ? "Weight" : "Model weight. The CLIP weight stays at " + clip + ".",
            onchange:() => setWeight(i, input.valueAsNumber),
            onkeydown:event => {
                event.stopPropagation();
                if (event.key === "Enter") { event.preventDefault(); input.blur(); }
            }});
        const slider = labeled("input", "Weight slider " + path, {type:"range", min:Math.min(-1, current), max:Math.max(2, current), step:"0.05",
            title:"Drag to change the weight", oninput:() => { input.value = slider.value; }, onchange:() => setWeight(i, slider.valueAsNumber)});
        slider.value = value;
        return [slider, input];
    }

    function buildRow(i, list) {
        const [, off, path] = tags[i];
        const item = element("div", {className:"pe-lora-item"});
        const picture = element("span", {className:"pe-lora-picture", ariaHidden:"true"});
        const name = element("span", {className:"pe-lora-name", textContent:filename(path).replace(/\.(safetensors|pt|ckpt|bin)$/i, "")});
        const details = button("", () => browseLoras(field, api, () => loraIndex(api), enableDragging, {details:path, context:getContext()}),
        {className:"pe-lora-open", title:path + "\nOpen details", ariaLabel:"LoRA info " + path});
        details.append(picture, name);
        const chips = element("div", {className:"pe-lora-hints"});
        const row = element("div", {className:"pe-lora-row"}, grip(i, item, list), details,
            button("", () => edit(i, {off:!off}), {role:"switch", ariaChecked:String(!off), ariaLabel:"Use " + path,
                title:off ? "Off. Click to use this LoRA." : "On. Click to turn this LoRA off."}),
            ...weightControls(i),
            iconButton("x", "Remove " + path, () => commit(removeTag(text, tags[i])), {title:"Remove from the prompt"}));
        row.dataset.off = !!off;
        item.append(row, chips);
        let words = [];
        function showWords() {
            chips.replaceChildren(...words.filter(word => !hasWord(word)).slice(0, 5).map(word =>
                button("+ " + word, () => insert(i, word), {className:"pe-check", title:"Add this trigger word: " + word})));
        }
        loraCard(api, path).then(card => {
            if (!card || !item.isConnected) return;
            if (card.title) name.textContent = card.title;
            const src = loraPicture(api, card);
            if (src) picture.replaceChildren(element("img", {src, alt:"", onerror:event => event.target.remove()}));
            if (!off) words = [...new Set([...(card.words ?? []), ...(card.triggers ?? [])])];
            showWords();
        }).catch(() => { /* The details window can retry and show the error. */ });
        return {item, showWords};
    }

    function draw(force = false) {
        text = field.value;
        tags = [...text.matchAll(pattern)];
        const key = tags.map(tag => tag[0]).join("\n");
        if (!force && key === drawn) return rows.forEach(row => row.showWords());
        drawn = key;
        const scroll = panel.querySelector(".pe-lora-items")?.scrollTop ?? 0;
        const focused = panel.contains(document.activeElement) && document.activeElement.ariaLabel;
        panel.replaceChildren();
        rows = [];
        if (!tags.length && !onNode) return;
        const list = element("div", {className:"pe-lora-items"});
        const handle = resizer(list);
        const toolbar = header(list, handle);
        panel.append(...tags.length ? [handle, toolbar, onNode ? element("div", {className:"pe-lora-fold"}, element("div", {}, list)) : list] : [toolbar]);
        note = "";
        rows = tags.map((tag, i) => buildRow(i, list));
        list.append(...rows.map(row => row.item));
        list.scrollTop = scroll;
        if (focused) [...panel.querySelectorAll("button,input")].find(control => control.ariaLabel === focused)?.focus({preventScroll:true});
    }
    field.addEventListener("input", () => draw());
    draw(true);
}
