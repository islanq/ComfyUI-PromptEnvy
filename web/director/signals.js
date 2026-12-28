// Lights around broadcasting and receiving nodes, and the signal that travels between them during a run.
// The stylesheet animates them, so ComfyUI's canvas isn't drawn again for it.
import { app } from "../../../scripts/app.js";
import { element } from "../shared/components.js";
import { beamPath, isLive, signalGroups, signalStyles, watchRuns } from "./signals_store.js";

// How far the rings travel from a node.
const spread = 34;

let layer, groups = [], timer;
// The lights in use, by node, and the beams, by client.
const lights = new Map(), beams = new Map();

export function setSignalStyle(value) {
    document.documentElement.dataset.peSignals = signalStyles.includes(value) ? value : signalStyles[0];
}

// Returns what to call for each job queued here.
export function setupSignals(api) {
    const canvas = app.canvas, draw = canvas.onDrawForeground;
    canvas.onDrawForeground = function(...args) {
        const result = draw?.apply(this, args);
        place();
        // Other nodes' settings decide the groups, and ComfyUI draws again whenever one changes.
        timer ||= setTimeout(refresh, 200);
        return result;
    };
    return watchRuns(api, () => {
        refresh();
        // The cards on clients update when ComfyUI draws.
        canvas.setDirty(true, true);
    });
}

function refresh() {
    clearTimeout(timer);
    timer = 0;
    groups = signalGroups(app.canvas.graph);
    place();
}

function place() {
    const {canvas, graph, ds} = app.canvas;
    const wanted = new Set();
    if (groups.length && !layer) layer = element("div");
    if (!layer) return;
    if (!layer.isConnected) canvas.after(element("div", {className:"pe-signals", ariaHidden:"true"}, layer));
    layer.style.transform = `scale(${ds.scale}) translate(${ds.offset[0]}px, ${ds.offset[1]}px)`;
    for (const {director, clients, color} of groups) {
        const sending = isLive(director) || clients.some(isLive);
        for (const node of [director, ...clients]) {
            if (node.graph !== graph) continue;
            wanted.add(node);
            light(node, node === director ? "send" : "receive", color, node === director ? sending : isLive(node));
            if (node !== director && director.graph === graph) beam(director, node, color, isLive(node));
        }
    }
    for (const parts of [lights, beams]) for (const [node, part] of parts) {
        if (wanted.has(node) && (parts === lights || node.graph === graph)) continue;
        part.box.remove();
        parts.delete(node);
    }
}

function show(part, key, update) {
    if (part.key === key) return;
    part.key = key;
    update();
}

function light(node, role, color, live) {
    let part = lights.get(node);
    if (!part) {
        part = {box:element("div", {}, element("b"), element("i"), element("i"), element("i"))};
        lights.set(node, part);
        layer.append(part.box);
    }
    const [x, y, width, height] = node.boundingRect;
    show(part, [x, y, width, height, role, color, live].join(), () => {
        const {box} = part;
        box.className = `pe-signal ${role}${live ? " live" : ""}`;
        box.style.cssText = `transform:translate(${x}px, ${y}px);width:${width}px;height:${height}px;--pe-signal:${color};` +
            `--spread:${1 + spread * 2 / width} ${1 + spread * 2 / height}`;
    });
}

function beam(director, client, color, live) {
    let part = beams.get(client);
    if (!part) {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
        svg.append(line);
        part = {box:element("div", {}, svg, element("i"), element("i"), element("i")), line};
        beams.set(client, part);
        layer.append(part.box);
    }
    const path = beamPath(director.boundingRect, client.boundingRect);
    show(part, [path, color, live].join(), () => {
        part.box.className = "pe-beam" + (live ? " live" : "");
        part.box.style.cssText = `--pe-signal:${color};--beam:path("${path}")`;
        part.line.setAttribute("d", path);
    });
}
