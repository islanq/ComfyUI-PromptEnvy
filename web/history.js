import { savedAt, downloadFile } from "./save_notice.js";
import { envyWarn } from "./console.js";
import { rankContext } from "./recommendations.js";
const recordId = "PromptEnvy.History.Record";
const weightId = "PromptEnvy.History.Learning";
let recent = [];
let personalIndexes = new WeakMap();
window.addEventListener("promptenvy-history-changed", () => { personalIndexes = new WeakMap(); });

export function personalIndex(node, side) {
    return personalIndexes.get(node)?.[side];
}

export function personalControls(panel, node, side, api, reopen) {
    const lab = personalIndex(node, side);
    const bar = document.createElement("details");
    bar.style.cssText = "flex:none;max-height:45%;overflow:auto";
    bar.innerHTML = `<summary style="cursor:pointer"></summary>
        <p>Use up to 500 recent eligible runs across models on this server. Only this side and node, until reload. Retrain after new runs.</p>
        <button>Train personal</button> <button>Forget personal</button>
        <p role="status"></p>`;
    bar.querySelector("summary").textContent = lab
        ? "Personal · " + lab.documents + " tag sets · " + lab.boosted + " boosted · " +
            (lab.trained ? lab.trained.dimensions + " dimensions" : "Statistics only")
        : "Personal · Train from history";
    const [train, forget] = bar.querySelectorAll("button");
    const status = bar.querySelector('[role="status"]');
    status.textContent = lab?.fallback || "";
    forget.hidden = !lab;
    forget.onclick = () => {
        delete personalIndexes.get(node)?.[side];
        reopen();
    };
    train.onclick = async () => {
        const indexes = personalIndexes;
        train.disabled = forget.disabled = true;
        status.textContent = "Analyzing " + side + " prompts locally…";
        try {
            const result = await request(api, "POST", {action:"personal_train", side});
            if (!panel.open) return;
            if (indexes !== personalIndexes) throw Error("History changed. Train again.");
            indexes.set(node, {...indexes.get(node), [side]:result});
            reopen();
        } catch (error) {
            status.textContent = error.message;
        } finally {
            train.disabled = forget.disabled = false;
        }
    };
    panel.querySelector("header").after(bar);
}
let revision = 0;

async function request(api, method, data = {}) {
    const reading = method === "GET";
    const url = "/promptenvy/history" + (reading ? "?" + new URLSearchParams(data) : "");
    const response = await api.fetchApi(url, reading ? {} : {
        method, headers: {"Content-Type": "application/json"}, body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "History request failed");
    if (method === "PATCH" || ["import", "personal_train"].includes(data.action) ||
        (data.action === "wording" && ["save", "import"].includes(data.operation)) ||
        (data.action === "preference" && data.winner !== undefined)) savedAt(response);
    if (method === "DELETE" || method === "PATCH" || data.action === "import" ||
        (data.action === "preference" && data.winner !== undefined))
        window.dispatchEvent(new Event("promptenvy-history-changed"));
    return result;
}

async function refreshLearning(app, api, warn) {
    const current = ++revision;
    recent = [];
    if (!Number(app.ui.settings.getSettingValue(weightId))) return;
    try {
        const {entries} = await request(api, "GET");
        if (current !== revision) return;
        recent = entries.filter(e => !e.rating || e.rating >= 3).map(entry => {
            const row = {models: entry.context?.models || [],
                boost: 1 + Number(!!entry.preferred) + Number(!!entry.favorite) + Number(entry.rating >= 4)};
            for (const side of ["positive", "negative"]) {
                row[side] = new Set(entry[side].toLowerCase().replaceAll("_", " ")
                    .split(/[,\n]/).map(s => s.trim())
                    .filter(s => /^[\p{L}\p{N}][\p{L}\p{N} '-]{1,47}$/u.test(s)).slice(0, 64));
            }
            return row;
        });
    } catch {
        warn("Could not load history for suggestions.");
    }
}

export function learned(app, side, used, add, upstream = new Set(), context = {}) {
    const weight = Number(app.ui.settings.getSettingValue(weightId)) / 100;
    if (!weight) return [];
    const rows = rankContext(recent, side, used, upstream, context);
    for (const row of rows) add(row.tag, weight * row.score, row);
    return rows;
}

const pendingWrites = new Map();

function historyImageUrl(api, {filename, subfolder, type, archive}) {
    if (archive) return api.apiURL("/promptenvy/image-archive?" + new URLSearchParams({history:"1", digest:archive}));
    return api.apiURL("/view?" + new URLSearchParams({filename, subfolder, type:type || "output"}));
}

export function runContext(graph, outputs, source) {
    const parents = new Map(), children = new Map();
    for (const [id, node] of Object.entries(graph)) {
        const inputs = Object.values(node.inputs || {}).filter(v =>
            Array.isArray(v) && v.length === 2 && Number.isInteger(v[1]) && Object.hasOwn(graph, v[0]));
        parents.set(id, inputs.map(v => String(v[0])));
        for (const [parent] of inputs) {
            const key = String(parent);
            if (!children.has(key)) children.set(key, []);
            children.get(key).push(id);
        }
    }
    function walk(edges, start) {
        const seen = new Set(start);
        for (const id of seen) for (const next of edges.get(id) || []) seen.add(next);
        return seen;
    }
    const models = new Set(), loras = new Set(), clips = new Set();
    const clipNodes = new Set();
    function followClip(inputs) {
        for (const [key, link] of Object.entries(inputs)) {
            if (/^clip(?:_?\d+)?$/i.test(key) && Array.isArray(link) && Object.hasOwn(graph, link[0]))
                clipNodes.add(String(link[0]));
        }
    }
    // Director clients are linked by name, so their encoder branches have no wire to the director.
    const roots = [source];
    const director = graph[source]?.inputs;
    if (director?.broadcast === true) {
        for (const [id, node] of Object.entries(graph)) {
            if (node.class_type === "EnvyousClient" && node.inputs?.mode === "Envyous Client" &&
                String(node.inputs.director ?? "Main").trim() === String(director.director ?? "Main").trim())
                roots.push(id);
        }
    }
    const downstream = walk(children, roots);
    const images = [];
    const inputLoaders = new Set(["LoadImage", "LoadImageMask", "LoadImageOutput", "EnvyLoadImageURL"]);
    function referenceOnly(id, visiting = new Set()) {
        const node = graph[id];
        if (!node || visiting.has(id)) return false;
        if (inputLoaders.has(node.class_type)) return true;
        const links = Object.entries(node.inputs || {}).filter(([, value]) =>
            Array.isArray(value) && value.length === 2 && Object.hasOwn(graph, value[0]));
        if (links.some(([name]) => /latent|samples/i.test(name))) return false;
        const images = links.filter(([name]) => /^(?:images?|pixels)(?:_?\d+)?$/i.test(name));
        const next = new Set([...visiting, id]);
        return images.length > 0 && images.every(([, [parent]]) => referenceOnly(String(parent), next));
    }
    for (const id of downstream) {
        if (!outputs[id]?.images?.length || referenceOnly(id)) continue;
        for (const image of outputs[id]?.images || []) {
            if (["output", "temp"].includes(image?.type) && typeof image.filename === "string" && images.length < 64)
                images.push({filename:image.filename, subfolder:image.subfolder || "", type:image.type});
        }
    }
    for (const id of walk(children, roots)) followClip(graph[id]?.inputs || {});
    // An adapter can carry a CLIP from a loader upstream of the prompt.
    for (const id of roots) {
        const seen = new Set();
        let adapter = graph[id]?.inputs?.adapter;
        while (Array.isArray(adapter) && !seen.has(adapter[0])) {
            seen.add(adapter[0]);
            const inputs = graph[adapter[0]]?.inputs;
            if (!inputs) break;
            if (inputs.clip) {
                followClip(inputs);
                break;
            }
            adapter = inputs.adapter;
        }
    }
    for (const id of clipNodes) {
        const inputs = graph[id].inputs || {};
        followClip(inputs);
        for (const [key, value] of Object.entries(inputs)) {
            if (typeof value !== "string" || !value.trim() || value.length > 1000) continue;
            if (/^(clip_name|text_encoder_name)_?\d*$/i.test(key)) clips.add(value);
            if (key === "ckpt_name") clips.add("Embedded · " + value);
        }
    }
    for (const id of walk(parents, downstream)) {
        const inputs = graph[id]?.inputs || {};
        if (["PromptEnvyApplyLoRAs", "EnvyAdaptationLoader"].includes(graph[id]?.class_type)) {
            for (const name of outputs[id]?.promptenvy_applied || []) {
                if (typeof name === "string" && name.length <= 1024) loras.add(name);
            }
        }
        for (const key of ["ckpt_name", "unet_name", "lora_name"]) {
            const value = inputs[key];
            if (typeof value === "string" && value.trim())
                (key === "lora_name" ? loras : models).add(value);
        }
    }
    return {clips:[...clips].slice(0,64), models:[...models].slice(0,64), loras:[...loras].slice(0,64), images};
}

function queuedDirector(job, source) {
    const graph = job.prompt[2];
    const fields = graph[source]?.inputs;
    if (fields?.broadcast !== true) return;
    const director = (fields.director ?? "Main").trim();
    const settings = JSON.parse(fields.variables || "[]");
    const clients = [];
    for (const node of Object.values(graph)) {
        const input = node.inputs;
        if (node.class_type !== "EnvyousClient" || input?.mode !== "Envyous Client" ||
            (input.director ?? "Main").trim() !== director) continue;
        const result = JSON.parse(input.snapshot);
        if (result.error) throw new Error("Unresolved client " + input.name);
        clients.push({name:input.name, template:input.template, family:input.family ?? "",
            seed_mode:input.seed_mode, seed_value:input.seed_value, seed:result.seed, resolved:result.text});
    }
    const snapshot = {version:1, director, clients, family:settings.family ?? "",
        definitions:settings.definitions ?? (Array.isArray(settings) ? settings : []),
        values:settings.values ?? {}, mappings:settings.mappings ?? []};
    const saved = job.prompt[3]?.extra_pnginfo?.workflow?.nodes?.find(n => String(n.id) === source)
        ?.properties?.promptEnvyOriginal;
    if (fields.locked && saved) snapshot.original = {positive:saved.positive, negative:saved.negative};
    return snapshot;
}

function restoreDirector(node, entry, apply, pinValues) {
    const saved = entry.context.snapshot;
    const field = (target, key) => target.widgets?.find(w => w.name === key);
    const group = target => String(field(target, "director")?.value ?? "Main").trim();
    const active = (node.graph?._nodes || []).filter(n => ![2,4].includes(n.mode) &&
        ["PromptEnvy", "EnvyousClient"].includes(n.comfyClass) && group(n) === saved.director);
    if (!active.includes(node) || active.some(n => n !== node && n.comfyClass === "PromptEnvy" &&
        field(n,"broadcast")?.value)) throw new Error("Open this snapshot on the sole active director for " + saved.director);
    const clients = active.filter(n => n.comfyClass === "EnvyousClient" && field(n,"mode")?.value === "Envyous Client");
    const edits = [];
    function stage(target, key, value) {
        const widget = field(target, key);
        if (!widget || target.inputs?.some(input => input.name === key && input.link != null))
            throw new Error("Missing or wired widget · " + key + ". Nothing restored.");
        edits.push({target, widget, value});
    }
    for (const item of saved.clients) {
        const matches = clients.filter(n => String(field(n,"name")?.value).trim() === item.name);
        if (matches.length !== 1) throw new Error("Expected one active client named " + item.name + ". Nothing restored.");
        for (const key of ["template","family","seed_mode","seed_value"]) stage(matches[0], key, item[key]);
    }
    for (const key of ["positive","negative","seed","locked","cleanup","broadcast"])
        if (!field(node,key) || node.inputs?.some(i => i.name === key && i.link != null))
            throw new Error("Missing or wired director widget · " + key + ". Nothing restored.");
    if (!confirm("Restore " + saved.director + " at seed " + entry.seed + "? This replaces the main prompts, variables, LoRA mappings and " +
        saved.clients.length + " matching clients. Other nodes and model loaders stay unchanged.")) return false;
    const original = {positive:entry.templates.positive, negative:entry.templates.negative,
        cleanup:entry.cleanup, recipe:entry.recipe || "", seed:entry.seed, locked:false, ...saved.original};
    const main = entry.locked ? {...original, positive:entry.positive, negative:entry.negative, locked:true} : original;
    node.graph.beforeChange?.();
    try {
        for (const {target,widget,value} of edits) {
            widget.value = value;
            widget.callback?.(value, null, target);
            target.setDirtyCanvas(true,true);
        }
        node.properties.promptEnvyVariables = structuredClone(saved.definitions);
        if (pinValues) for (const item of node.properties.promptEnvyVariables)
            item.locked = saved.values[item.name];
        node.properties.promptEnvyMappings = structuredClone(saved.mappings);
        node.properties.promptEnvyFamily = saved.family;
        delete node.properties.promptEnvyAssignments;
        apply(node, {...main,broadcast:true}, entry.locked ? original : undefined, false);
    } finally { node.graph.afterChange?.(); }
    return true;
}

function snapshotPanel(node, entry, apply, dialog, status) {
    const saved = entry.context.snapshot;
    const panel = document.createElement("details");
    const title = document.createElement("summary");
    title.textContent = "Director · " + saved.director + " · " + saved.clients.length + " clients · " +
        saved.definitions.length + " variables · " + saved.mappings.length + " mappings";
    panel.append(title);
    const info = document.createElement("p");
    info.textContent = [
        ...saved.definitions.map(v => v.name + (Object.hasOwn(v,"locked") ? " (locked)" : "") + " · " + saved.values[v.name]),
        ...saved.clients.map(c => c.name + " · " + c.seed_mode + " " + c.seed + " · " +
            (c.family || saved.family || "Default") + " · " + c.resolved),
        ...saved.mappings.map(m => m.name + " · " + m.family + " · " + (m.disabled ? "Disabled" : m.path + " × " + m.weight))
    ].join("\n");
    const pin = document.createElement("label");
    pin.innerHTML = '<input type="checkbox"> Lock all recorded variable values ';
    pin.hidden = !saved.definitions.length;
    pin.oninput = event => event.stopPropagation();
    const restore = document.createElement("button");
    restore.textContent = "Restore snapshot";
    restore.onclick = () => {
        try { if (restoreDirector(node, entry, apply, pin.firstChild.checked)) dialog.close(); }
        catch (error) { status.textContent = error.message; dialog.scrollTop = 0; }
    };
    panel.append(info, pin, restore);
    return panel;
}

function trackJobs(app, api, warn) {
    const jobs = new Map();
    const enabled = () => app.ui.settings.getSettingValue(recordId);
    api.addEventListener("executed", ({detail}) => {
        const runs = detail.output?.promptenvy_run;
        if (!enabled() || !detail.prompt_id || !Array.isArray(runs)) return;
        if (!jobs.has(detail.prompt_id)) jobs.set(detail.prompt_id, new Set());
        for (const run of runs) jobs.get(detail.prompt_id).add(run);
        if (jobs.size > 100) jobs.delete(jobs.keys().next().value);
    });
    for (const event of ["execution_error", "execution_interrupted"])
        api.addEventListener(event, ({detail}) => jobs.delete(detail.prompt_id));
    api.addEventListener("execution_success", async ({detail}) => {
        const id = detail.prompt_id, runs = jobs.get(id);
        jobs.delete(id);
        if (!runs || !enabled()) return;
        try {
            // ComfyUI emits success just before publishing the queue's history record.
            for (const delay of [150, 500, 1500]) {
                await new Promise(resolve => setTimeout(resolve, delay));
                if (!enabled()) return;
                const response = await api.fetchApi("/history/" + encodeURIComponent(id));
                if (!response.ok) continue;
                const job = (await response.json())[id];
                if (!job?.prompt?.[2] || !job.outputs) continue;
                for (const [node, output] of Object.entries(job.outputs)) {
                    for (const run of output.promptenvy_run || []) {
                        if (!runs.has(run)) continue;
                        await pendingWrites.get(run);
                        if (!enabled()) return;
                        const context = runContext(job.prompt[2], job.outputs, node);
                        try {
                            context.snapshot = queuedDirector(job, node);
                            await request(api, "POST", {action:"context", run, context});
                        } catch (error) {
                            delete context.snapshot;
                            await request(api, "POST", {action:"context", run, context});
                            warn("Director snapshot unavailable. " + error.message);
                        }
                    }
                }
                await refreshLearning(app, api, warn);
                return;
            }
        } catch (error) { envyWarn("history", error); }
        warn("Could not attach generation details to prompt history.");
    });
}

export function setupHistory(app, api, warn, announceSetting) {
    trackJobs(app, api, warn);
    app.ui.settings.addSetting({
        onChange:enabled => announceSetting?.(recordId, "Record executed prompts", enabled),
        id: recordId, type: "boolean", defaultValue: false, name: "Record executed prompts",
        tooltip: "Save prompt pairs to SQLite on this ComfyUI server when this browser receives results.",
    });
    app.ui.settings.addSetting({
        id:"PromptEnvy.History.Personal", type:"slider", defaultValue:50, name:"Personal training influence",
        attrs:{min:0, max:100, step:5}, tooltip:"Influence of manually trained personal indexes. Zero mutes them.",
    });
    app.ui.settings.addSetting({
        id: weightId, type: "slider", defaultValue: 0, name: "History influence",
        attrs: {min: 0, max: 100, step: 5},
        tooltip: "Boost tags from the last 20 recorded prompts. Zero disables history learning.",
        onChange: () => queueMicrotask(() => refreshLearning(app, api, warn)),
    });
    refreshLearning(app, api, warn);
}

export function attachHistory(node, app, api, apply, enableDragging) {
    const warn = detail => {
        envyWarn(detail);
        app.extensionManager?.toast?.add({severity: "warn", summary: "PromptEnvy", detail, life: 7000});
    };
    const previous = node.onExecuted;
    node.onExecuted = function(message, ...args) {
        previous?.call(this, message, ...args);
        if (!app.ui.settings.getSettingValue(recordId)) return;
        for (const [i, json] of (message?.promptenvy ?? []).entries()) {
            const item = JSON.parse(json);
            if (message.promptenvy_picks?.[i]) item.picks = message.promptenvy_picks[i];
            item.run = message.promptenvy_run[i];
            const saved = node.properties.promptEnvyOriginal;
            if (item.locked && saved) {
                item.templates = {positive: saved.positive, negative: saved.negative};
            }
            const write = request(api, "POST", item);
            pendingWrites.set(item.run, write);
            write.then(() => refreshLearning(app, api, warn))
                .catch(() => warn("Could not save prompt history."))
                .finally(() => {
                    if (pendingWrites.get(item.run) === write) pendingWrites.delete(item.run);
                });
        }
    };
    node.addWidget("button", "Prompt history", null, () => {
        const dialog = document.createElement("dialog");
        dialog.className = "pe-history";
        dialog.innerHTML = `
        <style>
        dialog.pe-history {position:fixed!important;inset:0!important;margin:auto!important;transform:none!important;
            resize:both!important;min-width:min(360px,94vw);min-height:min(300px,85dvh);
            width:min(740px,92vw);height:fit-content;max-width:96vw;max-height:94dvh;overflow:auto;box-sizing:border-box;
            background:var(--comfy-menu-bg,#222);color:var(--input-text,#eee);border:1px solid #8886;
            font:14px/1.5 system-ui;padding:20px;border-radius:14px}
        .pe-history .pe-history-bar {position:sticky;top:-20px;z-index:2;background:var(--comfy-menu-bg,#222);
            margin:-20px -20px 0;padding:20px 20px 12px;border-bottom:1px solid #8885;
            max-height:55%;overflow:auto;box-sizing:border-box}
        .pe-history header,.pe-history form,.pe-history footer,.pe-history .controls {
            display:flex;align-items:center;gap:8px;flex-wrap:wrap}
        .pe-history header {cursor:grab;touch-action:none;user-select:none;margin-bottom:14px}
        .pe-history strong {margin-right:auto;font-size:18px}
        .pe-history :is(input,select,button) {background:var(--comfy-input-bg,#333);color:inherit;
            border:1px solid #8887;border-radius:6px;padding:7px}
        .pe-history input:not([type=checkbox]) {flex:1;min-width:100px}
        .pe-history button {cursor:pointer}
        .pe-history button:disabled {opacity:.45}
        .pe-history button[aria-pressed=true] {opacity:1;background:#286848;color:white}
        .pe-history aside {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
        @media(max-width:560px) {.pe-history aside {grid-template-columns:1fr}}
        .pe-history .pe-output {margin:10px 0;max-width:100%;overflow-wrap:anywhere}
        .pe-history article .pe-output {width:190px}
        .pe-history .pe-output a,.pe-history aside .pe-output:not(:has(a)) {display:grid;grid-template: minmax(0,1fr) / minmax(0,1fr);place-items:center;
            height:130px;background:#8881;border:1px solid #8884;border-radius:8px;color:inherit;overflow:hidden}
        .pe-history aside .pe-output a,.pe-history aside .pe-output:not(:has(a)) {height:min(32vh,300px)}
        .pe-history .pe-output img {width:100%;height:100%;object-fit:contain;min-height:0;min-width:0}
        .pe-history figcaption {display:flex;align-items:center;gap:6px;margin-top:5px;font-size:12px}
        .pe-history figcaption span {flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .pe-history figcaption button {padding:1px 9px;font-size:18px}
        .pe-history aside > div {border:1px solid #8887;border-radius:8px;padding:10px}
        .pe-history article {border-top:1px solid #8886;padding:14px 0}
        .pe-history p {white-space:pre-wrap;overflow-wrap:anywhere;max-height:120px;overflow:auto;margin:8px 0}
        .pe-history .controls {margin-top:10px}
        </style>
        <div class="pe-history-bar"><header><strong>Prompt history</strong><button>Close</button></header>
        <form><input type="search" placeholder="Search prompts or tags" aria-label="Search history">
        <label><input type="checkbox"> Favorites only</label><button>Search</button></form>
        <div class="controls"><button>Import file</button><button>Export all JSON</button><button data-dashboard>Dashboard</button>
            <input type="file" hidden accept=".json,.jsonl,.csv,.txt,.md"></div></div>
        <p role="status"></p><aside></aside><main></main><footer><button>Previous</button><button>Next</button></footer>`;
        const status = dialog.querySelector("p");
        const main = dialog.querySelector("main");
        const [search, favorites] = dialog.querySelectorAll("form input");
        const [back, next] = dialog.querySelectorAll("footer button");
        let offset = 0, version = 0;
        async function load(start = 0) {
            const ticket = ++version;
            status.textContent = "Loading…";
            try {
                const data = await request(api, "GET", {q: search.value, favorites: +favorites.checked, offset: start});
                if (ticket !== version) return;
                if (!data.entries.length && start) return load(start - 20);
                offset = start;
                main.replaceChildren(...data.entries.map(card));
                status.textContent = data.entries.length ? "Page " + (1 + start / 20) : "No matching prompts.";
                if (!app.ui.settings.getSettingValue(recordId))
                    status.textContent += " Recording is off. Enable it in Settings → PromptEnvy → History.";
                back.disabled = !offset;
                next.disabled = !data.more;
                dialog.scrollTop = 0;
            } catch (error) { status.textContent = "History unavailable. " + error.message; }
        }
        const positions = new Map();
        function gallery(entry) {
            const images = entry.context?.images || [];
            const figure = document.createElement("figure");
            figure.className = "pe-output";
            if (!images.length) {
                figure.textContent = "No saved image";
                return figure;
            }
            figure.innerHTML = `<a target="_blank" rel="noopener noreferrer"></a>
                <figcaption><button aria-label="Previous image">‹</button>
                <span aria-live="polite"></span><button aria-label="Next image">›</button></figcaption>`;
            const link = figure.querySelector("a");
            const [prev, next] = figure.querySelectorAll("button");
            prev.hidden = next.hidden = images.length === 1;
            let index = positions.get(entry.id) || 0;
            function show(i) {
                index = (i + images.length) % images.length;
                const {filename} = images[index];
                link.href = historyImageUrl(api, images[index]);
                link.title = "Open original · " + filename;
                const img = new Image();
                img.alt = filename;
                img.loading = "lazy";
                img.decoding = "async";
                img.onerror = () => img.replaceWith("Preview unavailable");
                link.replaceChildren(img);
                img.src = link.href;
                figure.querySelector("span").textContent =
                    (images.length > 1 ? (index + 1) + "/" + images.length + " · " : "") + filename;
            }
            function move(delta) {
                show(index + delta);
                positions.set(entry.id, index);
                for (const other of dialog.querySelectorAll(".pe-output")) {
                    if (other !== figure && other.dataset.entry === String(entry.id)) other.showImage(index);
                }
            }
            figure.dataset.entry = entry.id;
            figure.showImage = show;
            prev.onclick = () => move(-1);
            next.onclick = () => move(1);
            show(index);
            return figure;
        }
        const comparison = new Map();
        function ballot(panel, [a,b]) {
            if (!b) return;
            const bar = document.createElement("section");
            bar.className = "controls";
            bar.style.gridColumn = "1 / -1";
            panel.append(bar);
            if (a.seed !== b.seed) {
                bar.textContent = "Different seeds. Choose matching seeds to record a preference.";
                return;
            }
            bar.innerHTML = `<button>Prefer A</button><button>Prefer B</button>
                <button>Clear preference</button><span role="status"></span>`;
            const buttons = [...bar.querySelectorAll("button")];
            const status = bar.querySelector("span");
            async function vote(winner) {
                buttons.forEach(button => button.disabled = true);
                try {
                    const result = await request(api, "POST", {
                        action:"preference", pair:[a.run,b.run], winner,
                    });
                    if (winner !== undefined) refreshLearning(app, api, warn);
                    const choice = result.winner;
                    status.textContent = choice ? "Preferred prompt · " + (choice === a.run ? "A" : "B")
                        : "No preference";
                    for (const [i, item] of [a,b].entries()) {
                        buttons[i].setAttribute("aria-pressed", String(choice === item.run));
                        buttons[i].disabled = choice === item.run;
                    }
                    buttons[2].disabled = !choice;
                } catch {
                    status.textContent = "Preference unavailable. Reopen history and try again.";
                }
            }
            buttons[0].onclick = () => vote(a.run);
            buttons[1].onclick = () => vote(b.run);
            buttons[2].onclick = () => vote(null);
            vote();
        }
        function compare(entry) {
            if (comparison.has(entry.id)) comparison.delete(entry.id);
            else {
                if (comparison.size === 2) comparison.delete(comparison.keys().next().value);
                comparison.set(entry.id, entry);
            }
            const panel = dialog.querySelector("aside");
            panel.replaceChildren();
            for (const item of comparison.values()) {
                const column = document.createElement("div");
                column.innerHTML = "<b></b><p></p><p></p><button>Remove from comparison</button>";
                column.querySelector("b").textContent = (panel.childElementCount ? "B" : "A") + " · Seed " + item.seed;
                const [positive, negative] = column.querySelectorAll("p");
                positive.textContent = "Positive · " + item.positive;
                negative.textContent = "Negative · " + item.negative;
                column.querySelector("button").onclick = () => compare(item);
                positive.before(gallery(item));
                panel.append(column);
            }
            ballot(panel, [...comparison.values()]);
            dialog.scrollTop = 0;
        }
        function card(entry) {
            const el = document.createElement("article");
            el.innerHTML = `<small></small><p></p><p></p>
                <div class="controls"><label><input type="checkbox"> Favorite</label>
                <select aria-label="Rating"><option value="0">Unrated</option></select>
                <input aria-label="Tags" maxlength="512" placeholder="Tags"><button>Save</button></div>
                <div class="controls"><button>Use exact text</button><button>Use templates</button>
                <button>Reroll</button><button>Compare</button><button>Delete</button></div>`;
            el.querySelector("small").textContent = new Date(entry.created.replace(" ", "T") + "Z").toLocaleString()
                + " · Seed " + entry.seed;
            const [pos, neg] = el.querySelectorAll("p");
            pos.textContent = "Positive · " + entry.positive;
            neg.textContent = "Negative · " + entry.negative;
            if (entry.context) {
                const {models, loras, clips = []} = entry.context;
                const details = document.createElement("div");
                details.style.overflowWrap = "anywhere";
                if (clips.length) details.append("CLIP · " + clips.join(", "), document.createElement("br"));
                if (models.length) details.append("Models · " + models.join(", "), document.createElement("br"));
                if (loras.length) details.append("LoRAs · " + loras.join(", "), document.createElement("br"));
                neg.after(details);
            }
            const [fav, tags] = el.querySelectorAll("input");
            fav.checked = !!entry.favorite;
            tags.value = entry.tags;
            const rating = el.querySelector("select");
            for (let i = 1; i <= 5; i++) rating.add(new Option("★".repeat(i), i));
            rating.value = entry.rating;
            const [save, exact, templates, reroll, compareButton, remove] = el.querySelectorAll("button");
            async function update(method) {
                try {
                    await request(api, method, {id: entry.id, run: entry.run, favorite: fav.checked, rating: +rating.value, tags: tags.value});
                    refreshLearning(app, api, warn);
                    if (method === "DELETE" && comparison.has(entry.id)) compare(entry);
                    if (method === "DELETE" || favorites.checked && !fav.checked) await load(offset);
                    else save.textContent = "Saved";
                } catch { warn("Could not update history."); }
            }
            el.oninput = () => { save.textContent = "Save"; };
            compareButton.onclick = () => compare(entry);
            save.onclick = () => update("PATCH");
            remove.onclick = () => { if (confirm("Delete this prompt pair from history?")) update("DELETE"); };
            const original = {...entry.templates, recipe: entry.recipe || "", seed: entry.seed, cleanup: entry.cleanup, locked: false};
            function restore(values, backup) {
                apply(node, values, backup);
                dialog.close();
            }
            exact.onclick = () => restore({...original, positive: entry.positive, negative: entry.negative, locked: true}, original);
            templates.onclick = () => restore(original);
            reroll.onclick = () => restore({...original, seed: (entry.seed + 1) % (2 ** 53)});
            const explore = document.createElement("button");
            explore.textContent = "Explore wording";
            explore.onclick = () => openDashboard(api, enableDragging, app, entry);
            compareButton.after(explore);
            if (entry.context?.snapshot) el.append(snapshotPanel(node, entry, apply, dialog, status));
            if (entry.context?.images.length) pos.before(gallery(entry));
            return el;
        }
        const [upload, download] = dialog.querySelectorAll(".controls button");
        const file = dialog.querySelector('input[type="file"]');
        upload.onclick = () => file.click();
        file.onchange = async () => {
            const source = file.files[0];
            if (!source) return;
            file.value = "";
            try {
                if (source.size > 8388608) throw new Error("Choose a file up to 8 MiB.");
                const content = new TextDecoder("utf-8", {fatal: true}).decode(await source.arrayBuffer());
                const result = await request(api, "POST", {action: "import", filename: source.name, content});
                search.value = "";
                favorites.checked = false;
                await load();
                refreshLearning(app, api, warn);
                status.textContent = "Imported " + result.changed + " entries. Duplicates were skipped.";
            } catch (error) { status.textContent = error.message; }
        };
        download.onclick = async () => {
            try {
                const result = await request(api, "GET", {export: "1"});
                const link = document.createElement("a");
                link.href = URL.createObjectURL(new Blob([JSON.stringify(result)], {type: "application/json"}));
                link.download = "promptenvy-history.json";
                downloadFile(link);
                setTimeout(() => URL.revokeObjectURL(link.href), 1000);
            } catch (error) { status.textContent = error.message; }
        };
        dialog.querySelector("[data-dashboard]").onclick = () => openDashboard(api, enableDragging, app);
        dialog.querySelector("header button").onclick = () => dialog.close();
        dialog.querySelector("form").onsubmit = event => { event.preventDefault(); load(); };
        favorites.onchange = () => load();
        back.onclick = () => load(offset - 20);
        next.onclick = () => load(offset + 20);
        dialog.onclose = () => dialog.remove();
        document.body.append(dialog);
        dialog.showModal();
        enableDragging(dialog);
        load();
    }, {serialize: false});
}

export async function wordingOptions(api, text, side, days = "all") {
    const {options} = await request(api, "POST", {action:"alternatives", text, side, days});
    return options;
}

export async function wordingCounts(api, app, text, options) {
    const family = app.ui.settings.getSettingValue("PromptEnvy.Tokens.Encoder") || "CLIP-L";
    const filename = app.ui.settings.getSettingValue("PromptEnvy.Tokens.SentencePieceFile") || "";
    let counts;
    try {
        const response = await api.fetchApi("/promptenvy/tokens", {
            method:"POST", headers:{"Content-Type":"application/json"}, signal:AbortSignal.timeout(15000),
            body:JSON.stringify({texts:[text, ...options.map(o => o.text)], family, filename}),
        });
        if (response.ok) counts = await response.json();
    } catch { /* Alternatives still work without the configured tokenizer. */ }
    return {family, counts};
}

function openDashboard(api, enableDragging, app, entry) {
    const dialog = document.createElement("dialog");
    dialog.className = "pe-history pe-dashboard";
    dialog.innerHTML = `
    <style>
    dialog.pe-dashboard {width:min(960px,94vw);height:min(850px,90dvh);--accent:#52bd94}
    .pe-dashboard .grid {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,350px),1fr));gap:12px}
    .pe-dashboard section {padding:14px;border:1px solid #8885;border-radius:12px;min-width:0}
    .pe-dashboard .stats {display:grid;grid-template-columns:repeat(auto-fit,minmax(95px,1fr));gap:6px;margin:12px 0}
    .pe-dashboard .stats span {background:#8881;padding:10px;border-radius:8px;font-size:12px}
    .pe-dashboard .stats b {display:block;font-size:21px;font-variant-numeric:tabular-nums}
    .pe-dashboard .days {display:flex;gap:4px;height:75px;margin:10px 0 4px}
    .pe-dashboard .days button {flex:1;min-width:0;padding:0;display:flex;align-items:end;border:0;background:#8881}
    .pe-dashboard .days i {width:100%;background:var(--accent);border-radius:4px 4px 0 0}
    .pe-dashboard .days button:focus i,.pe-dashboard .days button:hover i {background:#e7b566}
    .pe-dashboard .rank {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 8px;margin-top:10px}
    .pe-dashboard .rank span {overflow-wrap:anywhere}
    .pe-dashboard .rank i {grid-column:1/-1;height:4px;background:var(--accent);border-radius:4px}
    .pe-dashboard small {opacity:.85;font-variant-numeric:tabular-nums}
    .pe-dashboard select {max-width:100%}
    .pe-dashboard .pe-month,.pe-dashboard .pe-goal {display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:5px}
    .pe-dashboard .pe-calendar {display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px;text-align:center;margin:8px 0}
    .pe-dashboard .pe-calendar button {border:none;padding:4px 0;background:#8881;font-variant-numeric:tabular-nums}
    .pe-dashboard .pe-calendar button:focus {outline:2px solid var(--accent)}
    .pe-dashboard .pe-cloud {display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin:10px 0}
    .pe-dashboard .pe-cloud button {padding:3px 6px;background:#52bd9412;border-color:#52bd9450;overflow-wrap:anywhere;max-width:100%;white-space:normal}
    .pe-dashboard .pe-cloud+small {overflow-wrap:anywhere}
    .pe-dashboard .pe-goal {margin:10px 0}
    .pe-dashboard progress {width:100%;height:9px;accent-color:var(--accent)}
    .pe-dashboard .pe-showcase {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,105px),1fr));gap:8px;margin-top:10px}
    .pe-dashboard .pe-showcase a {min-width:0;color:inherit;overflow-wrap:anywhere}
    .pe-dashboard .pe-showcase img {width:100%;height:100px;display:block;object-fit:contain;border-radius:6px;background:#8881}
    .pe-dashboard .pe-wording {margin-top:12px;overflow-wrap:anywhere}
    .pe-dashboard textarea {display:block;width:100%;box-sizing:border-box;min-height:70px;resize:vertical;
        color:inherit;background:#8881;border:1px solid #8886;padding:8px;border-radius:6px;margin:8px 0}
    .pe-dashboard .pe-results section {margin-top:8px}
    .pe-dashboard .pe-results button {margin-left:8px}
    .pe-dashboard .pe-results {margin-top:8px}
    </style>
    <div class="pe-history-bar"><header><strong>Prompt dashboard</strong><button>Close</button></header>
    <div class="controls">
      <select aria-label="Dashboard period"><option value="7">Last 7 days</option>
        <option value="30" selected>Last 30 days</option><option value="all">All time</option></select>
      <select aria-label="Prompt side"><option value="positive">Positive tags</option>
        <option value="negative">Negative tags</option></select>
      <select aria-label="Rank by"><option value="uses">Most used</option><option value="likes">Most liked</option></select>
      <button>Refresh</button>
    </div></div>
    <section class="pe-wording">
      <b>Explore wording</b> · Similar contexts can have different meanings.
      <textarea aria-label="Wording draft" maxlength="8192" placeholder="Enter plain comma-separated tags or phrases"></textarea>
      <button data-analyze>Find alternatives</button> <button data-copy>Copy draft</button> <button data-vocab>Vocabulary</button>
      <small>Draft only · Uses the selected side and period</small>
      <div class="pe-results" aria-live="polite"></div>
    </section>
    <p role="status"></p><main></main>`;
    const [days, side, order] = dialog.querySelectorAll("select");
    const status = dialog.querySelector("p");
    const main = dialog.querySelector("main");
    const labels = {tags:"Top tags", pairs:"Tag combinations", picks:"Wildcard picks", models:"Models", clips:"CLIP / text encoders", loras:"LoRAs"};
    function add(parent, tag, label = "", cls = "") {
        const el = document.createElement(tag);
        el.className = cls;
        el.textContent = label;
        parent.append(el);
        return el;
    }
    function visuals(grid, data, average) {
        const {calendar, cloud, gallery, totals, longest} = data;
        const heat = add(grid, "section");
        const head = add(heat, "div", "", "pe-month");
        add(head, "b", "Activity · UTC");
        const month = add(head, "select");
        month.setAttribute("aria-label", "Activity month");
        const months = [...new Set(Object.keys(calendar).map(date => date.slice(0,7)))].sort().reverse();
        for (const key of months) month.add(new Option(key, key));
        const cells = add(heat, "div", "", "pe-calendar");
        const readout = add(heat, "small");
        readout.setAttribute("aria-live", "polite");
        const peak = Math.max(...Object.values(calendar));
        function drawMonth() {
            cells.replaceChildren();
            for (const label of ["Mo","Tu","We","Th","Fr","Sa","Su"]) add(cells, "small", label);
            const first = new Date(month.value + "-01T00:00:00Z");
            const offset = (first.getUTCDay() + 6) % 7;
            const cursor = new Date(first);
            let count = 0;
            while (cursor.getUTCMonth() === first.getUTCMonth()) {
                const date = cursor.toISOString().slice(0,10);
                const runs = calendar[date] || 0;
                count += runs;
                const day = add(cells, "button", cursor.getUTCDate());
                if (cursor.getUTCDate() === 1) day.style.gridColumnStart = offset + 1;
                day.disabled = date < data.start || date > data.end;
                day.title = date + " · " + runs + (runs === 1 ? " run" : " runs");
                day.setAttribute("aria-label", day.title);
                if (runs) day.style.background = "color-mix(in srgb, var(--accent) " +
                    (15 + 45 * Math.sqrt(runs / peak)) + "%, transparent)";
                day.onclick = day.onfocus = () => readout.textContent = day.title;
                cursor.setUTCDate(cursor.getUTCDate() + 1);
            }
            readout.textContent = count + " runs in range · Stronger green shows more activity";
        }
        month.onchange = drawMonth;
        drawMonth();

        const words = add(grid, "section");
        add(words, "b", "Tag cloud · " + side.value);
        const wrap = add(words, "div", "", "pe-cloud");
        const summary = add(words, "small", cloud.length ? "Select a tag to see its results." : "No matching tags.");
        summary.setAttribute("aria-live", "polite");
        for (const tag of cloud) {
            const chip = add(wrap, "button", tag.label);
            chip.style.fontSize = (12 + 12 * tag[order.value] / cloud[0][order.value]) + "px";
            chip.onclick = () => {
                for (const el of wrap.children) el.setAttribute("aria-pressed", String(el === chip));
                summary.textContent = tag.label + " · " + tag.uses + " used · " + tag.likes +
                    " liked · " + average(tag) + " · " + tag.rated + " rated";
            };
        }

        const milestones = add(grid, "section");
        add(milestones, "b", "Personal milestones · selected period");
        for (const [label, value, targets] of [
            ["Recorded runs", totals.uses, [10,50,100,250,500,1000]],
            ["Day streak", longest, [3,7,14,30,60,100,365]],
            ["Favorites", totals.favorites, [1,5,10,25,50,100]],
            ["A/B winners", totals.winners, [1,5,10,25,50,100]],
        ]) {
            const goal = targets.find(n => n > value) || targets.at(-1);
            const achieved = targets.filter(n => n <= value).at(-1);
            const line = add(milestones, "div", "", "pe-goal");
            add(line, "span", label + (achieved ? " · ✓ " + achieved : ""));
            add(line, "small", value >= goal ? value + " · Complete" : value + " / " + goal);
            const bar = add(line, "progress");
            bar.max = goal;
            bar.value = Math.min(value, goal);
            bar.setAttribute("aria-label", label);
        }

        const showcase = add(grid, "section");
        add(showcase, "b", "Highest-rated outputs");
        if (!gallery.length) add(showcase, "p", "Rate a run with a saved output in Prompt history to see it here.");
        const cards = add(showcase, "div", "", "pe-showcase");
        for (const item of gallery) {
            const card = add(cards, "a");
            card.href = historyImageUrl(api, item.image);
            card.target = "_blank";
            card.rel = "noopener noreferrer";
            card.title = item.date + " · Seed " + item.seed + " · " + item.image.filename;
            const img = add(card, "img");
            img.alt = item.image.filename;
            img.loading = "lazy";
            img.onerror = () => img.replaceWith("Image unavailable");
            img.src = card.href;
            add(card, "small", item.rating + " ★ · " + item.date);
        }
    }
    function render(data) {
        const {totals:t, groups, activity, truncated, activeDays, peak, longest} = data;
        if (!t.uses) {
            status.textContent = "No runs in this period. Try All time or enable Record executed prompts in History settings and queue a prompt.";
            return;
        }
        status.textContent = (truncated ? "Latest 1,000 runs only. " : "") +
            "Liked = favorite, rated 4–5 or an A/B winner. Each run counts once. Side filters tags, combinations and wildcard picks.";
        const stats = add(main, "div", "", "stats");
        const average = row => row.rated ? (row.stars / row.rated).toFixed(1) + " ★" : "Unrated";
        for (const [label, value] of Object.entries({
            Runs:t.uses, "Active days":activeDays, "Image links":t.images, Favorites:t.favorites,
            "A/B winners":t.winners, Locked:t.locked, ["Rated · " + t.rated]:average(t),
        })) add(add(stats, "span", label), "b", value);
        const grid = add(main, "div", "", "grid");
        const chart = add(grid, "section");
        add(chart, "b", "Daily runs · last " + activity.length + " days (UTC)");
        const highlight = add(chart, "div");
        highlight.style.marginTop = "12px";
        add(highlight, "small", "Busiest day · " + peak[0] + " · " + peak[1] + (peak[1] === 1 ? " run" : " runs"));
        add(highlight, "br");
        add(highlight, "small", "Longest streak · " + longest + (longest === 1 ? " day" : " days"));
        const bars = add(chart, "div", "", "days");
        const max = Math.max(1, ...activity.map(day => day[1]));
        const caption = add(chart, "small", activity[0][0] + " – " + activity.at(-1)[0] + " · Select a day");
        for (const [date, count] of activity) {
            const bar = add(bars, "button");
            bar.title = date + " · " + count + (count === 1 ? " run" : " runs");
            bar.setAttribute("aria-label", bar.title);
            bar.onclick = bar.onfocus = bar.onmouseenter = () => caption.textContent = bar.title;
            add(bar, "i").style.height = (count / max * 100) + "%";
        }
        visuals(grid, data, average);
        for (const [key, title] of Object.entries(labels)) {
            const section = add(grid, "section");
            add(section, "b", title);
            const rows = groups[key];
            if (!rows.length) {
                add(section, "p", key === "picks" && !t.withPicks ? "No recorded picks on this side." : "No matching runs.");
                continue;
            }
            for (const row of rows) {
                const rank = add(section, "div", "", "rank");
                add(rank, "span", row.label);
                add(rank, "small", row.uses + " used · " + row.likes + " liked · " + average(row));
                add(rank, "i").style.width = (100 * row[order.value] / rows[0][order.value]) + "%";
            }
        }
    }
    let version = 0;
    async function load() {
        const ticket = ++version;
        main.replaceChildren();
        status.textContent = "Reading history…";
        try {
            const result = await request(api, "GET", {dashboard:1, days:days.value, side:side.value, order:order.value});
            if (ticket === version) render(result);
        } catch (error) {
            if (ticket === version) status.textContent = error.message;
        }
    }
    const input = dialog.querySelector("textarea");
    const results = dialog.querySelector(".pe-results");
    const drafts = {positive:entry?.positive || "", negative:entry?.negative || ""};
    input.value = drafts[side.value];
    let analysis = 0;
    function invalidate() {
        analysis++;
        results.replaceChildren();
        drafts[side.value] = input.value;
    }
    input.oninput = invalidate;
    side.onchange = () => {
        input.value = drafts[side.value];
        invalidate();
        load();
    };
    days.onchange = () => { invalidate(); load(); };
    order.onchange = load;
    dialog.querySelector("[data-analyze]").onclick = async () => {
        const ticket = ++analysis;
        const text = input.value;
        results.textContent = "Checking history…";
        try {
            const options = await wordingOptions(api, text, side.value, days.value);
            if (ticket !== analysis) return;
            if (!options.length) {
                results.textContent = "No repeats or related phrases found. Try All time or a phrase from a saved prompt.";
                return;
            }
            const {family, counts} = await wordingCounts(api, app, text, options);
            if (ticket !== analysis) return;
            results.replaceChildren();
            add(results, "small", family + (counts ? " · Full prompt token counts" : " · Token counts unavailable"));
            options.map((o, i) => ({...o, tokens:counts?.[i+1]?.tokens}))
                .sort((a,b) => Number(b.kind === "prefer") - Number(a.kind === "prefer") || a.tokens - b.tokens).forEach(option => {
                    const row = add(results, "section");
                    add(row, "b", option.label);
                    if (counts) {
                        const diff = counts[0].tokens - option.tokens;
                        add(row, "span", " · " + counts[0].tokens + " → " + option.tokens +
                            (diff > 0 ? " · Save " + diff + (diff === 1 ? " token" : " tokens") : diff < 0 ? " · Costs " + -diff + " more" : " · Same count"));
                    }
                    add(row, "p", option.text);
                    add(row, "small", option.evidence);
                    preferenceButtons(api, row, option, side.value, () => dialog.querySelector("[data-analyze]").click());
                    const button = add(row, "button", "Try in draft");
                    button.onclick = () => {
                        input.value = option.text;
                        invalidate();
                        input.focus();
                    };
                });
        } catch (error) {
            if (ticket === analysis) results.textContent = error.message;
        }
    };
    dialog.querySelector("[data-vocab]").onclick = () => openVocabulary(api, enableDragging, side.value, invalidate);
    dialog.querySelector("[data-copy]").onclick = async event => {
        const button = event.currentTarget;
        try {
            if (!input.value) return;
            await navigator.clipboard.writeText(input.value);
            button.textContent = "Copied";
            setTimeout(() => button.textContent = "Copy draft", 1500);
        } catch {
            input.select();
            results.textContent = "Draft selected. Use your copy shortcut.";
        }
    };
    dialog.querySelector(".controls button").onclick = load;
    dialog.querySelector("header button").onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    enableDragging(dialog);
    load();
}

let wordingLoad;
const wordingPatterns = new Map();

export function loadWording(api) {
    return wordingLoad ??= vocabularyRequest(api, "list").catch(() => { wordingLoad = null; });
}

export function phraseMatches(text, side) {
    const pattern = wordingPatterns.get(side);
    if (!pattern) return [];
    const results = [];
    for (const match of text.matchAll(pattern.regex)) {
        if (!match[1]) continue;
        const key = match[1].toLowerCase().replace(/[ _]+/g, " ");
        for (const rule of pattern.rules.get(key) ?? []) {
            results.push({...rule, start:match.index, end:match.index + match[0].length});
        }
    }
    return results;
}

function setWordingRules(rows) {
    wordingPatterns.clear();
    for (const side of ["positive", "negative"]) {
        const rules = new Map();
        for (const row of rows) {
            if (row.side !== side || row.kind === "hide") continue;
            const key = row.source.toLowerCase().replace(/[ _]+/g," ");
            if (!rules.has(key)) rules.set(key, []);
            rules.get(key).push(row);
        }
        if (!rules.size) continue;
        const phrases = [...rules.keys()].sort((a,b) => b.length-a.length)
            .map(key => key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(" ", "[ _]+")).join("|");
        const reserved = String.raw`^\s*#.*|<[^>\n]*(?:>|$)|__[^\n]*?__|\{[^}\n]*\}|\([^()\n]*\)|\[[^\]\n]*\]`;
        const regex = new RegExp(reserved + "|(?<![\\p{L}\\p{M}\\p{N}_])(" + phrases + ")(?![\\p{L}\\p{M}\\p{N}_])", "gimu");
        wordingPatterns.set(side, {regex, rules});
    }
    document.dispatchEvent(new Event("promptenvy-wording"));
}

async function vocabularyRequest(api, operation, rules) {
    const result = await request(api, "POST", {action:"wording", operation, rules});
    if (Array.isArray(result.rules)) setWordingRules(result.rules);
    return result;
}

export function preferenceButtons(api, container, option, side, refresh) {
    if (!option.source) return;
    const tools = document.createElement("div");
    tools.className = "pe-word-actions";
    const message = document.createElement("small");
    for (const [kind, label] of [["prefer", "Prefer"], ["hide", "Hide"]]) {
        if (option.kind === kind) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.title = label + " " + option.label + " for " + side + " prompts";
        button.onclick = async () => {
            for (const child of tools.children) child.disabled = true;
            try {
                await vocabularyRequest(api, "save", [{source:option.source,target:option.target,side,kind}]);
                if (tools.isConnected) refresh();
            } catch (error) {
                message.textContent = error.message;
                for (const child of tools.children) child.disabled = false;
            }
        };
        tools.append(button);
    }
    container.append(tools, message);
}

export function openVocabulary(api, enableDragging, initialSide, changed) {
    const dialog = document.createElement("dialog");
    dialog.className = "pe-vocab";
    dialog.innerHTML = `
    <style>
    dialog.pe-vocab {position:fixed!important;inset:0!important;margin:auto!important;transform:none!important;
        background:var(--comfy-menu-bg,#222);color:var(--input-text,#eee);font:14px/1.5 system-ui;
        width:min(680px,92vw);height:min(550px,88dvh);min-width:min(340px,94vw);min-height:min(300px,85dvh);
        max-width:96vw;max-height:94dvh;resize:both!important;overflow:auto;box-sizing:border-box;
        border:1px solid #8886;border-radius:14px;padding:18px}
    .pe-vocab header,.pe-vocab form,.pe-vocab nav {display:flex;flex-wrap:wrap;align-items:center;gap:8px}
    .pe-vocab header {cursor:grab;touch-action:none;user-select:none}
    .pe-vocab strong {font-size:18px;margin-right:auto}
    .pe-vocab :is(input,select,button) {min-width:0;padding:8px;border-radius:6px;
        border:1px solid #8887;color:inherit;background:var(--comfy-input-bg,#161616)}
    .pe-vocab input {flex:1 1 140px}
    .pe-vocab button {cursor:pointer}
    .pe-vocab button:hover {border-color:#52bc90}
    .pe-vocab form button {background:#276446;color:white}
    .pe-vocab select[size] {width:100%;margin:10px 0}
    .pe-vocab option {padding:6px}
    .pe-vocab p {overflow-wrap:anywhere}
    </style>
    <header><strong>Personal vocabulary</strong><button>Close</button></header>
    <p>Rules suggest a change in one direction only. Saving the same pair updates its preference.</p>
    <form>
      <select aria-label="Vocabulary side"><option value="positive">Positive</option><option value="negative">Negative</option></select>
      <input aria-label="Original phrase" placeholder="Original phrase" maxlength="96" required>
      <input aria-label="Alternative phrase" placeholder="Alternative phrase" maxlength="96" required>
      <select aria-label="Preference"><option value="prefer">Prefer</option><option value="synonym">Synonym</option><option value="hide">Hide</option></select>
      <button>Save rule</button>
    </form>
    <p role="status">Loading…</p>
    <input type="search" aria-label="Search vocabulary" placeholder="Search both sides">
    <select size="7" aria-label="Saved rules"></select>
    <nav><button>Remove rule</button><button>Import JSON</button><button>Export JSON</button>
    <input hidden type="file" accept=".json"></nav>`;
    const [side, kind, list] = dialog.querySelectorAll("select");
    const [source, target, search, file] = dialog.querySelectorAll("input");
    const [close, save, remove, upload, download] = dialog.querySelectorAll("button");
    const status = dialog.querySelector("p[role]");
    side.value = initialSide;
    let rules = [], busy = false, dirty = false;
    function filter() {
        list.replaceChildren();
        rules.forEach((item, i) => {
            const label = [item.side, item.kind, item.source + " → " + item.target].join(" · ");
            if (label.toLowerCase().includes(search.value.trim().toLowerCase())) list.add(new Option(label, i));
        });
        list.selectedIndex = -1;
        remove.disabled = true;
        download.disabled = !rules.length;
    }
    search.oninput = filter;
    list.onchange = () => {
        const item = rules[list.value];
        remove.disabled = !item || busy;
        if (!item) return;
        side.value = item.side;
        source.value = item.source;
        target.value = item.target;
        kind.value = item.kind;
    };
    async function update(operation, items) {
        if (busy) return;
        busy = save.disabled = upload.disabled = remove.disabled = close.disabled = true;
        try {
            const result = await vocabularyRequest(api, operation, items);
            rules = result.rules;
            dirty ||= !!result.changed;
            filter();
            status.textContent = operation === "import" ?
                `Imported ${result.changed}. Skipped ${items.length-result.changed} existing pairs.` :
                `${rules.length} saved rules. Select a rule to change its preference or remove it.`;
        } catch (error) { status.textContent = error.message; }
        finally {
            busy = save.disabled = upload.disabled = close.disabled = false;
            remove.disabled = list.selectedIndex < 0;
        }
    }
    dialog.querySelector("form").onsubmit = event => {
        event.preventDefault();
        update("save", [{source:source.value,target:target.value,kind:kind.value,side:side.value}]);
    };
    remove.onclick = () => update("remove", [rules[list.value]]);
    upload.onclick = () => file.click();
    file.onchange = async () => {
        const input = file.files[0];
        file.value = "";
        if (!input) return;
        try {
            if (input.size > 800000) throw new Error("Choose a vocabulary file under 800 KB.");
            await update("import", JSON.parse(await input.text()));
        } catch (error) { status.textContent = error.message; }
    };
    download.onclick = () => {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([JSON.stringify(rules, null, 2)], {type:"application/json"}));
        link.download = "promptenvy-vocabulary.json";
        downloadFile(link);
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    };
    close.onclick = () => dialog.close();
    dialog.oncancel = event => { if (busy) event.preventDefault(); };
    dialog.onclose = () => { dialog.remove(); if (dirty) changed(); };
    document.body.append(dialog);
    dialog.showModal();
    enableDragging(dialog);
    update("list");
}
