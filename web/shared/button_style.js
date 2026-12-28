// Shows PromptEnvy buttons as icons, text or both, and sizes their icons. The stylesheets do the hiding and scaling.
export const buttonStyleSetting = "PromptEnvy.Display.ButtonStyle";
export const buttonStyles = ["Icons and text", "Icons only", "Text only"];

// Percent of the normal size.
export const iconSizes = ["75", "100", "125", "150", "175", "200"];
const iconSizeKey = "PromptEnvy.iconSize";

const root = document.documentElement;
let hovered, original, shown;

export function setButtonStyle(value) {
    root.dataset.peButtons = buttonStyles.includes(value) ? value : buttonStyles[0];
}

export function iconSize() {
    let saved;
    try { saved = localStorage.getItem(iconSizeKey); } catch {}
    return iconSizes.includes(saved) ? saved : "100";
}

// Resize the icons on buttons in every window, and remember it in this browser.
export function setIconSize(size) {
    root.style.setProperty("--pe-icon-scale", size / 100);
    try { localStorage.setItem(iconSizeKey, size); } catch {}
}

export const showsNodeIcons = () => root.dataset.peButtons !== "Text only";

// Put the hidden name in the tooltip while the pointer is on a button. Its own hint follows the name.
function nameOnHover({target}) {
    const control = target.closest?.("button");
    if (control === hovered) return;
    if (hovered && hovered.title === shown) hovered.title = original;
    hovered = undefined;
    const label = (root.dataset.peButtons === "Icons only" || control?.closest("[data-icons-only]")) && control?.querySelector(":scope > .pe-label");
    if (!label) return;
    hovered = control;
    original = control.title;
    const name = label.textContent;
    shown = control.title = original && original !== name ? name + " · " + original : name;
}

export function setupButtonStyle(value) {
    setButtonStyle(value);
    root.style.setProperty("--pe-icon-scale", iconSize() / 100);
    document.addEventListener("pointerover", nameOnHover, true);
}
