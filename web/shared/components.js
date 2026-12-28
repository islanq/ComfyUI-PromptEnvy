// Basic controls for PromptEnvy windows. Styles come from ui.css.
import { icon } from "./icons.js";

export function element(tag, props = {}, ...children) {
    const el = Object.assign(document.createElement(tag), props);
    el.append(...children);
    return el;
}

// Name an icon from icons.js to show it before the label. Kind sets its color.
// The button style setting can hide the label. Set content when the text is data, such as a folder or tag, to always show it.
export function button(label, onclick, {icon:name, kind, content = false, ...props} = {}) {
    const control = element("button", {type:"button", onclick, ...props});
    if (name && label && !content) setLabel(control, name, label, kind);
    else control.append(...name ? [icon(name, kind)] : [], label);
    return control;
}

// A button that shows only an icon. Its label is read by screen readers and shown on hover.
export function iconButton(name, label, onclick, {className = "", ...props} = {}) {
    return button("", onclick, {icon:name, title:label, ariaLabel:label, className:("pe-icon-button " + className).trim(), ...props});
}

// Change a button's icon and text.
export function setLabel(control, name, label, kind) {
    control.replaceChildren(icon(name, kind), element("span", {className:"pe-label", textContent:label}));
}

// Change what an icon button shows and does.
export function setIcon(control, name, label) {
    control.replaceChildren(icon(name));
    control.title = control.ariaLabel = label;
}

// Open a small menu of buttons under the button that owns it. Choosing one closes the menu first.
export function menuButton(control, ...items) {
    const menu = element("div", {className:"pe-menu", popover:"auto"}, ...items);
    if (items[0]) items[0].autofocus = true;
    menu.addEventListener("click", () => menu.hidePopover(), true);
    control.onclick = event => {
        event.preventDefault();
        menu.togglePopover();
        const box = control.getBoundingClientRect();
        menu.style.left = Math.max(4, Math.min(box.left, innerWidth - menu.offsetWidth - 4)) + "px";
        menu.style.top = Math.max(4, Math.min(box.bottom + 4, innerHeight - menu.offsetHeight - 4)) + "px";
    };
    // Pressing the button while the menu is open would otherwise close and reopen it.
    control.popoverTargetElement = menu;
    return menu;
}

// A dropdown with an icon before its text.
export function iconSelect(name, select) {
    return element("span", {className:"pe-select"}, icon(name), select, icon("caret-down"));
}

// A search box with a magnifying glass.
export function searchBox(input) {
    return element("span", {className:"pe-search"}, icon("magnifying-glass"), input);
}

// An icon button that is on or off, such as Favorite. Its icon fills in while it is on.
export function iconToggle(name, label, onchange, props = {}) {
    const control = iconButton(name, label, () => { setToggle(control, !isOn(control)); onchange(); },
        {ariaPressed:"false", ...props, className:("pe-toggle " + (props.className ?? "")).trim()});
    return control;
}

export const isOn = control => control.ariaPressed === "true";

export function setToggle(control, on) {
    control.ariaPressed = String(!!on);
}

// An input, select or textarea whose name is read by screen readers.
export function field(tag, label, props = {}) {
    return element(tag, {ariaLabel:label, ...props});
}

export function setOptions(select, options) {
    select.replaceChildren(...options.map(([label, value]) => new Option(label, value)));
}

// Named groups of buttons with one tab stop. Arrow keys, Home and End move between buttons.
export function toolbar(label, groups) {
    const bar = element("div", {className:"pe-toolbar", role:"toolbar", ariaLabel:label},
        ...Object.entries(groups).map(([name, controls]) => element("div", {role:"group", ariaLabel:name}, ...controls)));
    // Read again each time, because buttons can move.
    const controls = () => [...bar.querySelectorAll("button")];
    controls().forEach((control, i) => { control.tabIndex = i ? -1 : 0; });
    bar.addEventListener("focusin", event => {
        for (const control of controls()) control.tabIndex = control === event.target ? 0 : -1;
    });
    bar.addEventListener("keydown", event => {
        const ready = controls().filter(control => !control.disabled);
        const at = ready.indexOf(event.target);
        const next = {ArrowLeft:at - 1, ArrowRight:at + 1, Home:0, End:-1}[event.key];
        if (next === undefined || at < 0) return;
        event.preventDefault();
        ready.at(next % ready.length).focus();
    });
    return bar;
}

// Say which suggestion is highlighted while focus stays in the text field.
let optionCount = 0;
export function markChoice(input, options, index) {
    [...options].forEach((option, i) => {
        option.id ||= "pe-option-" + ++optionCount;
        option.tabIndex = -1;
        option.role = "option";
        option.ariaSelected = String(i === index);
    });
    input.setAttribute("aria-activedescendant", options[index].id);
}

// A dashboard panel with an icon in its heading. Kind colors the icon and the panel's bars.
export function panelSection(title, name, kind, ...children) {
    const section = element("section", {}, element("b", {className:"pe-panel-title"}, icon(name, kind), title), ...children);
    section.style.setProperty("--accent", "var(--pe-" + kind + ")");
    return section;
}

// What to do when a list or window has nothing to show yet. Actions are buttons for the next step.
export function emptyState(name, kind, title, message, ...actions) {
    return element("div", {className:"pe-empty"}, icon(name, kind), element("b", {textContent:title}),
        element("p", {textContent:message}), ...actions);
}

// Headline numbers of a dashboard, each given as [label, value, icon, kind].
export function statTiles(rows) {
    return element("div", {className:"stats"}, ...rows.map(([label, value, name, kind]) => element("span", {},
        element("span", {className:"pe-stat-label"}, icon(name, kind), label), element("b", {textContent:value}))));
}

// Create an element at the end of its parent.
export function addElement(parent, tag, textContent = "", className = "") {
    return parent.appendChild(element(tag, {textContent, className}));
}
