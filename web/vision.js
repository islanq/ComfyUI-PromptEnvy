import {pathOption, updatePathTooltip} from "./model_paths.js";
export const visionTemplates = {
    "Describe image": "Describe the reference as a precise visual prompt including subject, setting, framing and lighting.",
    "Extract style": "Describe only the visual style, palette, lighting, lens and composition of the reference.",
    "Extract subject": "Describe the main subject, appearance, pose and expression without the background.",
    "Merge references": "Combine the subject of image 1 with the visual style and surroundings of the other references in one coherent prompt.",
    "Reverse prompt": "Infer a concise image generation prompt that could reproduce the reference. Avoid guessing model names or settings.",
    "Compare prompt": "Revise the supplied prompt to match the visible reference. Correct discrepancies and return only the improved prompt.",
};

const visionHelp = {
    projector:"This model needs its projector file to see images. Download the mmproj GGUF published with it into the same folder, then rescan.",
    "":"This model can’t see images. Choose one marked “sees images”.",
};

export function referencePanel(zen, place, api, picker, empty, models) {
    const box = document.createElement("details");
    box.className = "pe-zen-references";
    box.innerHTML = `<summary>Images</summary>
        <div data-strip></div>
        <div class="pe-zen-row">
        <button type="button">Add images</button><input type="file" hidden multiple accept="image/png,image/jpeg,image/webp,image/gif">
        <input type="url" aria-label="Image URL" placeholder="or paste an image URL"><button type="button">Load URL</button>
        </div>
        <details><summary>Advanced image options</summary><div class="pe-zen-fields">
        <label>Max edge <select aria-label="Vision resolution"><option>512</option><option>768</option><option selected>1024</option><option>1536</option></select></label>
        <label>Projector <select aria-label="Vision projector"></select></label>
        <label>Handler <select aria-label="Vision handler"><option value="auto">Auto</option><option value="qwen3">Qwen3-VL</option><option value="qwen35">Qwen3.5</option><option value="mtmd">MTMD</option>
        <option value="qwen25">Qwen2.5-VL</option><option value="llava15">LLaVA 1.5</option><option value="llava16">LLaVA 1.6</option></select></label>
        <label>Backend <select aria-label="Vision backend"><option value="auto">Auto</option>
        <option value="default">Default GGUF</option><option value="jamepeng">Private · JamePeng</option></select></label>
        </div></details><div role="status"></div>`;
    place.before(box);
    const [add, load] = box.querySelectorAll("button");
    const [file, url] = box.querySelectorAll("input");
    const [edge, projector, handler, backend] = box.querySelectorAll("select");
    const strip = box.querySelector("[data-strip]"), note = box.querySelector("[role=status]");
    const images = [];
    let busy = false;
    const summary = box.querySelector("summary");
    function render() {
        summary.textContent = "Images" + (images.length ? " · " + images.length + " of 4" : "");
        strip.replaceChildren();
        images.forEach((src, i) => {
            const card = document.createElement("button"), img = new Image();
            img.src = src;
            card.append(img, "Remove " + (i+1));
            card.onclick = () => { images.splice(i, 1); render(); };
            strip.append(card);
        });
    }
    let help;
    zen.syncReferences = () => {
        for (const control of [projector, handler, backend]) control.parentElement.hidden = models.usesComfy();
        help = visionHelp[models.vision()] ?? "Drop or paste up to four images.";
        note.textContent = help;
        const previous = projector.value;
        const found = models.projectors();
        projector.replaceChildren(new Option("Auto · match model", ""),
            ...Object.entries(found).map(([key, path]) => pathOption(path.split(/[\\/]/).pop(), key, path, path)));
        projector.value = found[previous] ? previous : "";
        render();
    };
    zen.syncReferences();
    projector.addEventListener("pointerenter", () => updatePathTooltip(projector));
    projector.addEventListener("change", () => updatePathTooltip(projector));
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
        if (config.provider !== "native") throw Error("Images need a model on this computer. Choose one marked “sees images”, or remove the images.");
        return {images:images.map(src => src.split(",")[1]), image_edge:Number(edge.value),
            projector:projector.value, vision_handler:handler.value, vision_backend:backend.value};
    };
}
