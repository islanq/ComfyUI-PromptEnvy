import {loadUIStyles} from "../shared/ui.js";

const presets = {Small:[128,168], Medium:[168,280], Large:[288,504]};
const artwork = {
    Thief:new URL("../assets/envy-thief.svg", import.meta.url).href,
    Cat:new URL("../assets/envy-cat.svg", import.meta.url).href,
};

export function setupThiefAppearance(node, inspect) {
    node.addProperty("Name or ID", "", "string");
    node.addProperty("Appearance", "Thief", "enum", {values:["Thief", "Cat"]});
    node.addProperty("Size", "Medium", "enum", {values:[...Object.keys(presets), "Custom"]});
    if (!node.addDOMWidget) return;
    loadUIStyles();
    node.color = "transparent";
    node.bgcolor = "transparent";
    node.resizable = true;
    const face = document.createElement("div");
    face.className = "pe-thief-artwork";
    const button = document.createElement("button");
    button.type = "button";
    const image = document.createElement("img");
    image.alt = "";
    image.draggable = false;
    button.append(image);
    face.append(button);
    const update = (appearance = node.properties.Appearance) => {
        image.src = artwork[appearance] ?? artwork.Thief;
        button.setAttribute("aria-label", `Inspect connected node with ${appearance === "Cat" ? "cat" : "thief"}`);
        node.setDirtyCanvas?.(true, true);
    };
    button.onclick = () => inspect(node);
    node.addDOMWidget("Thief", "image", face, {
        serialize:false, getMinHeight:() => 32,
    });
    let restoring = false;
    const applyPreset = name => {
        if (!presets[name]) return;
        restoring = true;
        try { node.setSize([...presets[name]]); }
        finally { restoring = false; }
        node.setDirtyCanvas?.(true, true);
    };
    const propertyChanged = node.onPropertyChanged;
    node.onPropertyChanged = function(name, value, previous) {
        const result = propertyChanged?.call(this, name, value, previous);
        if (result !== false) {
            if (name === "Appearance") update(value);
            if (name === "Size") applyPreset(value);
        }
        return result;
    };
    const resize = node.onResize;
    node.onResize = function(...args) {
        const result = resize?.apply(this, args);
        if (!restoring) this.properties.Size = "Custom";
        return result;
    };
    // Loading a saved node must not turn its preset into Custom or reset its dimensions.
    const configure = node.configure;
    if (configure) node.configure = function(...args) {
        restoring = true;
        try { return configure.apply(this, args); }
        finally { restoring = false; }
    };
    const configured = node.onConfigure;
    node.onConfigure = function(info, ...args) {
        const result = configured?.call(this, info, ...args);
        if (!info?.properties?.Size) this.properties.Size = "Custom";
        update();
        return result;
    };
    update();
    applyPreset(node.properties.Size);
}
