function centerTrigger(canvas, node, overlay) {
    canvas.centerOnNode?.(node);
    const view = canvas.canvas?.getBoundingClientRect?.();
    const camera = canvas.ds;
    if (!view?.width || !view.height || !overlay || !camera?.offset || !camera.scale) return;

    const left = Math.max(view.left, overlay.left);
    const right = Math.min(view.right, overlay.right);
    const top = Math.max(view.top, overlay.top);
    const bottom = Math.min(view.bottom, overlay.bottom);
    if (left >= right || top >= bottom) return;

    // Each strip lies wholly outside the editor, including when it is partly off canvas.
    const regions = [
        [view.left, view.top, left, view.bottom],
        [right, view.top, view.right, view.bottom],
        [view.left, view.top, view.right, top],
        [view.left, bottom, view.right, view.bottom],
    ];
    const area = ([x1, y1, x2, y2]) => (x2 - x1) * (y2 - y1);
    const best = regions.reduce((a, b) => area(b) > area(a) ? b : a);
    if (!area(best)) return;
    const [x1, y1, x2, y2] = best;
    camera.offset[0] += ((x1 + x2) / 2 - view.left - view.width / 2) / camera.scale;
    camera.offset[1] += ((y1 + y2) / 2 - view.top - view.height / 2) / camera.scale;
    canvas.setDirty?.(true, true);
}

export function triggerBranch(output, id) {
    const target = output[id];
    if (!["EnvyTrigger", "EnvyGo"].includes(target?.class_type) || !Array.isArray(target.inputs.source))
        throw Error("Connect an enabled node output to EnvyTrigger first.");
    const branch = Object.create(null);
    function include(key) {
        if (branch[key]) return;
        const node = output[key];
        if (!node) throw Error("Missing trigger dependency #" + key);
        branch[key] = node;
        for (const input of Object.values(node.inputs)) {
            if (Array.isArray(input) && input.length === 2 && Number.isInteger(input[1])) include(input[0]);
        }
        const seed = node.class_type === "EnvySeedRepeater" ? node.inputs.source : node.inputs.seed_source;
        if (output[seed]?.class_type === "EnvySeed") include(seed);
        if (node.class_type === "EnvyousClient" && node.inputs.mode === "Envyous Client") {
            // These nodes participate in the Director snapshot without visible wires.
            const group = fields => String(fields.director ?? "Main").trim();
            const names = new Set(Array.from((typeof node.inputs.template === "string" ? node.inputs.template : "")
                .replace(/^[ \t]*#[^\n]*/gm, "").matchAll(/\{\{([A-Za-z_][\p{L}\p{N}_]*)\}\}/gu), match => match[1]));
            for (const [id, {class_type, inputs}] of Object.entries(output)) {
                if (!inputs || group(inputs) !== group(node.inputs)) continue;
                const director = class_type === "PromptEnvy" && (inputs.broadcast ?? true) === true;
                const peer = class_type === "EnvyousClient" && inputs.mode === "Envyous Client" &&
                    typeof inputs.name === "string" && names.has(inputs.name.trim());
                if (director || peer) include(id);
            }
        }
    }
    include(id);
    branch[id] = {...target, class_type:"EnvyTriggerOutput"};
    return branch;
}

export function triggers(app, api) {
    const graph = () => app.rootGraph ?? app.graph;
    const nodes = () => graph()._nodes.filter(n => ["EnvyTrigger", "EnvyGo"].includes(n.comfyClass));
    const identity = node => {
        const id = node.comfyClass === "EnvyGo" ? node.properties?.trigger_id :
            node.widgets?.find(widget => widget.name === "trigger_id")?.value;
        return String(id ?? "").trim() || String(node.id);
    };
    async function queue(node) {
        if (node.graph !== graph()) throw Error("Place EnvyTrigger in the root workflow.");
        // Let ComfyUI associate the partial run and its UI events with the real output.
        const slot = node.inputs?.findIndex(input => input.name === "source") ?? -1;
        const source = slot < 0 ? null : node.getInputNode(slot);
        if (source && typeof app.queuePrompt === "function") {
            const isPreview = n => (n.comfyClass ?? n.type) === "PreviewImage";
            const direct = isPreview(source) || source.constructor.nodeData?.output_node || source.nodeData?.output_node;
            const port = node.getInputLink?.(slot)?.origin_slot;
            // Some Preview Image nodes have no socket to connect after them.
            // Only include previews sharing the exact socket, never sibling saves.
            const targets = direct ? [source] : Number.isInteger(port)
                ? (source.getOutputNodes?.(port) ?? []).filter(isPreview) : [];
            const ids = targets.filter(n => !n.mode).map(n => String(n.id));
            if (ids.length) return app.queuePrompt(0, 1, ids);
            if (direct) throw Error("Enable the connected output node first.");
        }
        const {workflow, output} = await app.graphToPrompt();
        return api.queuePrompt(0, {workflow, output:triggerBranch(output, node.id)});
    }
    return {
        ids: () => nodes().map(identity),
        async run(id, {center = false, overlay} = {}) {
            const matches = nodes().filter(n => identity(n) === String(id));
            if (matches.length !== 1) throw Error("Expected one EnvyTrigger or Envy GO with ID " + id);
            const [node] = matches;
            const result = await queue(node);
            const canvas = app.canvas;
            if (center && result !== false && node.graph === graph() && canvas?.graph === node.graph) {
                centerTrigger(canvas, node, overlay?.());
            }
            return result;
        },
        attach(node) {
            const go = node.comfyClass === "EnvyGo";
            if (go) node.addProperty("trigger_id", "", "string");
            let submitting = false;
            let button;
            const execute = async () => {
                if (submitting) return;
                submitting = true;
                if (button) button.disabled = true;
                try { await queue(node); }
                catch (error) {
                    app.extensionManager.toast.add({severity:"error", summary:go ? "Envy GO" : "EnvyTrigger",
                        detail:error.message || String(error), life:5000});
                } finally {
                    submitting = false;
                    if (button) button.disabled = false;
                }
            };
            if (!go || !node.addDOMWidget) {
                node.addWidget("button", go ? "GO" : "Queue branch", null, execute, {serialize:false});
                return;
            }
            node.color = "transparent";
            node.bgcolor = "transparent";
            button = document.createElement("button");
            button.type = "button";
            button.textContent = "GO!";
            button.title = "Queue the connected branch";
            const face = document.createElement("div");
            face.className = "pe-go-face";
            face.innerHTML = `<style>
                .pe-go-face {display:grid;place-items:center;width:100%;height:100%;pointer-events:none}
                .pe-go-face button {
                    width:min(120px, calc(100% - 12px));aspect-ratio:1;box-sizing:border-box;
                    border:5px solid transparent;border-radius:50%;padding:0;cursor:pointer;pointer-events:auto;
                    background:
                        radial-gradient(ellipse at 36% 21%, #c6ff9955, transparent 48%) padding-box,
                        radial-gradient(circle at 45% 32%, #5d9e25 20%, #3c741a 68%, #18370d 100%) padding-box,
                        linear-gradient(145deg, #f5f8fa, #647379 48%, #dceaff 76%, #aab7bd) border-box;
                    box-shadow:inset 0 -7px 10px #10250888, 0 4px 0 #536066, 0 7px 12px #0008;
                    color:white;font:900 32px system-ui;text-shadow:0 2px 2px #17320c;
                    transition:transform 100ms, filter 100ms;
                }
                .pe-go-face button:hover:not(:disabled) {filter:brightness(1.14)}
                .pe-go-face button:active:not(:disabled) {transform:translateY(3px)}
                .pe-go-face button:focus-visible {outline:2px solid white;outline-offset:3px}
                .pe-go-face button:disabled {opacity:.65;cursor:wait}
            </style>`;
            face.append(button);
            button.onclick = execute;
            node.addDOMWidget("GO", "button", face, {
                serialize:false, getMinHeight:() => 140, getMaxHeight:() => 140,
            });
            node.setSize(node.computeSize());
        },
    };
}
