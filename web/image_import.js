import {savedAt} from "./save_notice.js";

// Read only metadata. Never pass the dropped workflow to the graph loader.
const metadataLimit = 4 * 1024 * 1024;
const ascii = bytes => new TextDecoder("latin1").decode(bytes);
const utf8 = bytes => new TextDecoder().decode(bytes);

function exifStrings(bytes, add) {
    let budget = metadataLimit;
    if (ascii(bytes.subarray(0, 4)) === "Exif") bytes = bytes.subarray(6);
    if (bytes.length < 8) return;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const little = view.getUint16(0) === 0x4949;
    const u16 = at => view.getUint16(at, little);
    const u32 = at => view.getUint32(at, little);
    if (u16(2) !== 42) return;
    function directory(offset, nested) {
        if (offset + 2 > bytes.length) return;
        const count = Math.min(512, u16(offset));
        let next = offset + 2 + 12 * count + 4;
        if (next > bytes.length + 4) return;
        for (let i = 0; i < count; i++) {
            const at = offset + 2 + i * 12, tag = u16(at), type = u16(at + 2);
            if (!nested && tag === 0x8769) directory(u32(at + 8), true);
            // Some encoders store contiguous, word-aligned values but write bad TIFF offsets.
            const size = u32(at + 4) * ([0,1,1,2,4,8,1,1,2,4,8,4,8][type] || 1);
            const predicted = next + next % 2;
            if (size > 4) next = predicted + size;
            if (type !== 2 && tag !== 0x9286) continue;
            if (size > metadataLimit) continue;
            const start = size <= 4 ? at + 8 : u32(at + 8);
            if ((budget -= size) < 0) throw Error("EXIF metadata is too large.");
            let raw = bytes.subarray(start, start + size);
            if (type === 2 && size > 4 && predicted + size <= bytes.length &&
                (raw.length !== size || raw.subarray(0,-1).includes(0))) {
                raw = bytes.subarray(predicted, predicted + size);
            }
            if (raw.length !== size) continue;
            let text;
            if (ascii(raw.subarray(0, 8)) === "UNICODE\0") {
                const data = raw.subarray(8);
                text = new TextDecoder("utf-16be").decode(data);
                if (!/Steps:\s*\d+|workflow:|prompt:|^\s*\{/i.test(text)) text = new TextDecoder("utf-16le").decode(data);
            } else text = utf8(raw).replace(/^ASCII\0{3}/, "");
            text = text.replace(/\0+$/, "");
            const match = /^(promptenvy|prompt|parameters|workflow):\s*/i.exec(text);
            if (match) add(match[1].toLowerCase(), text.slice(match[0].length));
            else if ([0x010e,0x010f,0x0110,0x8298,0x9286].includes(tag) && /^\s*[{"\[]/.test(text)) {
                const obj = metadataObject(text);
                if (obj?.workflow || obj?.prompt) {
                    for (const key of ["workflow","prompt"]) if (obj[key]) add(key, JSON.stringify(obj[key]));
                } else if (obj) add(tag === 0x0110 ? "prompt" : "workflow", text);
            }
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
        if (!["tEXt", "zTXt", "iTXt", "comf"].includes(type)) continue;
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

function metadataObject(value) {
    try {
        for (let i=0; i<3 && typeof value === "string"; i++)
            value = JSON.parse(value.replace(/\0+$/, "").trim());
        return value && typeof value === "object" ? value : null;
    } catch { return null; }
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
        return metadataObject(fields.get(key));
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

export function attachImageImport(editor, button, templates, drag, api) {
    let side = "positive";
    for (const [key, field] of Object.entries(templates)) field.addEventListener("focus", () => { side = key; });
    button.onclick = () => open();
    function acceptDrop(element, receive) {
        for (const type of ["dragover","drop"]) element.addEventListener(type, event => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.stopPropagation();
            if (type === "drop" && !button.disabled) receive(event.dataTransfer.files[0]);
        });
    }
    acceptDrop(editor, open);

    function open(file) {
        if (editor.querySelector(".pe-image-import")) return;
        const panel = document.createElement("dialog");
        panel.className = "pe-editor pe-lists pe-image-import";
        panel.innerHTML = `<style>
          dialog.pe-image-import[open] {width:min(820px,94vw);height:min(790px,92dvh);overflow:auto}
          .pe-image-import > * {flex-shrink:0}
          .pe-image-import .drop {border:1px dashed #8889;padding:12px;border-radius:8px;text-align:center}
          .pe-image-import img {max-height:180px;max-width:100%;margin:auto}
          .pe-image-import img:not([hidden]) {display:block;margin-bottom:8px}
          .pe-image-import textarea {width:100%;box-sizing:border-box;min-height:90px}
          .pe-image-import [data-workflow] textarea {height:260px;font:13px monospace;white-space:pre}
          dialog.pe-image-import > details {display:block;flex:none;min-height:0}
          dialog.pe-image-import > details:not([open]) > :not(summary) {display:none!important}
          dialog.pe-image-import > details > summary {display:list-item;cursor:pointer;padding:9px}
          dialog.pe-image-import > details > summary:focus-visible {outline:2px solid currentColor}
          .pe-image-import nav {display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0}
          .pe-image-import [hidden] {display:none!important}
        </style>
        <header><strong>Import image prompts</strong><button>Gallery</button><button>Close</button></header>
        <div class="drop"><img hidden alt="Selected image"><button>Choose image</button>
        <input hidden type="file" accept="image/png,image/jpeg,image/webp,.jpg,.jpeg,.png,.webp"> or drop a PNG, JPEG or WebP here</div>
        <p role="status">Imported images are cataloged in your ComfyUI profile.</p>
        <select aria-label="Prompt source" hidden></select>
        <details open><summary>Positive template</summary><label><input type="checkbox" disabled> Apply positive</label><textarea aria-label="Imported positive" readonly></textarea></details>
        <details open><summary>Negative template</summary><label><input type="checkbox" disabled> Apply negative</label><textarea aria-label="Imported negative" readonly></textarea></details>
        <footer><button disabled>Apply to templates</button></footer>
        <details data-workflow hidden><summary>Embedded workflow · JSON</summary>
          <textarea readonly aria-label="Embedded workflow JSON" spellcheck="false"></textarea>
          <nav>Target <select aria-label="Target template"><option value="positive">Positive</option><option value="negative">Negative</option></select>
          <small>Select text in the JSON above.</small></nav>
          <nav><button>Insert selection at cursor</button><button>Replace prompt with selected text</button>
          <button>Append prompt with selected text</button></nav>
        </details>`;
        editor.append(panel);
        const picker = panel.querySelector('[type=file]'), image = panel.querySelector("img");
        const status = panel.querySelector("p"), select = panel.querySelector("select");
        const apply = panel.querySelector("footer button");
        const checks = [...panel.querySelectorAll("[type=checkbox]")], areas = panel.querySelectorAll("textarea");
        const details = panel.querySelector("[data-workflow]"), json = areas[2], target = details.querySelector("select");
        const keys = ["positive", "negative"];
        target.value = side;
        let url, revision = 0;
        panel.onclose = () => { revision++; if (url) URL.revokeObjectURL(url); panel.remove(); };
        const [gallery, close] = panel.querySelectorAll("header button");
        close.onclick = () => panel.close();
        gallery.onclick = () => openImportGallery(panel, api, drag);
        panel.querySelector(".drop button").onclick = () => { picker.value = ""; picker.click(); };
        picker.onchange = () => read(picker.files[0]);
        acceptDrop(panel, read);
        panel.showModal();
        drag(panel);

        function commit(field, value, start = 0, end = field.value.length) {
            field.closest("details").open = true;
            field.setRangeText(value, start, end, "end");
            field.dispatchEvent(new Event("input", {bubbles:true}));
        }
        apply.onclick = () => {
            if (button.disabled) return;
            checks.forEach((check,i) => { if (check.checked) commit(templates[keys[i]], areas[i].value); });
            panel.close();
        };
        details.querySelectorAll("button").forEach((action,i) => {
            action.onclick = () => {
                const selected = json.value.slice(json.selectionStart,json.selectionEnd);
                if (!selected || button.disabled) { json.focus(); return; }
                const field = templates[target.value];
                if (i === 0) commit(field,selected,field.selectionStart,field.selectionEnd);
                if (i === 1) commit(field,selected);
                if (i === 2) commit(field, (field.value && !/\s$/.test(field.value) ? " " : "") + selected,field.value.length);
                panel.close();
                field.focus();
            };
        });

        async function read(file) {
            if (!file) return;
            const current = ++revision;
            if (url) URL.revokeObjectURL(url);
            image.hidden = select.hidden = details.hidden = apply.disabled = true;
            details.open = false;
            select.replaceChildren();
            checks.forEach(check => { check.checked = false; check.disabled = true; });
            areas.forEach(area => area.value = "");
            status.textContent = "Reading metadata…";
            try {
                const fields = await imageFields(file);
                if (revision !== current) return;
                url = URL.createObjectURL(file);
                image.src = url;
                image.hidden = false;
                const documents = {};
                for (const key of ["workflow", "prompt"]) {
                    const data = metadataObject(fields.get(key));
                    if (data) documents[key] = data;
                }
                if (Object.keys(documents).length) {
                    json.value = JSON.stringify(documents.prompt && documents.workflow ? documents :
                        documents.workflow ?? documents.prompt,null,2);
                    details.hidden = false;
                }
                const choices = imageChoices(fields);
                const upload = new FormData();
                upload.append("image", file);
                upload.append("metadata", JSON.stringify({fields:Object.fromEntries(fields), documents, choices}));
                void archive(upload, current);
                if (!choices.length) {
                    status.textContent = details.hidden ? "No supported prompt metadata found. Try the original image." :
                        "No recognized prompts. Expand Embedded workflow to select text.";
                    return;
                }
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
            } catch (error) {
                if (current === revision) status.textContent = error instanceof RangeError ? "Incomplete image metadata." : error.message;
            }
        }
        async function archive(upload, current) {
            try {
                const response = await api.fetchApi("/promptenvy/image-archive", {method:"POST", body:upload});
                const result = await response.json();
                if (!response.ok) throw Error(result.error || "Image archive unavailable.");
                if (current === revision) savedAt(response);
            } catch (error) {
                if (current === revision) status.textContent += " Archive save failed. " + error.message;
            }
        }
        if (file) read(file);
    }
}

function openImportGallery(parent, api, drag) {
    const panel = document.createElement("dialog");
    panel.className = "pe-editor pe-lists pe-image-import";
    panel.innerHTML = `<header><strong>Imported images</strong><button>Close</button></header>
        <form><input type="search" maxlength="256" aria-label="Search imported images" placeholder="Filename, hash, or metadata">
        <button>Search</button></form><p role="status"></p>
        <section style="display:grid;grid-template-columns:repeat(auto-fill,minmax(145px,1fr));gap:12px"></section>
        <nav><button>Previous</button><button>Next</button></nav>`;
    parent.append(panel);
    const [close, , previous, next] = panel.querySelectorAll("button");
    const form = panel.querySelector("form"), search = form.querySelector("input");
    const status = panel.querySelector("p"), grid = panel.querySelector("section");
    let page = 0, revision = 0, query = "";
    close.onclick = () => panel.close();
    panel.onclose = () => { revision++; panel.remove(); };
    form.onsubmit = event => {
        event.preventDefault();
        query = search.value.trim();
        page = 0;
        void load();
    };
    previous.onclick = () => { page--; void load(); };
    next.onclick = () => { page++; void load(); };
    async function load() {
        const current = ++revision;
        previous.disabled = next.disabled = true;
        status.textContent = "Loading images…";
        try {
            const response = await api.fetchApi("/promptenvy/image-archive?" + new URLSearchParams({q:query,page}));
            const data = await response.json();
            if (current !== revision) return;
            if (!response.ok) throw Error(data.error || "Could not load images.");
            grid.replaceChildren();
            for (const item of data.items) {
                const link = document.createElement("a"), image = new Image();
                link.href = api.apiURL("/promptenvy/image-archive?" + new URLSearchParams({digest:item.digest}));
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                image.src = link.href;
                image.alt = item.name;
                image.loading = "lazy";
                link.title = item.width + " × " + item.height + " · " + item.created + " · " + item.digest;
                link.style.overflowWrap = "anywhere";
                link.append(image, item.name);
                grid.append(link);
            }
            status.textContent = data.items.length ? "Page " + (page + 1) : "No matching imported images.";
            previous.disabled = !page;
            next.disabled = !data.more;
        } catch (error) {
            if (current === revision) {
                status.textContent = error.message;
                previous.disabled = !page;
            }
        }
    }
    panel.showModal();
    drag(panel);
    void load();
}
