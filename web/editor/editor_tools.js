// The editor's tools: a few with their names and the rest under More, or all of them as icons you can rearrange.
import { button, menuButton, toolbar } from "../shared/components.js";

const iconsKey = "PromptEnvy.editor.toolIcons";
const orderKey = "PromptEnvy.editor.toolOrder";
const everyTool = ["library", "pairs", "lists", "import-image", "history", "memory", "stash", "pre-preview", "critique", "broadcast"];
const namedTools = ["library", "lists", "history", "critique"];
const setupTools = ["dictionary", "recipe", "transfer", "api-debug"];
const holdTime = 400;

function saved(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function save(key, value) {
    try {
        if (value) localStorage.setItem(key, JSON.stringify(value));
        else localStorage.removeItem(key);
    } catch {}
}

// Whether the user chose icons without names.
export const showsToolIcons = () => Boolean(saved(iconsKey));

export function editorTools(actions) {
    const bar = toolbar("Prompt tools", {"Tools":[], "Director":[], "Setup":[actions.more]});
    const [row, director] = bar.children;
    const showIcons = button("Show all tools as icons", () => choose(true),
        {icon:"squares-four", kind:"keep", title:"Put every tool in the row. Press and hold an icon to move it."});
    const showNames = button("Show tool names", () => choose(false), {icon:"text-aa", kind:"keep"});
    const reset = button("Reset icon order", () => { save(orderKey); arrange(); }, {icon:"arrow-counter-clockwise", kind:"refine"});
    const more = menuButton(actions.more);

    function choose(icons) {
        save(iconsKey, icons);
        arrange();
    }
    function arrange() {
        const icons = showsToolIcons(), order = saved(orderKey);
        const known = Array.isArray(order) ? order.filter(name => everyTool.includes(name)) : [];
        const shown = icons ? [...new Set([...known, ...everyTool])] : namedTools;
        const rest = everyTool.filter(name => !shown.includes(name) && name !== "broadcast");
        bar.toggleAttribute("data-icons-only", icons);
        row.replaceChildren(...shown.map(name => actions[name]));
        director.replaceChildren(...icons ? [] : [actions.broadcast]);
        reset.hidden = !known.length;
        more.replaceChildren(...[...rest, ...setupTools].map(name => actions[name]), ...icons ? [showNames, reset] : [showIcons]);
        [...more.children].forEach((item, i) => {
            item.tabIndex = 0;
            item.autofocus = !i;
        });
        [...bar.querySelectorAll("button")].forEach((item, i) => { item.tabIndex = i ? -1 : 0; });
    }
    rearrange(row, () => bar.hasAttribute("data-icons-only"), () => {
        save(orderKey, [...row.children].map(item => item.dataset.action));
        reset.hidden = false;
    });
    arrange();
    return {tools:bar, more};
}

// Press and hold a button to lift it, then drag it along the row. Shift with the left or right arrow does the same.
function rearrange(row, enabled, changed) {
    let timer, press, lifted, moved = false;

    // Move the others around the lifted button, because moving that one would end the drag.
    function place(item, target) {
        const all = [...row.children], at = all.indexOf(item), to = all.indexOf(target);
        const passed = to < at ? all.slice(to, at) : all.slice(at + 1, to + 1);
        const before = new Map(passed.map(other => [other, other.offsetLeft]));
        if (to < at) item.after(...passed);
        else item.before(...passed);
        moved = true;
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        for (const [other, left] of before) {
            other.animate([{translate:left - other.offsetLeft + "px"}, {translate:"0px"}], {duration:180, easing:"ease-out"});
        }
    }
    function lift() {
        lifted = press.item;
        lifted.setPointerCapture(press.id);
        lifted.dataset.lifted = "";
        moved = false;
    }
    function follow(x) {
        const start = lifted.offsetLeft;
        const line = [...row.children].filter(item => item.offsetTop === lifted.offsetTop);
        const pointer = x - row.getBoundingClientRect().left + row.offsetLeft;
        const at = line.indexOf(lifted), middle = item => item.offsetLeft + item.offsetWidth / 2;
        const target = line.find((item, i) => i < at && pointer < middle(item)) ?? line.findLast((item, i) => i > at && pointer > middle(item));
        if (target) place(lifted, target);
        press.x += lifted.offsetLeft - start;
        lifted.style.translate = x - press.x + "px";
    }
    function drop() {
        clearTimeout(timer);
        press = undefined;
        if (!lifted) return;
        const item = lifted;
        lifted = undefined;
        delete item.dataset.lifted;
        item.style.translate = "";
        if (moved) changed();
    }
    let held = false;
    row.addEventListener("pointerdown", event => {
        const item = event.target.closest("button");
        held = false;
        if (!item || !enabled() || !event.isPrimary || event.button !== 0) return;
        press = {item, id:event.pointerId, x:event.clientX};
        timer = setTimeout(() => {
            held = true;
            lift();
        }, holdTime);
    });
    row.addEventListener("pointermove", event => {
        if (lifted) follow(event.clientX);
        else if (press && Math.abs(event.clientX - press.x) > 8) drop();
    });
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) row.addEventListener(name, drop);
    row.addEventListener("pointerleave", () => { if (!lifted) drop(); });
    // Letting go of a lifted button doesn't open its tool.
    row.addEventListener("click", event => {
        if (!held) return;
        held = false;
        event.preventDefault();
        event.stopPropagation();
    }, true);
    row.addEventListener("contextmenu", event => { if (lifted) event.preventDefault(); });
    row.addEventListener("keydown", event => {
        const step = event.shiftKey && enabled() && {ArrowLeft:"previousElementSibling", ArrowRight:"nextElementSibling"}[event.key];
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        const item = event.target.closest("button"), target = item[step];
        if (!target) return;
        place(item, target);
        changed();
    });
}
