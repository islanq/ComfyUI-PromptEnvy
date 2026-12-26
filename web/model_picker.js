import { button, element, field, setOptions } from "./components.js";
import { providers } from "./local_ai.js";
import { gpuPicker, modelSearch } from "./model_controls.js";
import { pathOption } from "./model_paths.js";
import { readRewrite, requestLocalAI, saveRewrite } from "./rewrite_store.js";

const visionNotes = {ready:"sees images", projector:"needs a projector to see images"};
const fileName = path => path.split(/[\\/]/).pop();

// One list of GGUF files, ComfyUI text encoders and inference servers, for the selection menu and Zen.
export function modelPicker(api, changed) {
    const source = field("select", "Model source", {onchange:() => load()});
    setOptions(source, [["This computer", "host"], ...providers.filter(([, id]) => id !== "native")]);
    const rescan = button("Rescan", () => load(true), {title:"Look for new models"});
    const list = field("select", "Model", {onchange:choose});
    const layers = element("input", {type:"number", max:256, onchange:saveDevice});
    const gpu = element("label", {}, "Run on ", layers);
    const encoderType = field("select", "Encoder type", {onchange:saveEncoder,
        title:"How ComfyUI loads this encoder. Keep krea2 for Qwen3-VL."});
    const encoder = element("label", {}, "Encoder type ", encoderType);
    const note = element("small", {role:"status"});
    const options = element("div", {className:"pe-model-options"}, gpu, encoder);
    const box = element("div", {className:"pe-model-picker", hidden:true, role:"group", ariaLabel:"Choose a model"},
        element("div", {className:"pe-model-source"}, element("label", {}, "Models from ", source), rescan, note),
        list, options);
    const device = gpuPicker(layers, readRewrite("model")?.layers ?? 0);
    const resetSearch = modelSearch(list, 8);
    const usesComfy = () => readRewrite("engine") === "comfy";
    let native = {}, comfy = {}, scan = 0, listed;

    function config() {
        const saved = readRewrite(usesComfy() ? "comfyModel" : "model");
        return saved?.model ? saved : null;
    }
    const abilities = current => (current?.provider === "comfy" ? comfy.details : native.entries)?.[current?.model] ?? current;

    function sync() {
        const current = config();
        list.value = current ? current.provider + ":" + current.model : "";
        gpu.hidden = current?.provider !== "native";
        encoder.hidden = current?.provider !== "comfy";
        device.reset(readRewrite("model")?.layers ?? 0);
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
    function saveEncoder() {
        save("comfyModel", {...config(), encoder_type:encoderType.value});
    }
    function choose() {
        const [, provider, model] = list.value.match(/^(\w+):(.+)$/s) ?? [];
        if (!provider) return;
        const vision = (provider === "comfy" ? comfy.details : native.entries)?.[model]?.vision;
        if (provider === "comfy") return save("comfyModel", {provider, model, encoder_type:encoderType.value, vision});
        save("model", {provider, model, vision, label:native.entries?.[model]?.label ?? model,
            layers:readRewrite("model")?.layers ?? 0, context:readRewrite("model")?.context});
    }

    async function request(provider, refresh) {
        const response = await requestLocalAI(api, {provider, action:"models", refresh}, {cache:"no-store"});
        const data = await response.json();
        if (!response.ok) throw Error(data.error || "Could not list models (HTTP " + response.status + ").");
        return data;
    }
    function group(label, rows) {
        rows.sort((a, b) => (b.vision === "ready") - (a.vision === "ready") || a.name.localeCompare(b.name));
        return rows.length ? [element("optgroup", {label}, ...rows.map(row => {
            const text = [row.name, visionNotes[row.vision], row.note].filter(Boolean).join(" · ");
            return pathOption(text, row.id, row.path);
        }))] : [];
    }
    function hostGroups() {
        const files = (native.models ?? []).map(id => {
            const entry = native.entries?.[id] ?? {};
            return {...entry, id:"native:" + id, name:entry.path ? fileName(entry.path) : entry.label ?? id,
                writes:entry.writes !== false && entry.role !== "Embedding", note:entry.backend === "transformers" ? "CPU only" : ""};
        });
        const encoders = (comfy.models ?? []).map(name => ({...comfy.details?.[name], id:"comfy:" + name,
            name:fileName(name), path:comfy.paths?.[name], writes:comfy.details?.[name]?.writes !== false}));
        return [...group("GGUF and model folders", files.filter(row => row.writes)),
            ...group("ComfyUI text encoders", encoders.filter(row => row.writes)),
            ...group("Probably can’t write text", [...files, ...encoders].filter(row => !row.writes))];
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
        let groups;
        if (server === "host") {
            const found = await Promise.all([attempt("native"), attempt("comfy")]);
            if (revision !== scan) return;
            [native, comfy] = found;
            groups = hostGroups();
            const type = readRewrite("comfyModel")?.encoder_type, types = comfy.encoder_types ?? [];
            setOptions(encoderType, types.map(name => [name, name]));
            encoderType.value = types.includes(type) ? type : types.includes("krea2") ? "krea2" : types[0] ?? "";
            forgetMissing();
        } else {
            const {models = []} = await attempt(server);
            if (revision !== scan) return;
            groups = group(source.selectedOptions[0].text, models.map(name => ({name, id:server + ":" + name})));
        }
        listed = server;
        resetSearch();
        list.replaceChildren(...groups);
        note.textContent = errors.join(" ") || (list.options.length ? list.options.length + " models" : "No models found.");
        rescan.disabled = false;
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
        if (listed !== source.value) load();
        box.querySelector("input[type=search]").focus();
    }
    box.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        box.dispatchEvent(new Event("dismiss"));
    });
    return {
        box, config, load, options, sync, toggle, usesComfy,
        catalog:() => comfy,
        projectors:() => native.projectors ?? {},
        // "ready", "projector", "" for text only, or undefined when unknown.
        vision:() => abilities(config())?.vision,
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
