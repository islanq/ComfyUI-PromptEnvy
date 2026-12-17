const recordId = "PromptEnvy.History.Record";
const weightId = "PromptEnvy.History.Learning";
let recent = [];
let revision = 0;

async function request(api, method, data = {}) {
    const reading = method === "GET";
    const url = "/promptenvy/history" + (reading ? "?" + new URLSearchParams(data) : "");
    const response = await api.fetchApi(url, reading ? {} : {
        method, headers: {"Content-Type": "application/json"}, body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "History request failed");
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
            const row = {boost: 1 + Number(!!entry.preferred) + entry.favorite + Number(entry.rating >= 4)};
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

export function learned(app, side, used, add) {
    const weight = Number(app.ui.settings.getSettingValue(weightId)) / 100;
    if (!weight) return;
    for (const entry of recent) {
        const related = Array.from(entry[side]).some(tag => used.has(tag));
        for (const tag of entry[side]) add(tag, weight * entry.boost * (related ? 6 : 2));
    }
}

const pendingWrites = new Map();

function runContext(graph, outputs, source) {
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
    const downstream = walk(children, [source]);
    const images = [];
    for (const id of downstream) {
        for (const image of outputs[id]?.images || []) {
            if (image?.type === "output" && typeof image.filename === "string" && images.length < 64)
                images.push({filename:image.filename, subfolder:image.subfolder || ""});
        }
    }
    const models = new Set(), loras = new Set();
    for (const id of walk(parents, downstream)) {
        const inputs = graph[id]?.inputs || {};
        for (const key of ["ckpt_name", "unet_name", "lora_name"]) {
            const value = inputs[key];
            if (typeof value === "string" && value.trim())
                (key === "lora_name" ? loras : models).add(value);
        }
    }
    return {models:[...models].slice(0,64), loras:[...loras].slice(0,64), images};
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
                        await request(api, "POST", {action:"context", run, context});
                    }
                }
                return;
            }
        } catch (error) { console.warn("PromptEnvy history", error); }
        warn("Could not attach generation details to prompt history.");
    });
}

export function setupHistory(app, api, warn) {
    trackJobs(app, api, warn);
    app.ui.settings.addSetting({
        id: recordId, type: "boolean", defaultValue: false, name: "Record executed prompts",
        tooltip: "Save prompt pairs to SQLite on this ComfyUI server when this browser receives results.",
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
        console.warn("PromptEnvy:", detail);
        app.extensionManager?.toast?.add({severity: "warn", summary: "PromptEnvy", detail, life: 7000});
    };
    const previous = node.onExecuted;
    node.onExecuted = function(message, ...args) {
        previous?.call(this, message, ...args);
        if (!app.ui.settings.getSettingValue(recordId)) return;
        for (const [i, json] of (message?.promptenvy ?? []).entries()) {
            const item = JSON.parse(json);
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
            width:min(740px,92vw);height:fit-content;max-height:85dvh;overflow:auto;box-sizing:border-box;
            background:var(--comfy-menu-bg,#222);color:var(--input-text,#eee);border:1px solid #8886;
            font:14px/1.5 system-ui;padding:20px;border-radius:14px}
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
        <header><strong>Prompt history</strong><button>Close</button></header>
        <form><input type="search" placeholder="Search prompts or tags" aria-label="Search history">
        <label><input type="checkbox"> Favorites only</label><button>Search</button></form>
        <div class="controls"><button>Import file</button><button>Export all JSON</button>
            <input type="file" hidden accept=".json,.jsonl,.csv,.txt,.md"></div>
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
                const {filename, subfolder} = images[index];
                const query = new URLSearchParams({filename, subfolder, type:"output"});
                link.href = api.apiURL("/view?" + query);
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
                const {models, loras} = entry.context;
                const details = document.createElement("div");
                details.style.overflowWrap = "anywhere";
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
                link.click();
                setTimeout(() => URL.revokeObjectURL(link.href), 1000);
            } catch (error) { status.textContent = error.message; }
        };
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
