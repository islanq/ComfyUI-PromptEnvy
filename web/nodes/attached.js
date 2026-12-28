// Collapses the adapter nodes to a slim tab on the side of the node they serve.
import { app } from "../../../scripts/app.js";
import { attach, attachedSide, follow, hostNode, release, setTabHeight, setTabLayout, tabParts, vertical } from "./attached_store.js";
import { addNodeIcon, canvasColor, drawIcon } from "./node_icons.js";
import { addMenuItem, refreshAfter } from "./node_widgets.js";

// The size across a tab, and the space inside it.
const thickness = 24, padding = 9, iconSize = 14, dot = 7, gap = 6;

let held = false;
addEventListener("pointerdown", () => { held = true; }, true);
for (const type of ["pointerup", "pointercancel"]) addEventListener(type, () => {
    held = false;
    // Draw once more, so a dropped adapter returns to its place.
    app.canvas?.setDirty?.(true, true);
}, true);

export function chooseTabLayout(value) {
    setTabLayout(value);
    document.documentElement.dataset.peTabs = vertical() ? "Vertical" : "Horizontal";
    app.canvas?.setDirty?.(true, true);
}

export function setupAttached(node) {
    const button = addNodeIcon(node.addWidget("button", "Attach", null, () => attach(node), {serialize:false}), "push-pin", "direct");
    button.tooltip = button.options.tooltip = "Collapse this node to a slim tab on the side of the node it is connected to. Click the tab to open it again.";

    function refresh() {
        const host = hostNode(node);
        button.label = "Attach to " + (host?.title ?? "node");
        if (!!button.hidden !== !host) {
            button.hidden = button.options.hidden = !host;
            const least = node.computeSize?.()[1];
            if (node.size?.[1] < least) node.setSize([node.size[0], least]);
        }
        node.setDirtyCanvas?.(true, true);
    }
    refreshAfter(node, "configure", refresh);
    refreshAfter(node, "onConnectionsChange", refresh);
    refresh();

    // The node's own collapse button does the same as Attach.
    const collapse = node.collapse;
    node.collapse = function(...args) {
        const result = collapse.apply(this, args);
        if (this.flags.collapsed) {
            if (!this.properties.promptEnvyAttached) attach(this);
        } else release(this);
        return result;
    };
    addMenuItem(node, () => ({
        content: node.properties.promptEnvyAttached ? "Detach" : "Attach to " + (hostNode(node)?.title ?? "node"),
        disabled: !hostNode(node),
        callback: () => {
            if (node.properties.promptEnvyAttached && node.flags.collapsed) node.collapse(true);
            else attach(node);
        },
    }));
    drawTab(node);
}

const layouts = new WeakMap();

function drawTab(node) {
    const measure = node.measure;
    node.measure = function(out, ctx) {
        // This runs before every drawing, in both node views.
        follow(this, held);
        measure.call(this, out, ctx);
        markElement(this);
        if (globalThis.LiteGraph?.vueNodesMode || !attachedSide(this)) return;
        // Without a canvas there is nothing to measure text with, so keep the last size.
        if (ctx) ctx.font = labelFont();
        if (ctx) layouts.set(this, tabLayout(this, ctx));
        const drawn = layouts.get(this);
        if (!drawn) return;
        out[2] = this._collapsed_width = drawn.width;
        out[3] = drawn.height + 6;
        setTabHeight(this, drawn.height);
    };
    // A vertical tab has a separate place for each wire. ComfyUI would draw them all to one point.
    for (const [method, side, slots] of [["getInputPos", "left", "inputs"], ["getOutputPos", "right", "outputs"]]) {
        const position = node[method];
        node[method] = function(slot) {
            const part = vertical() && attachedSide(this) === side && layouts.get(this)?.parts.find(part => part.name === this[slots][slot]?.name);
            return part ? [this.pos[0] + (side === "left" ? 0 : thickness), this.pos[1] + part.y] : position.call(this, slot);
        };
    }
    const inCollapse = node.isPointInCollapse;
    // Click anywhere on the tab to open it.
    node.isPointInCollapse = function(x, y) {
        return attachedSide(this) ? this.isPointInside(x, y) : inCollapse.call(this, x, y);
    };
    const draw = node.onDrawCollapsed;
    node.onDrawCollapsed = function(ctx, canvas) {
        const side = attachedSide(this);
        if (!side) return draw?.call(this, ctx, canvas);
        paint(this, ctx, side);
        return true;
    };
}

// Nodes 2.0 draws collapsed nodes itself, so tell its styles which side is attached and what the tab says.
function markElement(node) {
    if (!globalThis.LiteGraph?.vueNodesMode) return;
    const box = document.querySelector(`[data-node-id="${CSS.escape(node.id)}"]`), side = attachedSide(node);
    if (!box || (!side && !box.dataset.peAttached)) return;
    if (side) box.dataset.peAttached = side;
    else delete box.dataset.peAttached;
    setTabHeight(node, box.offsetHeight);
    box.style.setProperty("--pe-tab", JSON.stringify(tabParts(node).map(part => part.label).join(" · ") || "Adapter"));
}

const labelFont = () => `12px ${globalThis.LiteGraph?.NODE_FONT ?? "Arial"}`;

// Where each part goes. The tab starts level with the socket it is attached to, 15 above the node's own position.
function tabLayout(node, ctx) {
    const parts = tabParts(node);
    if (!parts.length) parts.push({label:"Adapter"});
    const top = -15 - thickness / 2;
    let at = padding + iconSize + gap;
    for (const part of parts) {
        const lead = part.type ? dot + 4 : 0;
        Object.assign(part, vertical() ? {x:thickness / 2, y:top + at + dot / 2, text:top + at + lead}
            : {x:at + dot / 2, y:-15, text:at + lead});
        at += lead + ctx.measureText(part.label).width + gap + 2;
    }
    const length = Math.ceil(at + padding - gap);
    return {parts, top, width:vertical() ? thickness : length, height:vertical() ? length : thickness};
}

function paint(node, ctx, side) {
    ctx.save();
    ctx.font = labelFont();
    const {parts, top, width, height} = tabLayout(node, ctx);
    const outline = () => {
        ctx.beginPath();
        ctx.roundRect(0, top, width, height, side === "left" ? [8, 0, 0, 8] : [0, 8, 8, 0]);
    };
    outline();
    ctx.fillStyle = node.renderingBgColor ?? node.bgcolor ?? "#353535";
    ctx.fill();
    ctx.shadowColor = "transparent";
    const accent = canvasColor("direct");
    ctx.fillStyle = accent;
    ctx.fillRect(side === "left" ? width - 3 : 0, top, 3, height);
    drawIcon(ctx, "cube", accent, vertical() ? (width - iconSize) / 2 : padding, -15 - iconSize / 2, iconSize);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const {label, type, x, y, text} of parts) {
        if (type) {
            ctx.fillStyle = app.canvas.default_connection_color_byType?.[type] || "#AAA";
            ctx.beginPath();
            ctx.arc(x, y, dot / 2, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.fillStyle = globalThis.LiteGraph?.NODE_TEXT_COLOR ?? "#DDD";
        ctx.save();
        if (vertical()) {
            ctx.translate(x, text);
            ctx.rotate(Math.PI / 2);
        } else ctx.translate(text, y + 1);
        ctx.fillText(label, 0, 0);
        ctx.restore();
    }
    for (const style of Object.values(node.strokeStyles ?? {})) {
        const stroke = style.call(node);
        if (!stroke) continue;
        outline();
        ctx.strokeStyle = stroke.color ?? "#FFF";
        ctx.lineWidth = stroke.lineWidth ?? 2;
        ctx.stroke();
    }
    ctx.restore();
}
