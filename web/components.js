// Basic controls for PromptEnvy windows. Styles come from ui.css.
export function element(tag, props = {}, ...children) {
    const el = Object.assign(document.createElement(tag), props);
    el.append(...children);
    return el;
}

export function button(label, onclick, props = {}) {
    return element("button", {type:"button", textContent:label, onclick, ...props});
}

// An input, select or textarea whose name is read by screen readers.
export function field(tag, label, props = {}) {
    return element(tag, {ariaLabel:label, ...props});
}

export function setOptions(select, options) {
    select.replaceChildren(...options.map(([label, value]) => new Option(label, value)));
}

// Create an element at the end of its parent.
export function addElement(parent, tag, textContent = "", className = "") {
    return parent.appendChild(element(tag, {textContent, className}));
}
