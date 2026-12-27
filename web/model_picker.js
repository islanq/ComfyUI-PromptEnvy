import { button, element, field, setOptions } from "./components.js";
import { providers } from "./local_ai.js";
import { modelAnalytics } from "./model_analytics.js";
import { gpuPicker } from "./model_controls.js";
import { pathMode } from "./model_paths.js";
import { generateLocalAI, readRewrite, requestLocalAI, saveRewrite } from "./rewrite_store.js";

// [key, label, tooltip, icon]. Template-based badges say what the model was trained for, not what Zen uses.
const abilityBadges = [
    ["vision", "Sees images", "Reads reference images", '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'],
    ["projector", "Needs a projector to see images", "Add the mmproj file published with this model", '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><path d="M4 4l16 16"/>'],
    ["thinking", "Thinking", "Can think before answering. Turn it on or off with Thinking in Zen",
        '<path d="M12 5.5a2.8 2.8 0 0 0-5.3-1 3.2 3.2 0 0 0-3 4.7 3.4 3.4 0 0 0 0 5.6 3.2 3.2 0 0 0 3 4.7 2.8 2.8 0 0 0 5.3-1zM12 5.5a2.8 2.8 0 0 1 5.3-1 3.2 3.2 0 0 1 3 4.7 3.4 3.4 0 0 1 0 5.6 3.2 3.2 0 0 1-3 4.7 2.8 2.8 0 0 1-5.3-1zM8.5 9.5q0 2.5-2 2.5M15.5 9.5q0 2.5 2 2.5"/>'],
    ["reasoning", "Always reasons", "Reasons before every answer and can’t be switched off. Allow a larger Max length",
        '<path d="M9 18h6M10 21h4M9 18c0-2-.3-3-1.5-4a6 6 0 1 1 9 0c-1.2 1-1.5 2-1.5 4"/>'],
    ["tools", "Tool calling", "Trained to call tools in apps that offer them. Zen doesn’t use tools", '<path d="M10 3 21 14l-3.5 3.5-11-11zM11.5 11.5 3.5 20.5"/>'],
];
// [label, tooltip, test]. A model must have every checked ability and match any checked file type.
const abilityFilters = [
    ["Sees images", "Reads reference images", row => row.vision === "ready"],
    ["Thinking", "Can think before answering, or always does", row => !!row.thinking],
    ["Tool calling", "Trained to call tools", row => row.tools],
    ["MTP", "Includes multi-token prediction layers", row => row.mtp],
    ["Locked", "Protected from deletion here", row => row.locked],
];
const typeFilters = [
    ["GGUF", "GGUF files", row => row.provider === "native" && row.backend !== "transformers"],
    ["ComfyUI", "ComfyUI text encoders", row => row.provider === "comfy"],
    ["Folders", "Model folders, which run on CPU", row => row.backend === "transformers"],
];
const all = "All", unusable = "Can’t write text";
const fileName = path => path.split(/[\\/]/).pop();
const seconds = value => value == null ? "" : (value < 10 ? value.toFixed(1) : Math.round(value)) + " s";
const size = bytes => bytes ? (bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + " GB" : Math.round(bytes / 1e6) + " MB") : "";
const count = value => value == null ? "" : Intl.NumberFormat(undefined, {notation:"compact"}).format(value);

// A dashboard of GGUF files, ComfyUI text encoders and inference servers, for the selection menu and Zen.
export function modelPicker(api, changed, closed) {
    const source = field("select", "Model source", {onchange:() => load()});
    setOptions(source, [["This computer", "host"], ...providers.filter(([, id]) => id !== "native")]);
    const rescan = button("Rescan", () => load(true), {title:"Look for new models"});
    const lookupAll = button("Look up all", lookupMissing,
        {title:"Match every model on Hugging Face. Sends searches based on file names, never your files."});
    const charts = button("📊 Analytics", () => { charting = !charting; render(); }, {title:"Compare measured speeds"});
    const analytics = modelAnalytics({choose, test:testMissing, open:openDetails, forget, ask, runPrompts, size});
    const sort = field("select", "Sort models", {value:"name", onchange:() => { saveRewrite("modelSort", sort.value); render(); }});
    setOptions(sort, [["Name", "name"], ["Fastest here", "speed"], ["Smallest", "size"]]);
    sort.value = readRewrite("modelSort") ?? "name";
    const sorting = element("label", {}, "Sort ", sort);
    const search = field("input", "Search models", {type:"search", placeholder:"Search all families", oninput:render});
    const families = element("div", {className:"pe-model-families", role:"group", ariaLabel:"Model family"});
    const filters = element("div", {className:"pe-model-filters", role:"group", ariaLabel:"Filter models"});
    const checked = new Set();
    const list = element("div", {className:"pe-model-list", role:"group", ariaLabel:"Models"});
    const layers = element("input", {type:"number", max:256, onchange:saveDevice});
    const gpu = element("label", {}, "Run on ", layers);
    const encoderType = field("select", "Encoder type", {onchange:saveEncoder,
        title:"How ComfyUI loads this encoder. Keep krea2 for Qwen3-VL."});
    const encoder = element("label", {}, "Encoder type ", encoderType);
    const test = button("Test speed", testSpeed, {title:"Load this model, warm it up, then time a reply of up to 128 tokens"});
    const lock = button("", toggleLock, {title:"Protect this model from being deleted here"});
    const remove = button("Delete…", askDelete, {className:"pe-button-danger"});
    const actions = element("div", {className:"pe-model-options"}, gpu, encoder, test, lock, remove);
    const smaller = button("A−", () => resizeText(-1), {ariaLabel:"Smaller text", title:"Smaller text"});
    const larger = button("A+", () => resizeText(1), {ariaLabel:"Larger text", title:"Larger text"});
    const about = element("div", {className:"pe-model-about"});
    const note = element("small", {role:"status"});
    const main = element("div", {className:"pe-model-main"}, list,
        element("div", {className:"pe-model-details", role:"region", ariaLabel:"Model details"}, about, actions));
    const box = element("div", {className:"pe-model-picker", hidden:true, role:"group", ariaLabel:"Choose a model"},
        element("div", {className:"pe-model-source"}, element("label", {}, "Models from ", source), search,
            sorting, charts, element("span", {className:"pe-model-text", role:"group", ariaLabel:"Text size"}, smaller, larger), rescan, lookupAll, button("Done", closed, {className:"pe-button-primary"})),
        filters, families, main, analytics.view, note);
    resizeText(0);
    const device = gpuPicker(layers, readRewrite("model")?.layers ?? 0);
    const usesComfy = () => readRewrite("engine") === "comfy";
    let native = {}, comfy = {}, rows = [], chosenFamily, scan = 0, listed, busy, charting = false, testing;

    function config() {
        const saved = readRewrite(usesComfy() ? "comfyModel" : "model");
        return saved?.model ? saved : null;
    }
    const abilities = current => (current?.provider === "comfy" ? comfy.details : native.entries)?.[current?.model] ?? current;
    const selected = () => { const current = config(); return rows.find(row => row.id === current?.provider + ":" + current?.model); };

    function sync() {
        const current = config();
        gpu.hidden = current?.provider !== "native";
        encoder.hidden = current?.provider !== "comfy";
        if (current?.provider === "comfy") encoderType.value = typeFor(current.model);
        device.reset(readRewrite("model")?.layers ?? 0);
        render();
        changed();
    }
    function save(key, value) {
        saveRewrite("engine", key === "comfyModel" ? "comfy" : "local");
        saveRewrite(key, value);
        sync();
    }
    function saveDevice() {
        const current = config();
        if (current?.provider === "native") save("model", {...current, layers:device.value()});
    }
    // Each encoder keeps its own type.
    function typeFor(model) {
        const types = comfy.encoder_types ?? [], saved = readRewrite("encoderTypes")?.[model];
        return types.includes(saved) ? saved : types.includes("krea2") ? "krea2" : types[0] ?? "";
    }
    function saveType(model, type) {
        saveRewrite("encoderTypes", {...readRewrite("encoderTypes"), [model]:type});
    }
    function saveEncoder() {
        const current = config();
        saveType(current.model, encoderType.value);
        save("comfyModel", {...current, encoder_type:encoderType.value});
    }
    function choose({provider, model, vision}) {
        if (provider === "comfy") return save("comfyModel", {provider, model, encoder_type:typeFor(model), vision});
        save("model", {provider, model, vision, label:native.entries?.[model]?.label ?? model,
            layers:readRewrite("model")?.layers ?? 0, context:readRewrite("model")?.context});
    }

    function resizeText(step) {
        const sizes = [80, 90, 100, 115, 130, 150, 175, 200];
        const now = Math.max(0, sizes.indexOf(readRewrite("modelText") ?? 100));
        const next = Math.min(sizes.length - 1, Math.max(0, now + step));
        if (step) saveRewrite("modelText", sizes[next]);
        box.style.zoom = sizes[next] / 100;
        smaller.disabled = !next;
        larger.disabled = next === sizes.length - 1;
        if (step) note.textContent = "Text size " + sizes[next] + "%";
    }

    function placeFor(row) {
        const value = readRewrite("model")?.layers ?? 0;
        return row.provider === "comfy" ? "ComfyUI" : value === -1 ? "GPU" : value ? value + " GPU layers" : "CPU";
    }
    // Prefer a speed test over everyday replies, and the chosen device over others.
    function speedOf(row) {
        const place = placeFor(row);
        const rank = speed => (speed.kind === "Speed test" ? 2 : 0) + (speed.device === place ? 1 : 0);
        return (row.speeds ?? []).filter(speed => ["Speed test", "Text"].includes(speed.kind)).sort((a, b) => rank(b) - rank(a))[0];
    }
    const speedText = speed => speed?.rate ? Math.round(speed.rate) + " tok/s" : seconds(speed?.seconds);
    const familyOf = row => row.writes === false ? unusable : row.family || "Other";
    const orders = {
        name:(a, b) => a.name.localeCompare(b.name),
        speed:(a, b) => (speedOf(b)?.rate ?? 0) - (speedOf(a)?.rate ?? 0) ||
            (speedOf(a)?.seconds ?? 1e9) - (speedOf(b)?.seconds ?? 1e9) || orders.name(a, b),
        size:(a, b) => (a.bytes ?? Infinity) - (b.bytes ?? Infinity) || orders.name(a, b),
    };
    function abilitiesOf(row) {
        const has = {vision:row.vision === "ready", projector:row.vision === "projector", thinking:row.thinking === "switch",
            reasoning:row.thinking === "always", tools:row.tools};
        return row.writes === false ? [] : abilityBadges.filter(([key]) => has[key]);
    }
    function abilityBadge([key, label, title, icon], text) {
        const badge = element("span", {className:"pe-model-badge pe-badge-" + key, title:text ? title : label + ". " + title + "."});
        badge.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + icon + "</svg>";
        if (text) badge.append(label);
        else { badge.role = "img"; badge.ariaLabel = label; }
        return badge;
    }
    function badges(row) {
        return element("span", {className:"pe-model-badges"},
            ...(row.locked ? [element("span", {className:"pe-model-badge", textContent:"🔒", role:"img", ariaLabel:"Locked", title:"Locked. It can’t be deleted here."})] : []),
            ...(row.quant ? [element("span", {className:"pe-model-badge", textContent:row.quant, title:"Quantization. Lower numbers are smaller and less precise."})] : []),
            ...(row.mtp ? [element("span", {className:"pe-model-badge", textContent:"MTP", title:"Includes multi-token prediction layers, which speed up apps that support them."})] : []),
            ...abilitiesOf(row).map(ability => abilityBadge(ability)));
    }
    function rowButton(row, current) {
        const speed = speedOf(row);
        const facts = [row.provider === "comfy" ? "ComfyUI" : row.provider !== "native" ? "" : row.backend === "transformers" ? "Folder · CPU only" : "GGUF",
            row.parameters, size(row.bytes)].filter(Boolean).join(" · ");
        const item = button("", () => choose(row), {className:"pe-model-row", title:pathMode() === "On Hover" ? row.path ?? "" : ""});
        item.append(element("strong", {textContent:row.name.replace(/\.(?:gguf|safetensors|sft)$/i, "")}),
            element("span", {textContent:speedText(speed), title:speed ? "Average here · " + speed.kind + " · " + speed.device : ""}),
            element("span", {className:"pe-model-foot"}, element("small", {textContent:facts}), badges(row)));
        item.dataset.model = row.id;
        item.setAttribute("aria-pressed", String(row === current));
        return item;
    }
    function drawFilters() {
        const available = group => group.filter(([label, , has]) => checked.has(label) || rows.some(has));
        const box = ([label, title]) => {
            const input = element("input", {type:"checkbox", checked:checked.has(label), onchange:() => {
                if (input.checked) checked.add(label); else checked.delete(label);
                render();
                [...filters.querySelectorAll("input")].find(other => other.ariaLabel === label)?.focus();
            }, ariaLabel:label});
            return element("label", {title}, input, label);
        };
        const groups = [available(abilityFilters), available(typeFilters)].filter(group => group.length);
        filters.hidden = !groups.length;
        filters.replaceChildren(...groups.map(group => element("span", {}, ...group.map(box))));
    }
    function passes(row) {
        const types = typeFilters.filter(([label]) => checked.has(label));
        return abilityFilters.every(([label, , has]) => !checked.has(label) || has(row)) && (!types.length || types.some(([, , has]) => has(row)));
    }
    function render() {
        const current = selected(), focused = document.activeElement?.dataset?.model;
        const pool = rows.filter(passes);
        const groups = Map.groupBy(pool, familyOf);
        drawFilters();
        const names = [...groups.keys()].sort((a, b) =>
            (a === unusable) - (b === unusable) || (a === "Other") - (b === "Other") || a.localeCompare(b, undefined, {numeric:true}));
        if (chosenFamily !== all && !groups.has(chosenFamily)) chosenFamily = current && groups.has(familyOf(current)) ? familyOf(current) : all;
        const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const usable = pool.filter(row => row.writes !== false).length;
        families.replaceChildren(...[all, ...names].map(name => {
            const tab = button(name + " " + (name === all ? usable : groups.get(name).length), () => {
                chosenFamily = name;
                search.value = "";
                render();
                families.querySelector("[aria-pressed=true]").focus();
            });
            tab.setAttribute("aria-pressed", String(!terms.length && name === chosenFamily));
            return tab;
        }));
        const shown = terms.length ? names : chosenFamily === all ? names.filter(name => name !== unusable) : [chosenFamily];
        const matches = row => {
            const key = [row.name, row.path, row.family, ...(row.strengths ?? []), ...abilitiesOf(row).map(([, label]) => label), row.mtp ? "MTP" : ""].join(" ").toLowerCase();
            return terms.every(term => key.includes(term));
        };
        main.hidden = sorting.hidden = charting;
        analytics.view.hidden = !charting;
        charts.setAttribute("aria-pressed", String(charting));
        if (charting) {
            const compared = shown.filter(name => name !== unusable).flatMap(name => groups.get(name) ?? []).filter(matches);
            analytics.draw(compared, current, untested(compared).length, !!testing, !!busy, rows.filter(row => row.role === "Embedding"));
        }
        // Speed and size rank every family together.
        const ranked = sort.value !== "name";
        const sections = ranked ? [["", shown.flatMap(name => groups.get(name) ?? [])]] : shown.map(name => [name, groups.get(name) ?? []]);
        list.replaceChildren(...sections.flatMap(([name, members]) => {
            const found = members.filter(matches).sort(orders[sort.value]);
            const heading = sections.length > 1 && found.length ? [element("strong", {className:"pe-model-family", textContent:name})] : [];
            return [...heading, ...found.map(row => rowButton(row, current))];
        }));
        if (!list.children.length) list.append(element("p", {textContent:rows.length ? "No models match." : "No models found."}));
        if (focused) [...list.querySelectorAll("button")].find(item => item.dataset.model === focused)?.focus();
        describe(current);
    }

    function describe(row) {
        actions.hidden = !config();
        test.hidden = !row || row.writes === false;
        const local = ["native", "comfy"].includes(row?.provider);
        test.disabled = lock.disabled = !!busy;
        lock.hidden = remove.hidden = !local;
        lock.textContent = row?.locked ? "🔒 Locked" : "🔓 Unlocked";
        lock.setAttribute("aria-pressed", String(!!row?.locked));
        remove.disabled = !!busy || !!row?.locked;
        remove.title = row?.locked ? "Unlock this model to delete it" : "";
        if (!row) return about.replaceChildren(element("p", {textContent:config() ? config().model : "Choose a model to see what it’s good at."}));
        const card = row.card;
        const parts = [element("strong", {textContent:row.name})];
        if (row.path && pathMode() === "Always") parts.push(element("small", {textContent:row.path}));
        if (row.note) parts.push(element("p", {textContent:row.note}));
        const chips = [...abilitiesOf(row).map(ability => abilityBadge(ability, true)),
            ...(row.strengths ?? []).map(text => element("span", {textContent:text}))];
        if (chips.length) parts.push(element("div", {className:"pe-model-chips"}, ...chips));
        const facts = [row.parameters && row.parameters + " parameters", row.quant, size(row.bytes),
            row.context && count(row.context) + " token context",
            row.vision_tensors != null && row.vision_tensors + " vision tensors" + (row.projector ? " in " + row.projector : "")].filter(Boolean);
        if (facts.length) parts.push(element("small", {textContent:facts.join(" · ")}));
        if (local) parts.push(element("strong", {textContent:"Speed on this computer"}), speedTable(row));
        if (row.lengths?.length) {
            const runs = row.lengths.reduce((sum, item) => sum + item.runs, 0);
            const average = key => Math.round(row.lengths.reduce((sum, item) => sum + item[key] * item.runs, 0) / runs).toLocaleString();
            parts.push(element("p", {textContent:"Average reply · " + average("words") + " words · " + average("characters") + " characters (" + runs + (runs === 1 ? " reply)" : " replies)")}));
        }
        if (row.thoughts?.length) parts.push(element("p", {textContent:"Average think time · " + row.thoughts.map(({kind, device, think, runs, stopped}) =>
            kind + " " + seconds(think) + (device === row.thoughts[0].device ? "" : " on " + device) + (stopped ? " (stopped at the limit in " + stopped + " of " + runs + ")" : "")).join(" · ")}));
        if (complianceText(row)) parts.push(element("p", {textContent:complianceText(row)}));
        if (local) parts.push(element("strong", {textContent:"Hugging Face"}), ...cardParts(row, card));
        about.replaceChildren(...parts);
    }
    // Leave the charts and show this model in the list.
    function openDetails(row) {
        charting = false;
        choose(row);
        const item = [...list.querySelectorAll("button")].find(item => item.dataset.model === row.id);
        item?.scrollIntoView({block:"center"});
        item?.focus();
    }
    async function ding(body) {
        const result = await ask({...body, action:"ding"});
        const row = rows.find(row => row.id === body.provider + ":" + body.model);
        if (row) row.dings = result.dings;
        return result;
    }
    function forget(row, id) {
        work("", async () => {
            await ding({provider:row.provider, model:row.model, id});
            return "Record removed.";
        });
    }
    function complianceText({replies = [], dings = []}) {
        const total = replies.reduce((sum, reply) => sum + reply.count, 0);
        return total ? dings.length + " of " + total + (total === 1 ? " reply" : " replies") + " marked 🔔 for not following instructions" : "";
    }
    function speedTable({speeds = []}) {
        if (!speeds.length) return element("p", {textContent:"Not measured yet. Times are averaged as you use it, or click Test speed."});
        const cell = (tag, textContent) => element(tag, {textContent});
        return element("table", {}, element("tr", {}, ...["Task", "Runs on", "Average", "Tokens/s", "Loads in", "Runs"].map(text => cell("th", text))),
            ...speeds.map(speed => element("tr", {}, cell("td", speed.kind), cell("td", speed.device), cell("td", seconds(speed.seconds)),
                cell("td", speed.rate ?? "–"), cell("td", seconds(speed.load) || "–"), cell("td", speed.runs))));
    }
    function cardParts(row, card) {
        const again = button(card ? "Check again" : "Look up", () => lookup(row), {disabled:!!busy,
            title:"Searches huggingface.co by file name, then accepts only a repository that lists this file’s exact SHA-256."});
        if (!card) return [element("p", {textContent:"See its published description, licence and popularity."}), again];
        if (card.missing) return [element("p", {textContent:"No repository found with this exact file. Checked " + card.checked + "."}), again];
        const facts = [card.license && "Licence " + card.license, card.downloads != null && count(card.downloads) + " downloads a month",
            card.likes != null && count(card.likes) + " likes", card.updated && "Updated " + card.updated].filter(Boolean);
        const link = repo => element("a", {href:"https://huggingface.co/" + repo, target:"_blank", rel:"noopener noreferrer", textContent:repo});
        return [element("p", {}, link(card.repo), " · exact match"), ...(card.base ? [element("p", {}, "Based on ", link(card.base))] : []),
            element("small", {textContent:facts.join(" · ")}),
            ...(card.text ? [element("blockquote", {textContent:card.text, title:"From the model card, written by its publisher"})] : []),
            element("small", {className:"pe-model-hash", textContent:"SHA-256 " + card.digest}), again];
    }

    async function request(provider, refresh) {
        return ask({provider, action:"models", refresh});
    }
    async function ask(body) {
        const response = await requestLocalAI(api, body, {cache:"no-store"});
        const data = await response.json();
        if (!response.ok) throw Error(data.error || "Request failed (HTTP " + response.status + ").");
        return data;
    }
    // Run one lookup or test at a time, then show its outcome.
    async function work(message, task) {
        if (busy) return;
        busy = true;
        rescan.disabled = lookupAll.disabled = true;
        note.textContent = message;
        render();
        try { note.textContent = await task() ?? ""; }
        catch (error) { note.textContent = error.message; }
        busy = false;
        rescan.disabled = lookupAll.disabled = false;
        render();
    }
    async function identify(row) {
        Object.assign(row, await ask({provider:row.provider, model:row.model, action:"lookup"}));
        return row.card.missing ? "No exact match found for " + row.name + "." : "Matched " + row.card.repo + ".";
    }
    const lookup = row => work("Checking the file and searching Hugging Face…", () => identify(row));
    function lookupMissing() {
        const missing = rows.filter(row => !row.card && ["native", "comfy"].includes(row.provider));
        work("Looking up models…", async () => {
            const failures = [];
            for (const [index, row] of missing.entries()) {
                if (box.hidden) return "Lookup paused. " + index + " of " + missing.length + " checked.";
                note.textContent = "Looking up " + (index + 1) + " of " + missing.length + " · " + row.name;
                try { await identify(row); }
                catch (error) { failures.push(row.name + " · " + error.message); }
                render();
            }
            const matched = rows.filter(row => row.card?.repo).length;
            return matched + " of " + rows.length + " models matched." + (failures.length ? " Not checked: " + failures.join("; ") : "");
        });
    }
    function toggleLock() {
        const row = selected();
        work("", async () => {
            Object.assign(row, await ask({provider:row.provider, model:row.model, action:"lock", locked:!row.locked}));
            return row.name + (row.locked ? " is locked." : " is unlocked.");
        }).then(() => lock.focus());
    }
    function askDelete() {
        const row = selected(), {files, bytes} = row.contents;
        const what = (files > 1 ? files + " files, " : "") + size(bytes);
        const view = element("dialog", {className:"pe-model-confirm", ariaLabel:"Delete model", onclose:() => { view.remove(); remove.focus(); }},
            element("strong", {textContent:"Delete " + row.name + "?"}),
            ...(row.path && pathMode() !== "Never" ? [element("small", {textContent:row.path})] : []),
            element("p", {textContent:row.recycles ? what + " will move to the Recycle Bin. You can restore it from there until the bin is emptied." :
                what + " will be deleted permanently. This can’t be undone."}),
            element("p", {textContent:"Workflows and other apps that use this model will stop working."}),
            element("div", {}, button("Cancel", () => view.close(), {autofocus:true}),
                button("Delete", () => { view.close(); deleteModel(row); }, {className:"pe-button-danger"})));
        // Escape closes only this question, not the dashboard behind it.
        view.addEventListener("keydown", event => event.stopPropagation());
        box.append(view);
        view.showModal();
    }
    function deleteModel(row) {
        work("Deleting " + row.name + "…", async () => {
            const {recycled} = await ask({provider:row.provider, model:row.model, action:"delete"});
            await load(true);
            search.focus();
            return row.name + (recycled ? " moved to the Recycle Bin." : " deleted.");
        });
    }
    async function reply(row, body, signal) {
        const response = await generateLocalAI(api, {...body, provider:row.provider, model:row.model,
            ...(row.provider === "comfy" ? {encoder_type:typeFor(row.model)} : {layers:readRewrite("model")?.layers ?? 0})}, () => {},
            {cache:"no-store", signal:AbortSignal.any([signal, AbortSignal.timeout(300000)])});
        const data = await response.json();
        if (!response.ok) throw Error(data.error || "Request failed (HTTP " + response.status + ").");
        return data;
    }
    async function measure(row, signal) {
        row.speeds = (await reply(row, {action:"speed"}, signal)).speeds;
    }
    // Finish each model before loading the next, then score its replies together.
    function runPrompts(jobs, embedder, saved = []) {
        if (testing) return testing.abort();
        testing = new AbortController();
        const {signal} = testing;
        work("Running prompt tests…", async () => {
            const failures = [];
            let tried = 0, finished = 0;
            const score = async ids => {
                note.textContent = "Scoring " + ids.length + " replies…";
                try { await ask({provider:"native", model:embedder, action:"score", ids}); }
                catch (error) { failures.push("Scoring · " + error.message); }
                await analytics.reload();
            };
            if (saved.length) await score(saved);
            for (const [row, group] of Map.groupBy(jobs, job => job.row)) {
                const ids = [];
                for (const {name, body} of group) {
                    if (box.hidden || signal.aborted) break;
                    note.textContent = "Reply " + ++tried + " of " + jobs.length + " · " + row.name + " · " + name;
                    try { ids.push((await reply(row, {...body, action:"evaluate"}, signal)).id); }
                    catch (error) {
                        if (signal.aborted) break;
                        failures.push(row.name + " · " + name + " · " + error.message);
                        // The model itself failed, so its other tests would too.
                        break;
                    }
                }
                finished += ids.length;
                if (ids.length) await score(ids);
                if (box.hidden || signal.aborted) break;
            }
            testing = null;
            return (jobs.length ? finished + " of " + jobs.length + " replies finished." : "Saved replies scored.") + (failures.length ? " Failed: " + failures.join("; ") : "");
        });
    }
    function testSpeed() {
        const row = selected();
        work("Testing " + row.name + "…", async () => {
            await measure(row, new AbortController().signal);
            return row.name + " · " + speedText(speedOf(row));
        });
    }
    // Model folders run on CPU only, which can take minutes each.
    const untested = found => found.filter(row => ["native", "comfy"].includes(row.provider) && row.backend !== "transformers" &&
        !row.speeds?.some(speed => speed.kind === "Speed test" && speed.device === placeFor(row)));
    function testMissing(found) {
        if (testing) return testing.abort();
        const waiting = untested(found);
        testing = new AbortController();
        const {signal} = testing;
        work("Testing models…", async () => {
            const failures = [];
            let tested = 0;
            for (const row of waiting) {
                if (box.hidden || signal.aborted) break;
                note.textContent = "Testing " + (tested + failures.length + 1) + " of " + waiting.length + " · " + row.name;
                try { await measure(row, signal); tested++; }
                catch (error) { if (!signal.aborted) failures.push(row.name + " · " + error.message); }
                render();
            }
            testing = null;
            return tested + " of " + waiting.length + " models tested." + (failures.length ? " Failed: " + failures.join("; ") : "");
        });
    }

    function hostRows() {
        return [...(native.models ?? []).map(model => {
            const entry = native.entries?.[model] ?? {};
            return {...entry, provider:"native", model, name:entry.path ? fileName(entry.path) : entry.label ?? model,
                writes:entry.writes !== false && entry.role !== "Embedding"};
        }), ...(comfy.models ?? []).map(model => ({...comfy.details?.[model], provider:"comfy", model,
            name:fileName(model), path:comfy.paths?.[model]}))];
    }
    async function load(refresh = false) {
        const revision = ++scan, server = source.value;
        rescan.disabled = true;
        note.textContent = "Looking for models…";
        const errors = [];
        const attempt = async provider => {
            try { return await request(provider, refresh); }
            catch (error) { errors.push(error.message); return {}; }
        };
        let found;
        if (server === "host") {
            const catalogs = await Promise.all([attempt("native"), attempt("comfy")]);
            if (revision !== scan) return;
            [native, comfy] = catalogs;
            found = hostRows();
            setOptions(encoderType, (comfy.encoder_types ?? []).map(name => [name, name]));
            // Keep the type chosen before each encoder had its own.
            const chosen = readRewrite("comfyModel");
            if (chosen?.model && chosen.encoder_type && !readRewrite("encoderTypes")?.[chosen.model]) saveType(chosen.model, chosen.encoder_type);
            forgetMissing();
        } else {
            const {models = [], details = {}} = await attempt(server);
            if (revision !== scan) return;
            found = models.map(model => ({...details[model], provider:server, model, name:model}));
        }
        rows = found.map(row => ({...row, id:row.provider + ":" + row.model}));
        lookupAll.hidden = server !== "host";
        listed = server;
        note.textContent = errors.join(" ");
        rescan.disabled = !!busy;
        sync();
    }
    // Drop a saved choice whose file is gone.
    function forgetMissing() {
        const local = readRewrite("model"), encoder = readRewrite("comfyModel");
        if (native.models && local?.provider === "native" && !native.models.includes(local.model)) saveRewrite("model", null);
        if (comfy.models && encoder?.model && !comfy.models.includes(encoder.model)) saveRewrite("comfyModel", {...encoder, model:""});
    }
    function toggle(open = box.hidden) {
        box.hidden = !open;
        if (!open) return;
        const provider = readRewrite("model")?.provider;
        source.value = !usesComfy() && provider && provider !== "native" ? provider : "host";
        chosenFamily = undefined;
        search.value = "";
        // Reload to pick up times recorded since the list was last shown.
        if (listed !== source.value) rows = [];
        render();
        if (!busy) load();
        search.focus();
    }
    search.addEventListener("keydown", event => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        if (search.value.trim()) list.querySelector("button")?.click();
    });
    box.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        closed();
    });
    return {
        box, config, load, actions, sync, toggle, usesComfy, ding,
        catalog:() => comfy,
        projectors:() => native.projectors ?? {},
        // "ready", "projector", "" for text only, or undefined when unknown.
        vision:() => abilities(config())?.vision,
        // "switch", "always", "" for no thinking, or undefined when unknown.
        thinking:() => abilities(config())?.thinking,
        summary() {
            const current = config();
            if (!current) return "Choose a model";
            const entry = native.entries?.[current.model];
            const name = current.provider === "native" ? fileName(entry?.path ?? current.label?.split(" · ")[1] ?? current.model) : fileName(current.model);
            const place = current.provider === "comfy" ? "ComfyUI" : current.provider !== "native" ?
                providers.find(([, id]) => id === current.provider)?.[0] :
                current.layers === -1 ? "GPU" : current.layers > 0 ? current.layers + " GPU layers" : "CPU";
            return [name.replace(/\.(?:gguf|safetensors|sft)$/i, ""), place, this.vision() === "ready" ? "sees images" : ""]
                .filter(Boolean).join(" · ");
        },
    };
}
