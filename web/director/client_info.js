// The Envyous Client's status card and its info window. client_store.js works out what they say.
import { app } from "../../../scripts/app.js";
import { button, element, panelSection } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { createModal, loadTheme, loadUIStyles, openModal } from "../shared/ui.js";
import { enableDragging } from "../shared/windows.js";
import { addNodeIcon } from "../nodes/node_icons.js";
import { refreshAfter } from "../nodes/node_widgets.js";
import { widget } from "../nodes/prompt_node.js";
import { refreshSeeds } from "../nodes/seeds.js";
import { clientStatus } from "./client_store.js";
import { barHeight } from "./client_loras.js";
import { directorName } from "./director_store.js";
import { isLive, signalColor } from "./signals_store.js";

const textRoom = 150;
const stateIcon = ({problem, standalone}) => problem ? icon("warning-circle", "remove") : standalone ? icon("lock-simple", "keep") : icon("broadcast", "write");

export function setupClientCard(node) {
    const open = () => openClientInfo(node);
    const info = addNodeIcon(node.addWidget("button", "Client Info", null, open, {serialize:false}), "info", "keep");
    info.tooltip = info.options.tooltip = "See where this client gets its seed, model, CLIP, LoRAs and text from.";
    if (!node.addDOMWidget) return;
    loadTheme();
    // One line that opens upward, over the empty space between the sockets.
    const heading = element("button", {type:"button", ariaExpanded:"false", title:"Show where this client gets its settings", onclick() {
        heading.ariaExpanded = String(heading.ariaExpanded !== "true");
    }});
    const details = element("div");
    const card = element("div", {className:"pe-client-card"}, element("div", {title:"Open Client Info", onclick:open}, details), heading);
    const field = node.addDOMWidget("Client status", "custom", card, {serialize:false, getMinHeight:barHeight, getMaxHeight:barHeight});
    // Under the sockets, above the fields. Saved values are matched by position, so it must not take one.
    field.serialize = false;
    node.widgets.splice(node.widgets.indexOf(field), 1);
    node.widgets.unshift(field);

    // Leave room for the text on new clients and on those saved before they had a card.
    function makeRoom() {
        const least = node.computeSize?.()[1];
        if (node.size?.[1] <= least) node.setSize([node.size[0], least + textRoom]);
    }
    refreshAfter(node, "configure", makeRoom);
    makeRoom();

    let shown, timer;
    function update() {
        timer = 0;
        if (!node.graph) return;
        const status = clientStatus(node);
        const lines = status.rows.filter(row => row.key !== "vae");
        const color = status.director ? signalColor(directorName(status.director)) : "";
        card.style.setProperty("--pe-signal", color || "var(--pe-write)");
        card.classList.toggle("live", !!color && isLive(node));
        const key = JSON.stringify([!!color, status.heading, lines.map(({text, detail}) => [text, detail])]);
        if (key === shown) return;
        shown = key;
        // Say what is missing while the rest is hidden.
        const missing = status.problem ? [] : lines.filter(row => row.warn).map(row => row.label);
        heading.replaceChildren(stateIcon(status), element("span", {textContent:status.heading}),
            ...missing.length ? [element("span", {className:"warn", textContent:missing.join(", ") + " missing"})] : [],
            ...color ? [element("span", {className:"pe-wave"}, ...Array.from({length:5}, () => element("i")))] : [], icon("caret-up"));
        details.replaceChildren(...lines.map(row =>
            element("div", {title:row.detail, className:row.quiet ? "quiet" : row.warn ? "warn" : ""}, icon(row.icon, row.warn ? "remove" : row.override ? "refine" : row.kind),
                element("span", {textContent:row.label}), element("span", {textContent:row.text}))));
    }
    // Other nodes decide what this says, and ComfyUI draws again whenever one of them changes.
    const measure = node.measure;
    if (measure) node.measure = function(...args) {
        timer ||= setTimeout(update, 200);
        return measure.apply(this, args);
    };
}

function goTo(dialog, node) {
    dialog.close();
    app.canvas.selectNode?.(node);
    app.canvas.centerOnNode?.(node);
}

function row(dialog, client, {icon:name, kind, label, text, detail, node, warn, override}) {
    // The canvas shows one graph at a time.
    const reachable = node && node !== client && node.graph === client.graph;
    return element("div", {className:"pe-client-row" + (warn ? " warn" : "")},
        icon(warn ? "warning-circle" : name, warn ? "remove" : override ? "refine" : kind),
        element("span", {className:"pe-client-label", textContent:label}),
        element("div", {}, element("b", {textContent:text}), ...detail ? [element("small", {textContent:detail})] : []),
        ...reachable ? [button("Show node", () => goTo(dialog, node), {icon:"magnifying-glass", kind:"keep"})] : []);
}

export async function openClientInfo(client) {
    await loadUIStyles();
    const dialog = createModal("Client Info", "pe-panel pe-client-info");
    dialog.querySelector("header").prepend(icon("info", "keep"));
    const main = element("main");
    dialog.append(main);

    function follow(name) {
        const field = widget(client, "director");
        client.graph?.beforeChange?.();
        field.value = name;
        field.callback?.(name, app.canvas, client);
        client.graph?.afterChange?.();
        refreshSeeds(client.graph);
        app.canvas.setDirty?.(true, true);
        show();
    }

    function show() {
        const status = clientStatus(client);
        dialog.querySelector("header strong").textContent = "Client Info · " + (status.name || "Unnamed");
        const list = (rows, empty) => rows.length ? rows.map(item => row(dialog, client, item)) : [element("p", {textContent:empty})];
        main.replaceChildren(
            element("div", {className:"pe-client-state" + (status.problem ? " warn" : "")}, stateIcon(status), element("b", {textContent:status.heading}),
                ...status.choices.map(name => button("Follow " + name, () => follow(name), {icon:"broadcast", kind:"write"})),
                ...status.director?.graph === client.graph ? [button("Show node", () => goTo(dialog, status.director), {icon:"magnifying-glass", kind:"keep"})] : []),
            panelSection("What it receives", "download-simple", "write", ...list(status.rows)),
            panelSection("Names in its text", "brackets-curly", "refine", ...list(status.references.map(item =>
                ({...item, label:`{{${item.name}}}`, icon:"brackets-curly", kind:"refine"})), "Its text uses no variables or other clients.")),
            panelSection("Where it goes", "export", "keep", ...list(status.outputs.map(item =>
                ({...item, label:item.name, icon:"arrow-right", kind:"keep"})), "Nothing is connected to its outputs.")));
    }
    show();
    openModal(dialog, enableDragging);
}
