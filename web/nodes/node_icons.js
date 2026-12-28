// Icons for buttons on nodes. ComfyUI draws these itself, on a canvas or as page elements in Nodes 2.0.
import { showsNodeIcons } from "../shared/button_style.js";
import { icons } from "../shared/icons.js";
import { loadTheme } from "../shared/ui.js";

const margin = 15, padding = 10, size = 14, gap = 7;
const drawn = new Map();

// Nodes 2.0 shows an icon by class name, so give each icon used on a node a class.
function addIconClass(name) {
    const shapes = icons[name].map((shape, i) => shape ? `<path d="${shape}"${i ? "" : ' opacity=".2"'}/>` : "").join("");
    const image = encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">${shapes}</svg>`);
    const style = document.createElement("style");
    style.textContent = `.pe-node-icon-${name} { --pe-node-icon: url("data:image/svg+xml,${image}"); }`;
    document.head.append(style);
}

function shapesFor(name) {
    if (!drawn.has(name)) {
        addIconClass(name);
        drawn.set(name, icons[name].map(shape => shape && new Path2D(shape)));
    }
    return drawn.get(name);
}

const canvasColors = new Map();
let themed = false;

// Canvas can't read theme variables, so ask the page once for each ComfyUI theme.
function canvasColor(name) {
    const key = getComputedStyle(document.documentElement).colorScheme + name;
    if (!canvasColors.has(key)) {
        const probe = document.createElement("i");
        probe.className = "pe-node-icon";
        probe.style.backgroundColor = `var(--pe-${name})`;
        document.body.append(probe);
        canvasColors.set(key, getComputedStyle(probe).backgroundColor);
        probe.remove();
    }
    return canvasColors.get(key);
}

export function setupNodeIcons(app) {
    loadTheme().then(() => {
        themed = true;
        app.canvas?.setDirty?.(true, true);
    });
}

// Kind colors the icon: write, keep, refine or direct. The node's one main button is "main".
export function addNodeIcon(field, name, kind) {
    const main = kind === "main";
    field.options ??= {};
    field.options.iconClass = `pe-node-icon pe-node-icon-${name} ` + (main ? "pe-node-main" : "pe-kind-" + kind);
    const shapes = shapesFor(name);
    // Replacing "draw" instead would make Nodes 2.0 show a picture of the button rather than its own.
    field.drawWidget = function(ctx, {width, showText = true}) {
        const {y, height = 20} = this;
        const {WIDGET_BGCOLOR:background = "#222", WIDGET_TEXT_COLOR:text = "#DDD"} = globalThis.LiteGraph ?? {};
        const fill = main && themed ? canvasColor("accept") : background;
        const label = this.label || this.name;
        ctx.save();
        ctx.fillStyle = this.clicked ? "#AAA" : fill;
        this.clicked = false;
        ctx.beginPath();
        if (!showText) ctx.rect(margin, y, width - margin * 2, height);
        else ctx.roundRect(margin, y, width - margin * 2, height, 6);
        ctx.fill();
        if (showText) {
            const color = main && themed ? canvasColor("accept-text") : text;
            const iconRoom = showsNodeIcons() ? size + gap : 0;
            const room = width - margin * 2 - padding * 2 - iconRoom;
            const start = margin + padding + (main ? Math.max(0, (room - ctx.measureText(label).width) / 2) : 0);
            ctx.textAlign = "left";
            ctx.fillStyle = color;
            ctx.fillText(label, start + iconRoom, y + height * .7, room);
            if (iconRoom) {
                ctx.fillStyle = main || !themed ? color : canvasColor(kind);
                ctx.translate(start, y + (height - size) / 2);
                ctx.scale(size / 256, size / 256);
                const [pale, outline] = shapes, alpha = ctx.globalAlpha;
                if (pale) {
                    ctx.globalAlpha = alpha * .2;
                    ctx.fill(pale);
                    ctx.globalAlpha = alpha;
                }
                ctx.fill(outline);
            }
        }
        ctx.restore();
    };
    return field;
}
