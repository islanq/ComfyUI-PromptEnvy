// Read only metadata. Never pass the dropped workflow to the graph loader.
const metadataLimit = 4 * 1024 * 1024;
const ascii = bytes => new TextDecoder("latin1").decode(bytes);
const utf8 = bytes => new TextDecoder().decode(bytes);

function exifStrings(bytes, add) {
    let budget = metadataLimit;
    if (ascii(bytes.subarray(0, 4)) === "Exif") bytes = bytes.subarray(6);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const little = view.getUint16(0) === 0x4949;
    const u16 = at => view.getUint16(at, little);
    const u32 = at => view.getUint32(at, little);
    if (u16(2) !== 42) return;
    function directory(offset, nested) {
        const count = Math.min(512, u16(offset));
        for (let i = 0; i < count; i++) {
            const at = offset + 2 + i * 12, tag = u16(at), type = u16(at + 2);
            if (!nested && tag === 0x8769) directory(u32(at + 8), true);
            if (type !== 2 && tag !== 0x9286) continue;
            const size = u32(at + 4), start = size <= 4 ? at + 8 : u32(at + 8);
            if (start + size > bytes.length || size > metadataLimit) continue;
            if ((budget -= size) < 0) throw Error("EXIF metadata is too large.");
            const raw = bytes.subarray(start, start + size);
            let text;
            if (ascii(raw.subarray(0, 8)) === "UNICODE\0") {
                const data = raw.subarray(8);
                text = new TextDecoder("utf-16be").decode(data);
                if (!/Steps:\s*\d+/i.test(text)) text = new TextDecoder("utf-16le").decode(data);
            } else text = utf8(raw).replace(/^ASCII\0{3}/, "");
            text = text.replace(/\0+$/, "");
            const match = /^(promptenvy|prompt|parameters|workflow):\s*/i.exec(text);
            if (match) add(match[1].toLowerCase(), text.slice(match[0].length));
            else if ([0x9286, 0x010e].includes(tag) && /Steps:\s*\d+/i.test(text)) add("parameters", text);
        }
    }
    directory(u32(4), false);
}

async function imageFields(file) {
    if (file.size > 64 * 1024 * 1024) throw Error("Choose an image under 64 MiB.");
    const bytes = new Uint8Array(await file.arrayBuffer()), view = new DataView(bytes.buffer);
    const fields = new Map();
    let remaining = metadataLimit;
    function add(key, value) {
        remaining -= value.length;
        if (remaining < 0) throw Error("Image metadata is too large.");
        fields.set(key, value);
    }
    const webp = ascii(bytes.subarray(0,4)) === "RIFF" && ascii(bytes.subarray(8,12)) === "WEBP";
    const png = view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a;
    const jpeg = view.getUint16(0) === 0xffd8;
    if (!webp && !png && !jpeg) throw Error("Choose a PNG, JPEG or WebP image.");
    let at = jpeg ? 2 : png ? 8 : 12;
    let chunksLeft = 65536;
    while (at + 4 <= bytes.length) {
        if (--chunksLeft < 0) throw Error("Too many image segments.");
        if (jpeg) {
            const marker = view.getUint16(at);
            if (marker === 0xffda || marker === 0xffd9) break;
            const size = view.getUint16(at + 2);
            if (size < 2) throw Error("Invalid JPEG segment.");
            const data = bytes.subarray(at + 4, at + 2 + size);
            if (marker === 0xffe1 && ascii(data.subarray(0,4)) === "Exif") exifStrings(data, add);
            if (marker === 0xfffe && utf8(data).includes("Steps:")) add("parameters", utf8(data));
            at += size + 2;
            continue;
        }
        const key = at + (png ? 4 : 0);
        const type = ascii(bytes.subarray(key, key + 4));
        const length = view.getUint32(at + (png ? 0 : 4), webp);
        const data = bytes.subarray(at + 8, at + 8 + length);
        at += 8 + length + (png ? 4 : length % 2);
        if (type === "IEND") break;
        if (type === "EXIF" || type === "eXIf") exifStrings(data, add);
        if (!["tEXt", "zTXt", "iTXt"].includes(type)) continue;
        let p = data.indexOf(0) + 1;
        if (!p || p > 80) continue;
        const name = ascii(data.subarray(0, p - 1)).toLowerCase();
        if (!["promptenvy","parameters","prompt","workflow"].includes(name)) continue;
        const compressed = type === "zTXt" || (type === "iTXt" && data[p] === 1);
        if (type === "zTXt") p++;
        if (type === "iTXt") {
            p = data.indexOf(0, p + 2) + 1;
            p = data.indexOf(0, p) + 1;
        }
        let raw = data.subarray(p);
        if (compressed) {
            const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate"));
            const chunks = [];
            let total = 0;
            for await (const chunk of stream) {
                if ((total += chunk.length) > remaining) throw Error("Compressed metadata is too large.");
                chunks.push(chunk);
            }
            raw = new Uint8Array(await new Blob(chunks).arrayBuffer());
        }
        if (raw.length > remaining) throw Error("Image metadata is too large.");
        const text = utf8(raw);
        add(name, text.includes("\uFFFD") && type !== "iTXt" ? ascii(raw) : text);
    }
    return fields;
}

function imageChoices(fields) {
    const choices = [];
    function add(label, positive, negative) {
        if (typeof positive !== "string" && typeof negative !== "string") return;
        if (!positive && !negative) return;
        if (choices.length >= 256) return;
        choices.push({label, positive: typeof positive === "string" ? positive : null,
            negative: typeof negative === "string" ? negative : null});
    }
    function read(key) {
        try { return JSON.parse(fields.get(key)); } catch { return null; }
    }
    const record = read("promptenvy");
    const rows = Array.isArray(record?.tiles) ? record.tiles.slice(0,64) : [record];
    rows.forEach((row, i) => {
        if (!row) return;
        const title = rows.length > 1 ? "Tile " + (i+1) : "PromptEnvy";
        add(title + " · resolved", row.positive, row.negative);
        if (row.templates) add(title + " · templates", row.templates.positive, row.templates.negative);
    });
    const params = fields.get("parameters");
    if (params) {
        const text = params.replace(/\r/g, "").split(/^Steps:\s*\d+/im)[0];
        const [pos, neg] = text.split(/^Negative prompt:\s*/im);
        add("A1111", pos.trim(), neg?.trim() ?? "");
    }
    const graph = read("prompt") || {};
    const nodes = Object.entries(graph).slice(0, 2048);
    function trace(link, depth = 0) {
        if (!Array.isArray(link) || depth > 12) return;
        const node = graph[link[0]], input = node?.inputs;
        if (!input) return;
        if (node.class_type === "PromptEnvy") return input[link[1] === 1 ? "negative" : "positive"];
        if (typeof input.text === "string") return input.text;
        return trace(input.conditioning ?? input.text, depth + 1);
    }
    for (const [id, node] of nodes) {
        if (node?.class_type === "PromptEnvy") add("PromptEnvy node " + id, node.inputs?.positive, node.inputs?.negative);
        else if (node?.inputs?.positive && node.inputs.negative)
            add("ComfyUI · " + node.class_type + " " + id, trace(node.inputs.positive), trace(node.inputs.negative));
    }
    if (!choices.length) {
        for (const [id, node] of nodes) {
            if (node?.class_type === "CLIPTextEncode") add("CLIP " + id, node.inputs?.text);
        }
        const workflow = read("workflow");
        if (Array.isArray(workflow?.nodes)) for (const node of workflow.nodes.slice(0,2048)) {
            if (node?.type === "CLIPTextEncode") add(node.title || "CLIP " + node.id, node.widgets_values?.[0]);
            if (node?.type === "PromptEnvy") add("PromptEnvy " + node.id, ...[0,1].map(i => node.widgets_values?.[i]));
        }
    }
    return choices;
}

export function attachImageImport(editor, button, templates, drag) {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = "image/png,image/jpeg,image/webp,.jpg,.jpeg,.png,.webp";
    picker.onchange = () => open(picker.files[0]);
    button.onclick = () => { picker.value = ""; picker.click(); };
    for (const type of ["dragover","drop"]) editor.addEventListener(type, event => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.stopPropagation();
        if (type === "drop" && !button.disabled) open(event.dataTransfer.files[0]);
    }, true);

    async function open(file) {
        if (!file || editor.querySelector(".pe-image-import")) return;
        const panel = document.createElement("dialog");
        panel.className = "pe-editor pe-lists pe-image-import";
        panel.innerHTML = `<header><strong>Import image prompts</strong><button>Cancel</button></header>
            <p role="status">Reading metadata…</p><select aria-label="Prompt source" hidden></select>
            <label><input type="checkbox" disabled> Positive template</label><textarea readonly></textarea>
            <label><input type="checkbox" disabled> Negative template</label><textarea readonly></textarea>
            <footer><button disabled>Apply to templates</button></footer>`;
        editor.append(panel);
        panel.onclose = () => panel.remove();
        panel.querySelector("button").onclick = () => panel.close();
        panel.showModal();
        drag(panel);
        const status = panel.querySelector("p"), select = panel.querySelector("select");
        const apply = panel.querySelector("footer button");
        const checks = [...panel.querySelectorAll("input")], areas = panel.querySelectorAll("textarea");
        const keys = ["positive", "negative"];
        try {
            const choices = imageChoices(await imageFields(file));
            if (!choices.length) throw Error("No supported prompt metadata found. Try the original image before resizing or sharing.");
            status.textContent = file.name + " · Only checked templates will be replaced. Seeds stay unchanged.";
            choices.forEach((item,i) => select.add(new Option(item.label, i)));
            select.hidden = false;
            const update = () => apply.disabled = !checks.some(c => c.checked);
            select.onchange = () => {
                checks.forEach((check,i) => {
                    const value = choices[select.value][keys[i]];
                    areas[i].value = value ?? "";
                    check.disabled = value == null;
                    check.checked = !!value;
                    check.onchange = update;
                });
                update();
            };
            select.onchange();
            apply.onclick = () => {
                if (button.disabled) return;
                checks.forEach((check,i) => {
                    if (!check.checked) return;
                    const target = templates[keys[i]];
                    target.closest("details").open = true;
                    target.value = areas[i].value;
                    target.dispatchEvent(new Event("input", {bubbles:true}));
                });
                panel.close();
            };
        } catch (error) {
            status.textContent = error instanceof RangeError ? "Incomplete image metadata." : error.message;
        }
    }
}
