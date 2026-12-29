import { removeFaded } from "./fade.js";
import { slideSections } from "./slide.js";

// Each window's rules follow the shared ones, so they win.
const stylesheets = ["shared/ui.css", "community/community.css", "history/suggestions.css", "shared/panels.css", "library/recipes.css",
    "library/library.css", "images/images.css", "ai/local_ai.css", "ai/rewrite.css", "editor/editor.css"];

let themeReady, stylesReady, promptCount = 0;

function loadStyles(names) {
    return Promise.all(names.map(name => new Promise(resolve => {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = new URL("../" + name, import.meta.url).href;
        link.onload = link.onerror = resolve;
        document.head.append(link);
    })));
}

// The shared colors and fonts, and the node buttons. Lists and notices need them before any window opens.
export function loadTheme() {
    if (!themeReady) {
        const root = document.documentElement;
        root.classList.toggle("pe-assume-dark", getComputedStyle(root).colorScheme === "normal");
        themeReady = loadStyles(["shared/tokens.css", "nodes/node.css", "director/signals.css"]);
    }
    return themeReady;
}

export function loadUIStyles() {
    stylesReady ??= Promise.all([loadTheme(), loadStyles(stylesheets)]);
    return stylesReady;
}

export function createModal(title, className, closeLabel = "Close") {
    const dialog = document.createElement("dialog");
    dialog.className = "pe-modal " + className;
    dialog.setAttribute("aria-label", title);
    const header = document.createElement("header");
    header.className = "pe-modal-header";
    const heading = document.createElement("strong");
    heading.textContent = title;
    const close = document.createElement("button");
    styleClose(close, closeLabel);
    close.onclick = () => dialog.close();
    header.append(heading, close);
    dialog.append(header);
    slideSections(dialog);
    return dialog;
}

// Show a window that removes itself when closed.
export function openModal(dialog, enableDragging = () => {}, owner = document.body) {
    dialog.addEventListener("close", () => removeFaded(dialog), {once:true});
    owner.append(dialog);
    dialog.tabIndex = -1;
    dialog.showModal();
    // Start in the search or name box. Without one, focus the window so Enter doesn't press its close button.
    (dialog.querySelector("input:is([type=search], [type=text], :not([type])):enabled") ?? dialog).focus();
    enableDragging(dialog);
}

// Ask before the close button or Escape discards work. mayClose returns whether to go ahead.
export function confirmClose(dialog, mayClose) {
    dialog.querySelector(".pe-button-close").onclick = () => { if (mayClose()) dialog.close(); };
    dialog.oncancel = event => { if (!mayClose()) event.preventDefault(); };
}

// Keep a window at a fixed place. The shared stylesheet centers windows with !important, so these need it too.
export function pinWindow(panel, inset) {
    panel.style.setProperty("margin", "0", "important");
    panel.style.setProperty("inset", inset, "important");
}

export function insetAt(left, top) {
    return top + "px auto auto " + left + "px";
}

// Omit action to show an acknowledgement notice instead of a confirmation.
// wait keeps the action locked for that many seconds.
export async function showPrompt({title, message, event, action, danger = false, wait = 0}) {
    const anchor = event?.currentTarget;
    const bounds = anchor?.getBoundingClientRect?.();
    const point = event?.detail ? {x:event.clientX, y:event.clientY}
        : bounds ? {x:bounds.left, y:bounds.bottom} : null;
    await loadUIStyles();
    if (anchor && !anchor.isConnected) return false;

    const dialog = createModal(title, "pe-prompt-dialog");
    const description = document.createElement("p");
    description.id = "pe-prompt-" + ++promptCount;
    description.textContent = message;
    dialog.setAttribute("aria-describedby", description.id);
    const footer = document.createElement("footer");
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.textContent = action ? "Cancel" : "OK";
    dismiss.autofocus = true;
    dismiss.onclick = () => dialog.close();
    footer.append(dismiss);
    if (action) {
        const confirm = document.createElement("button");
        confirm.type = "button";
        confirm.textContent = action;
        confirm.className = danger ? "pe-button-danger" : "pe-button-primary";
        confirm.onclick = () => dialog.close("confirmed");
        if (wait) {
            const show = () => {
                confirm.disabled = wait > 0;
                confirm.textContent = action + (wait > 0 ? " (" + wait + ")" : "");
            };
            show();
            const timer = setInterval(() => {
                wait--;
                show();
                if (!wait) clearInterval(timer);
            }, 1000);
            dialog.addEventListener("close", () => clearInterval(timer), {once:true});
        }
        footer.append(confirm);
    }
    dialog.append(description, footer);
    // Escape closes only this question, not the window behind it.
    dialog.addEventListener("keydown", event => event.stopPropagation());
    // Keep the dialog inside its owning popover so showModal preserves it.
    const owner = anchor?.closest(":popover-open, dialog[open]") ?? document.body;
    owner.append(dialog);
    return new Promise(resolve => {
        dialog.addEventListener("close", () => {
            removeFaded(dialog);
            resolve(dialog.returnValue === "confirmed");
        }, {once:true});
        dialog.showModal();
        movableGrip(dialog, dialog.querySelector("header"));
        if (point) {
            const {width, height} = dialog.getBoundingClientRect();
            const left = Math.max(8, Math.min(point.x - 20, innerWidth - width - 8));
            const below = point.y + 8;
            const above = (bounds?.top ?? point.y) - height - 8;
            const top = below + height <= innerHeight - 8 ? below : above;
            // Without room beside the button, stay in the middle of the window.
            if (top >= 8) pinWindow(dialog, insetAt(left, top));
        }
    });
}

export function styleClose(close, closeLabel) {
    loadUIStyles();
    close.type = "button";
    close.classList.add("pe-button-close");
    close.setAttribute("aria-label", closeLabel);
    close.title = closeLabel;
    close.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
}

// Move a window by its grip. Returns a function that brings it back on screen.
export function movableGrip(panel, grip) {
    grip.title = "Drag to move · Double-click to center";
    function place(x, y) {
        const box = panel.getBoundingClientRect();
        // Even on a small display let the body move aside while keeping the grip reachable.
        const visible = Math.min(200, box.width, innerWidth);
        const left = Math.max(visible - box.width, Math.min(innerWidth - visible, x));
        const top = Math.max(0, Math.min(innerHeight - grip.offsetHeight - 40, y));
        panel.style.setProperty("position", "fixed", "important");
        pinWindow(panel, insetAt(left, top));
    }
    grip.onpointerdown = e => {
        if (e.button !== 0 || e.target.closest("button")) return;
        e.preventDefault();
        e.stopPropagation();
        const box = panel.getBoundingClientRect();
        const dx = e.clientX - box.left, dy = e.clientY - box.top;
        grip.setPointerCapture(e.pointerId);
        grip.onpointermove = move => {
            if (move.pointerId !== e.pointerId) return;
            move.stopPropagation();
            delete panel.dataset.nudged;
            place(move.clientX - dx, move.clientY - dy);
        };
        grip.onlostpointercapture = () => { grip.onpointermove = null; };
    };
    const constrain = () => {
        // Where it will rest, even while it is still rising into place.
        const {offsetLeft:left, offsetTop:top, offsetWidth:width, offsetHeight:height} = panel;
        if (left >= 0 && top >= 0 && left + width <= innerWidth && top + height <= innerHeight) return;
        panel.dataset.nudged = "";
        place(Math.max(0, Math.min(left, innerWidth - width)), Math.max(0, Math.min(top, innerHeight - height)));
    };
    grip.ondblclick = () => {
        delete panel.dataset.nudged;
        place((innerWidth-panel.offsetWidth)/2, (innerHeight-panel.offsetHeight)/2);
    };
    return constrain;
}
