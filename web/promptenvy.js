import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const names = ["positive", "negative"];
const widget = (node, name) => node.widgets.find(w => w.name === name);

function apply(node, values, original) {
    node.graph?.beforeChange?.();
    if (original) node.properties.promptEnvyOriginal = original;
    else delete node.properties.promptEnvyOriginal;
    for (const [name, value] of Object.entries(values)) {
        const field = widget(node, name);
        field.value = value;
        field.callback?.(value, app.canvas, node);
    }
    node.graph?.afterChange?.();
    node.setDirtyCanvas(true, true);
}

function enableDragging(dialog) {
    const header = dialog.querySelector("header");
    header.title = "Drag to move · Double-click to center";
    let drag = null;

    function place(x, y) {
        const { width, height } = dialog.getBoundingClientRect();
        const left = Math.max(0, Math.min(x, window.innerWidth - width));
        const top = Math.max(0, Math.min(y, window.innerHeight - height));
        dialog.style.setProperty("margin", "0", "important");
        dialog.style.setProperty("inset", top + "px auto auto " + left + "px", "important");
    }

    header.onpointerdown = event => {
        if (!event.isPrimary || event.button !== 0 || event.target.closest("button")) return;
        const box = dialog.getBoundingClientRect();
        drag = { id: event.pointerId, x: event.clientX - box.left, y: event.clientY - box.top };
        header.setPointerCapture(event.pointerId);
    };
    header.onpointermove = event => {
        if (drag?.id === event.pointerId) place(event.clientX - drag.x, event.clientY - drag.y);
    };
    header.onlostpointercapture = () => { drag = null; };
    header.ondblclick = event => {
        if (event.target.closest("button")) return;
        dialog.style.removeProperty("margin");
        dialog.style.removeProperty("inset");
    };

    function constrain() {
        if (!dialog.style.margin) return;
        const box = dialog.getBoundingClientRect();
        place(box.left, box.top);
    }
    const observer = new ResizeObserver(constrain);
    observer.observe(dialog);
    window.addEventListener("resize", constrain);
    dialog.addEventListener("close", () => {
        observer.disconnect();
        window.removeEventListener("resize", constrain);
    }, { once: true });
}

function openEditor(node) {
    const dialog = document.createElement("dialog");
    dialog.className = "pe-editor";
    dialog.innerHTML = `
    <style>
    dialog.pe-editor {position:fixed!important;inset:0!important;margin:auto!important;
        transform:none!important;translate:none!important;box-sizing:border-box;
        max-height:94dvh;overflow:auto;height:fit-content}
    .pe-editor header {cursor:grab;touch-action:none;user-select:none}
    .pe-editor header:active {cursor:grabbing}
    .pe-editor {width:min(860px,90vw);background:var(--comfy-menu-bg,#222);
        color:var(--input-text,#eee);border:1px solid var(--border-color,#555);
        border-radius:14px;padding:22px;font:14px system-ui}
    .pe-editor::backdrop {background:#0008}
    .pe-editor header,.pe-editor footer {display:flex;gap:8px;align-items:center;flex-wrap:wrap}
    .pe-editor strong {font-size:18px;margin-right:auto}
    .pe-editor button {background:var(--comfy-input-bg,#333);color:inherit;border:1px solid #8887;
        border-radius:7px;padding:8px 14px;cursor:pointer}
    .pe-editor button:hover {border-color:#52bc90}
    .pe-editor button:disabled {opacity:.45;cursor:default}
    .pe-editor button[data-action=lock] {margin-left:auto;background:#96e5b9;color:#103c2b}
    .pe-editor section {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(290px,100%),1fr));gap:14px;margin:18px 0}
    .pe-editor textarea {display:block;box-sizing:border-box;width:100%;height:15vh;resize:vertical;
        margin-top:7px;background:var(--comfy-input-bg,#151515);color:inherit;border:1px solid #8886;
        border-radius:7px;padding:10px;font:14px/1.5 monospace}
    .pe-editor textarea:focus {outline:2px solid #52bc90}
    .pe-editor p {overflow-wrap:anywhere}
    </style>
    <header><strong>PromptEnvy</strong><span></span><button data-action="close">Close</button></header>
    <main></main><p role="status"></p>
    <footer><button data-action="resolve">Resolve</button><button data-action="reroll">Reroll</button>
    <button data-action="undo">Undo</button><button data-action="redo">Redo</button>
    <button data-action="restore">Restore templates</button>
    <button data-action="lock">Lock preview</button></footer>`;
    const button = name => dialog.querySelector('[data-action="' + name + '"]');
    const status = dialog.querySelector("p");
    const original = node.properties.promptEnvyOriginal;
    const source = (widget(node, "locked").value && original) || Object.fromEntries(
        [...names, "seed", "cleanup", "locked"].map(key => [key, widget(node, key).value])
    );
    const fields = {};
    for (const key of names) {
        const row = document.createElement("section");
        row.innerHTML = `<label>${key === "positive" ? "Positive" : "Negative"} template<textarea readonly></textarea></label>
            <label>Editable preview<textarea></textarea></label>`;
        const [template, output] = row.querySelectorAll("textarea");
        template.value = source[key];
        fields[key] = output;
        dialog.querySelector("main").append(row);
    }
    document.body.append(dialog);
    dialog.onclose = () => dialog.remove();
    button("close").onclick = () => dialog.close();
    button("restore").hidden = !original;
    button("restore").onclick = () => {
        apply(node, original);
        dialog.close();
    };
    dialog.showModal();
    enableDragging(dialog);
    if (node.inputs?.some(input => input.link != null)) {
        status.textContent = "Connected inputs need workflow execution. Queue to see their results.";
        dialog.querySelectorAll("footer button:not([data-action=restore]),textarea").forEach(el => el.disabled = true);
        return;
    }

    let seed = widget(node, "seed").value;
    let busy = false;
    let valid = false;
    const past = [], future = [];
    const snapshot = () => ({ seed, positive: fields.positive.value, negative: fields.negative.value });
    function refresh() {
        dialog.querySelector("span").textContent = "Seed " + seed;
        for (const key of names) fields[key].disabled = busy;
        for (const el of dialog.querySelectorAll("footer button")) el.disabled = busy;
        button("lock").disabled = busy || !valid;
        button("undo").disabled = busy || !past.length;
        button("redo").disabled = busy || !future.length;
    }
    function show(state) {
        valid = true;
        seed = state.seed;
        for (const key of names) fields[key].value = state[key];
        status.textContent = "Lock to use these exact prompts. Restore templates later from this editor.";
        refresh();
    }
    function step(from, to) {
        to.push(snapshot());
        show(from.pop());
    }
    button("undo").onclick = () => step(past, future);
    button("redo").onclick = () => step(future, past);
    button("lock").onclick = () => {
        apply(node, { ...snapshot(), locked: true }, source);
        dialog.close();
    };
    async function resolve(nextSeed, initial = false) {
        busy = true;
        refresh();
        status.textContent = "Resolving…";
        try {
            const response = await api.fetchApi("/promptenvy/resolve", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...source, seed: nextSeed }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Resolution failed");
            if (!initial && valid) past.push(snapshot());
            if (past.length > 30) past.shift();
            future.length = 0;
            show({ ...result, seed: nextSeed });
        } catch (error) {
            status.textContent = error.message;
        } finally {
            busy = false;
            refresh();
        }
    }
    button("resolve").onclick = () => resolve(seed);
    button("reroll").onclick = () => resolve(seed === Number.MAX_SAFE_INTEGER ? 0 : seed + 1);
    if (widget(node, "locked").value) {
        show({ seed, positive: widget(node, "positive").value, negative: widget(node, "negative").value });
    } else resolve(seed, true);
}

app.registerExtension({
    name: "PromptEnvy.Preview",
    nodeCreated(node) {
        if (node.comfyClass !== "PromptEnvy") return;
        node.addWidget("button", "Resolve / Preview", null, () => openEditor(node), { serialize: false });
    },
});
