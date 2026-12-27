// Dragging, saved size and position, and adjustable columns for PromptEnvy windows.
import { app } from "../../scripts/app.js";
import { setIcon } from "./components.js";

export const sizeSetting = "PromptEnvy.Windows.RememberSize";
export const placementSetting = "PromptEnvy.Windows.RememberPlacement";

export function editorLayout(dialog, key = "PromptEnvy.editor.layout.v1", rememberPanels = true, {boxes = [], refit} = {}) {
    delete dialog.dataset.nudged;
    const panels = rememberPanels ? Array.from(dialog.querySelectorAll("details")) : [];
    const expand = dialog.querySelector("[data-action=expand]");
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
    const rememberSize = app.ui.settings.getSettingValue(sizeSetting) !== false;
    const rememberPlacement = app.ui.settings.getSettingValue(placementSetting) !== false;
    if (!rememberPlacement) delete prefs.inset;
    function save() {
        if ((!dialog.open && !dialog.matches(":popover-open")) || dialog.classList.contains("expanded")) return;
        // A window moved to fit a smaller browser goes back to where the user left it.
        const {inset, view} = "nudged" in dialog.dataset || dialog.style.inset === prefs.inset ? prefs :
            {inset:dialog.style.inset, view:[innerWidth, innerHeight]};
        prefs = {
            width: rememberSize ? dialog.style.width : undefined, height: rememberSize ? dialog.style.height : undefined,
            boxes: rememberSize ? boxes.map(box => box.style.height) : undefined,
            inset: rememberPlacement ? inset : undefined, view, open: panels.map(panel => panel.open),
        };
        try { localStorage.setItem(key, JSON.stringify(prefs)); } catch {}
    }
    if (rememberSize) for (const prop of ["width", "height"]) {
        if (/^[\d.]+px$/.test(prefs[prop])) dialog.style[prop] = prefs[prop];
    }
    if (rememberSize) boxes.forEach((box, i) => { box.style.height = prefs.boxes?.[i] ?? ""; });
    if (prefs.inset) {
        dialog.style.setProperty("margin", "0", "important");
        dialog.style.setProperty("inset", prefs.inset, "important");
    }
    if (!prefs.view || prefs.view[0] > innerWidth || prefs.view[1] > innerHeight) refit?.();
    panels.forEach((panel, i) => {
        panel.open = prefs.open?.[i] ?? !dialog.classList.contains("pe-catalog");
        panel.ontoggle = save;
    });
    if (expand) expand.onclick = () => {
        const expanded = dialog.classList.toggle("expanded");
        setIcon(expand, expanded ? "corners-in" : "corners-out", expanded ? "Exit focus" : "Focus");
        if (expanded) {
            dialog.style.removeProperty("margin");
            dialog.style.removeProperty("inset");
        } else if (prefs.inset) {
            dialog.style.setProperty("margin", "0", "important");
            dialog.style.setProperty("inset", prefs.inset, "important");
        }
        window.dispatchEvent(new Event("resize"));
    };
    const observer = new MutationObserver(save);
    for (const target of [dialog, ...boxes]) observer.observe(target, {attributes: true, attributeFilter: ["style"]});
    if (dialog.popover) return () => {
        save();
        observer.disconnect();
    };
    dialog.addEventListener("close", () => observer.disconnect(), {once: true});
}

export function splitColumns(dialog, library) {
    const key = library ? "PromptEnvy.library.split" : "PromptEnvy.editor.split";
    const rows = dialog.querySelectorAll(library ? "main" : "section");
    let ratio = 50;
    try { ratio = Number(localStorage.getItem(key)) || 50; } catch {}
    function set(value) {
        ratio = Math.round(Math.max(25, Math.min(75, value)));
        dialog.style.setProperty("--pe-left", "clamp(220px, calc(" + ratio + "% - 8px), 100% - 236px)");
        for (const grip of dialog.querySelectorAll(".pe-grip")) grip.setAttribute("aria-valuenow", ratio);
    }
    function save() {
        try { localStorage.setItem(key, ratio); } catch {}
    }
    function splitRow(row) {
        row.classList.add("pe-split");
        const grip = document.createElement("div");
        grip.className = "pe-grip";
        grip.tabIndex = 0;
        grip.title = "Drag to resize · Double-click to reset";
        grip.setAttribute("role", "separator");
        grip.setAttribute("aria-label", library ? "Snippet columns" : "Template and preview");
        grip.setAttribute("aria-orientation", "vertical");
        grip.setAttribute("aria-valuemin", "25");
        grip.setAttribute("aria-valuemax", "75");
        row.firstElementChild.after(grip);
        grip.setAttribute("aria-valuenow", ratio);
        grip.onpointerdown = event => {
            if (!event.isPrimary || event.button !== 0) return;
            grip.setPointerCapture(event.pointerId);
            event.stopPropagation();
        };
        grip.onpointermove = event => {
            if (!grip.hasPointerCapture(event.pointerId)) return;
            const box = row.getBoundingClientRect();
            set(100 * (event.clientX - box.left) / box.width);
        };
        grip.onlostpointercapture = save;
        grip.ondblclick = () => { set(50); save(); };
        grip.onkeydown = event => {
            if (!["ArrowLeft", "ArrowRight", "Home"].includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            set(event.key === "Home" ? 50 : ratio + (event.key === "ArrowLeft" ? -2 : 2));
            save();
        };
    }
    rows.forEach(splitRow);
    set(ratio);
    return splitRow;
}

export function enableDragging(dialog) {
    if (!dialog.matches(".pe-editor,.pe-catalog,.pe-history,.pe-library")) {
        editorLayout(dialog, dialog.dataset.layout ?? "PromptEnvy." + [...dialog.classList].join(".") + ".layout.v1", false);
    }
    if (dialog.classList.contains("pe-catalog")) editorLayout(dialog, "PromptEnvy.catalog.layout.v1");
    if (dialog.classList.contains("pe-history")) {
        const name = dialog.classList.contains("pe-cache-dashboard") ? "cacheDashboard" :
            dialog.classList.contains("pe-dashboard") ? "dashboard" : "history";
        editorLayout(dialog, "PromptEnvy." + name + ".layout.v1");
    }
    if (dialog.classList.contains("pe-library")) {
        editorLayout(dialog, dialog.classList.contains("pe-pairs") ? "PromptEnvy.pairs.layout.v1" : "PromptEnvy.library.layout.v1");
        splitColumns(dialog, true);
    }
    const header = dialog.querySelector("header");
    header.title = "Drag to move · Double-click to center";
    let drag = null;

    function place(x, y) {
        const { width, height } = dialog.getBoundingClientRect();
        const left = Math.max(0, Math.min(x, window.innerWidth - width));
        const top = Math.max(0, Math.min(y, window.innerHeight - height));
        dialog.style.setProperty("margin", "0", "important");
        dialog.style.setProperty("inset", top + "px auto auto " + left + "px", "important");
    }

    header.onpointerdown = event => {
        if (dialog.classList.contains("expanded") || !event.isPrimary || event.button !== 0 || event.target.closest("button")) return;
        const box = dialog.getBoundingClientRect();
        drag = { id: event.pointerId, x: event.clientX - box.left, y: event.clientY - box.top };
        header.setPointerCapture(event.pointerId);
    };
    header.onpointermove = event => {
        if (drag?.id !== event.pointerId) return;
        delete dialog.dataset.nudged;
        place(event.clientX - drag.x, event.clientY - drag.y);
    };
    header.onlostpointercapture = () => { drag = null; };
    header.ondblclick = event => {
        if (event.target.closest("button")) return;
        delete dialog.dataset.nudged;
        dialog.style.removeProperty("margin");
        dialog.style.removeProperty("inset");
    };

    function constrain() {
        if (!dialog.style.margin) return;
        const box = dialog.getBoundingClientRect();
        if (box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight) return;
        dialog.dataset.nudged = "";
        place(box.left, box.top);
    }
    const observer = new ResizeObserver(constrain);
    observer.observe(dialog);
    window.addEventListener("resize", constrain);
    dialog.addEventListener("close", () => {
        observer.disconnect();
        window.removeEventListener("resize", constrain);
    }, { once: true });
}
