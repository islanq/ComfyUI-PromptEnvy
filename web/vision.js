import {pathOption, updatePathTooltip} from "./model_paths.js";
export const visionTemplates = {
    "Describe image": "Describe the reference as a precise visual prompt including subject, setting, framing and lighting.",
    "Extract style": "Describe only the visual style, palette, lighting, lens and composition of the reference.",
    "Extract subject": "Describe the main subject, appearance, pose and expression without the background.",
    "Merge references": "Combine the subject of image 1 with the visual style and surroundings of the other references in one coherent prompt.",
    "Reverse prompt": "Infer a concise image generation prompt that could reproduce the reference. Avoid guessing model names or settings.",
    "Compare prompt": "Revise the supplied prompt to match the visible reference. Correct discrepancies and return only the improved prompt.",
};

export function referencePanel(zen, row, api, picker, empty) {
    const box = document.createElement("details");
    box.style.cssText = "height:auto;flex:none;min-height:0;padding:8px";
    box.innerHTML = `<summary>Reference images · GGUF</summary>
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:8px 0">
        <button type="button">Add images</button><input type="file" hidden multiple accept="image/png,image/jpeg,image/webp,image/gif">
        <input type="url" placeholder="Direct image URL" style="flex:1;min-width:130px"><button type="button">Load URL</button>
        </div><div data-strip style="display:flex;flex-wrap:wrap;gap:8px"></div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin:8px 0">
        <label style="min-width:0;flex:1">Projector <select aria-label="Vision projector" style="max-width:100%"></select></label>
        <button type="button">Rescan projectors</button>
        <label>Handler <select aria-label="Vision handler"><option value="auto">Auto</option><option value="qwen3">Qwen3-VL</option><option value="qwen35">Qwen3.5</option><option value="mtmd">MTMD</option>
        <option value="qwen25">Qwen2.5-VL</option><option value="llava15">LLaVA 1.5</option><option value="llava16">LLaVA 1.6</option></select></label>
        <label>Max edge <select aria-label="Vision resolution"><option>512</option><option>768</option><option selected>1024</option><option>1536</option></select></label>
        <label>Vision backend <select aria-label="Vision backend"><option value="auto">Auto</option>
        <option value="default">Default GGUF</option><option value="jamepeng">Private · JamePeng</option></select></label>
        </div><div role="status"></div>`;
    row.after(box);
    const [add, load, scan] = box.querySelectorAll("button");
    const [file, url] = box.querySelectorAll("input");
    const [projector, handler, edge, backend] = box.querySelectorAll("select");
    const strip = box.querySelector("[data-strip]"), note = box.querySelector("[role=status]");
    const images = [];
    let busy = false;
    const summary = box.querySelector("summary");
    function render() {
        summary.textContent = "Reference images · " + (comfy() ? "Isolated TextGen" : "GGUF") + " · " + images.length + "/4";
        strip.replaceChildren();
        images.forEach((src, i) => {
            const card = document.createElement("button"), img = new Image();
            img.src = src;
            img.style.cssText = "height:78px;width:100px;object-fit:contain;display:block";
            card.append(img, "Remove " + (i+1));
            card.onclick = () => { images.splice(i, 1); render(); };
            strip.append(card);
        });
    }
    const engine = row.querySelector("[data-engine]");
    const comfy = () => engine.value === "comfy";
    let help;
    function sync() {
        for (const control of [projector.parentElement, handler.parentElement, backend.parentElement, scan])
            control.hidden = comfy();
        help = comfy() ? "Vision safetensors · runs in a separate process. Keep the workflow idle and allow free VRAM."
            : "Drop or paste up to four images. Use a vision GGUF with its matching mmproj.";
        note.textContent = help;
        render();
        if (!comfy() && box.open && projector.options.length === 1) scan.click();
    }
    engine.addEventListener("change", sync);
    sync();
    projector.addEventListener("pointerenter", () => updatePathTooltip(projector));
    projector.addEventListener("change", () => updatePathTooltip(projector));
    projector.add(new Option("Auto · one beside model", ""));
    scan.onclick = async () => {
        scan.disabled = true;
        try {
            const response = await api.fetchApi("/promptenvy/local-ai", {method:"POST", cache:"no-store",
                headers:{"Content-Type":"application/json"},body:JSON.stringify({provider:"native",action:"models",refresh:true})});
            const data = await response.json();
            if (!response.ok) throw Error(data.error || "Discovery failed.");
            const previous = projector.value;
            const options = Object.entries(data.projectors || {});
            projector.replaceChildren(new Option("Auto · one beside model",""), ...options.map(([key,path]) => pathOption(path.split(/[\\/]/).pop(), key, path, path)));
            if (data.projectors?.[previous]) projector.value = previous;
            if (comfy()) return;
            note.textContent = options.length ? help : "No mmproj GGUF found. Add one beside your model and rescan.";
        } catch (error) { note.textContent = error.message; }
        finally { scan.disabled = false; }
    };
    box.ontoggle = () => { if (!comfy() && box.open && projector.options.length === 1) scan.click(); };
    async function attach(files, remote = false) {
        if (busy) return;
        box.open = true;
        busy = true;
        try {
            if (remote) {
                const response = await api.fetchApi("/promptenvy/reference-image", {method:"POST",
                    headers:{"Content-Type":"application/json"},body:JSON.stringify({url:url.value.trim()})});
                if (!response.ok) throw Error((await response.json()).error || "Download failed.");
                files = [await response.blob()];
                url.value = "";
            }
            for (const blob of files) {
                if (images.length >= 4) throw Error("Remove a reference before adding more.");
                if (blob.size > 32*1024*1024 || !/^image\/(png|jpeg|webp|gif)$/.test(blob.type))
                    throw Error("Use PNG, JPEG, WebP or GIF up to 32 MiB.");
                const image = await createImageBitmap(blob);
                try {
                    const scale = Math.min(1, 1536 / Math.max(image.width, image.height));
                    const canvas = document.createElement("canvas");
                    canvas.width = Math.max(1, Math.round(image.width * scale));
                    canvas.height = Math.max(1, Math.round(image.height * scale));
                    const ctx = canvas.getContext("2d");
                    ctx.fillStyle = "white";
                    ctx.fillRect(0,0,canvas.width,canvas.height);
                    ctx.drawImage(image,0,0,canvas.width,canvas.height);
                    images.push(canvas.toDataURL("image/jpeg",0.94));
                    render();
                } finally { image.close(); }
            }
            note.textContent = help;
        } catch (error) { note.textContent = error.message; }
        finally { busy = false; }
    }
    add.onclick = () => file.click();
    file.onchange = () => { attach([...file.files]); file.value = ""; };
    load.onclick = () => attach([], true);
    for (const type of ["dragover","drop","paste"]) zen.addEventListener(type, event => {
        const transfer = event.clipboardData || event.dataTransfer;
        if (!transfer || !transfer.types.includes("Files")) return;
        event.preventDefault();
        event.stopPropagation();
        if (type !== "dragover") attach([...transfer.files]);
    });
    if (empty) {
        box.open = true;
        picker.value = "Describe image";
        picker.onchange();
    }
    return config => {
        if (busy) throw Error("Wait for the reference images to finish loading.");
        if (!images.length) {
            if (empty || Object.hasOwn(visionTemplates, picker.value)) throw Error("Add a reference image first.");
            return {};
        }
        if (config.provider === "comfy")
            return {images:images.map(src => src.split(",")[1]), image_edge:Number(edge.value)};
        if (config.provider !== "native") throw Error("Choose PromptEnvy Local AI → ComfyUI folders and a vision GGUF, or remove the references.");
        return {images:images.map(src => src.split(",")[1]), image_edge:Number(edge.value),
            projector:projector.value, vision_handler:handler.value, vision_backend:backend.value};
    };
}
