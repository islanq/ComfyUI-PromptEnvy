// Shared by the Local AI window and Zen.
import { button, element, field, setOptions } from "./components.js";
import { updatePathTooltip } from "./model_paths.js";
import { readRewrite, requestLocalAI } from "./rewrite_store.js";
import { createModal, loadUIStyles, movableGrip } from "./ui.js";

// Keep only the current batch in the open editor. Never log prompt text.
export function modelDebug(anchor, editorLayout) {
    const stylesReady = loadUIStyles();
    const view = createModal("Local AI Debug", "pe-model-debug", "Close debug");
    const grip = view.querySelector("header");
    grip.querySelector("strong").textContent = "Local AI · Debug";
    const constrain = movableGrip(view, grip);
    view.addEventListener("close", () => {
        window.removeEventListener("resize", constrain);
        view.remove();
    });
    const text = element("pre");
    const resize = element("div", {className:"pe-modal-resize", title:"Drag to resize", textContent:"◢"});
    let sizeDrag;
    resize.onpointerdown = event => {
        if (event.button !== 0) return;
        event.preventDefault();
        const {width, height} = view.getBoundingClientRect();
        sizeDrag = {id:event.pointerId, x:event.clientX, y:event.clientY, width, height};
        resize.setPointerCapture(event.pointerId);
    };
    resize.onpointermove = event => {
        if (sizeDrag?.id !== event.pointerId) return;
        const {left, top} = view.getBoundingClientRect();
        view.style.width = Math.min(innerWidth - left - 4, sizeDrag.width + event.clientX - sizeDrag.x) + "px";
        view.style.height = Math.min(innerHeight - top - 4, sizeDrag.height + event.clientY - sizeDrag.y) + "px";
    };
    resize.onlostpointercapture = () => { sizeDrag = null; };
    view.append(text, resize);
    const batch = [];
    const open = button("Debug", async () => {
        await stylesReady;
        if (!open.isConnected || view.open) return;
        text.textContent = batch.map(({provider,model,seed,messages,inputs,template,images,handler,projector,backend,version,error,http,action}, i) => {
            const sections = template === false
                ? ["Combined prompt (template off)", messages.map(m => m.content).join("\n\n")]
                : messages?.map(m => m.role.toUpperCase() + "\n" + m.content) ?? inputs ?? [];
            return ["Run " + (i+1) + " · " + [provider, model, action].filter(Boolean).join(" · ") + (seed == null ? "" : " · Seed " + seed),
                ...(error ? [`ERROR${http ? " · HTTP " + http : ""}\n${error}`] : []),
                ...(images ? [[backend,version,handler,projector].filter(Boolean).join(" · "), images.map((size,i) => "Image " + (i+1) + " · " + size.join("×")).join("\n")] : []),
                ...sections].join("\n\n");
        }).join("\n\n────────────────────\n\n") || "Run a generation or rank tags to inspect the model input here.";
        view.removeAttribute("style");
        // Stay inside the owning window. A dialog elsewhere would close Zen and its choices.
        (open.closest(":popover-open, dialog[open]") ?? document.body).append(view);
        view.showModal();
        editorLayout(view, "PromptEnvy.modelDebug.layout.v3", false);
        const rect = view.getBoundingClientRect();
        if (view.style.margin !== "0px") {
            view.style.setProperty("margin", "0", "important");
            view.style.setProperty("inset",
                Math.max(0, (innerHeight - rect.height) / 2) + "px auto auto " +
                Math.max(0, (innerWidth - rect.width) / 2) + "px", "important");
        }
        text.scrollTop = 0;
        constrain();
        window.addEventListener("resize", constrain);
    }, {title:"Inspect the last model input before backend tokenization"});
    anchor.before(open);
    return {
        open,
        reset() { batch.length = 0; },
        add(data, request = {}, http) {
            if (!data.debug && !data.error) return;
            const {provider, model, action, sampling} = request;
            batch.push({provider, model, action, seed:data.seed ?? sampling?.seed,
                ...data.debug, error:data.error, http});
        },
        async response(response) {
            try { return await response.json(); }
            catch (error) {
                throw Error("HTTP " + response.status + " " + response.statusText + " · " + error.message);
            }
        },
    };
}

// Keep the native worker reachable even after a previous editor was dismissed.
export function nativeMonitor(panel, api, anchor, reposition) {
    const label = element("span");
    const eject = button("Force eject", null, {hidden:true});
    const bar = element("div", {className:"pe-monitor"}, label, eject);
    anchor.before(bar);
    let timer, revision = 0;
    const visible = () => panel.open || panel.matches(":popover-open");
    async function refresh(job) {
        const version = ++revision;
        clearTimeout(timer);
        if (!visible()) return;
        const comfy = reposition && readRewrite("engine") === "comfy";

        if (job) {
            eject.disabled = true;
            label.textContent = "Releasing local model… ";
        }
        try {
            const response = await requestLocalAI(api, {provider:comfy ? "comfy" : "native", action:job ? "eject" : "status", job},
                {signal:AbortSignal.timeout(5000)});
            const data = await response.json();
            if (revision !== version || !visible()) return;
            if (!response.ok) throw Error(data.error || "Native status unavailable");
            const config = readRewrite("model");
            const name = data.model || (config?.provider === "native" ?
                config.label?.split(" · ")[1] || config.label || config.model : config?.label || config?.model || "No local model selected");
            const phase = element("strong", {textContent:data.phase || "Idle"});
            phase.dataset.phase = data.phase || "";
            // The selection menu names its model beside this status, so only name a different one.
            const chosen = (comfy ? readRewrite("comfyModel")?.model : config?.label ?? config?.model) ?? "";
            const title = !reposition ? "Native AI: " + name + " · " :
                data.model && !chosen.includes(data.model) ? data.model + " · " : "";
            label.replaceChildren(title, phase,
                comfy ? (data.seconds != null ? " · " + data.seconds + "s" : "") :
                data.seconds != null ? " · " + data.device + " · " + data.seconds + "s " : "");
            const loaded = data.phase === "Loaded";
            if (loaded) label.append(" · frees in " + (data.expires < 60 ? data.expires + "s " : Math.ceil(data.expires / 60) + " min "));
            eject.textContent = loaded ? "Free VRAM" : "Force eject";
            eject.title = loaded ? "Unload this model now. The next request loads it again." :
                "Stop this PromptEnvy native request on the ComfyUI host and release its model";
            eject.hidden = !data.job;
            eject.disabled = data.phase === "Ejecting";
            eject.onclick = () => refresh(data.job);
        } catch (error) {
            if (revision !== version || !visible()) return;
            label.textContent = error.message;
            eject.hidden = true;
        }
        reposition?.();
        timer = setTimeout(() => refresh(), 1000);
    }
    panel.addEventListener("toggle", () => refresh());
    panel.addEventListener("close", () => { clearTimeout(timer); revision++; });
    if (visible()) refresh();
    return () => refresh();
}

export function gpuPicker(input, initial) {
    const select = field("select", "GGUF device");
    setOptions(select, ["CPU", "Partial GPU", "Full GPU"].map(text => [text, text]));
    input.before(select);
    input.min = 1;
    input.setAttribute("aria-label", "Partial GPU layers");
    function reset(value) {
        select.selectedIndex = value === -1 ? 2 : value > 0 ? 1 : 0;
        input.hidden = value <= 0;
        input.value = value > 0 ? value : 16;
    }
    reset(initial);
    select.onchange = () => {
        input.hidden = select.selectedIndex !== 1;
        input.dispatchEvent(new Event("change"));
    };
    return {select, reset, value:() => [0, Number(input.value), -1][select.selectedIndex]};
}

export function thinkingBox(text) {
    return element("details", {className:"pe-thinking", hidden:!text},
        element("summary", {textContent:"Model thinking"}), element("div", {textContent:text}));
}

// Keep `rows` choices in view, or open a list only while searching.
export function modelSearch(select, rows = 0) {
    const name = "Search " + select.getAttribute("aria-label").toLowerCase();
    const input = field("input", name, {type:"search", className:"pe-model-search", placeholder:name});
    select.before(input);
    function reset() {
        input.value = "";
        if (rows) select.size = rows;
        else select.removeAttribute("size");
        for (const option of select.querySelectorAll("option, optgroup")) option.hidden = false;
    }
    reset();
    input.oninput = () => {
        if (select.disabled) return;
        const terms = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        if (!terms.length) return reset();
        let count = 0;
        for (const option of select.options) {
            const key = (option.text + " " + option.value + " " + (option.dataset.path || "")).toLowerCase();
            option.hidden = !option.value || !terms.every(term => key.includes(term));
            if (!option.hidden) count++;
        }
        for (const group of select.querySelectorAll("optgroup")) group.hidden = [...group.children].every(option => option.hidden);
        if (!rows) select.size = Math.max(2, Math.min(6, count));
        select.scrollTop = 0;
    };
    input.onkeydown = e => {
        if (e.key !== "Enter" || select.disabled) return;
        e.preventDefault();
        const first = [...select.options].find(o => o.value && !o.hidden);
        if (first) {
            select.value = first.value;
            select.dispatchEvent(new Event("change"));
        }
    };
    select.addEventListener("change", () => { reset(); updatePathTooltip(select); });
    select.addEventListener("pointerenter", () => updatePathTooltip(select));
    return reset;
}
