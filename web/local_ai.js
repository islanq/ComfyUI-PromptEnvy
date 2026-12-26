import {createModal, loadUIStyles, styleClose} from "./ui.js";
import {stashSelection} from "./stash_store.js";
import {modelOption, pathOption, updatePathTooltip} from "./model_paths.js";
import { referencePanel, visionTemplates } from "./vision.js";
import { savedAt, saveLocation } from "./save_notice.js";
// Keep only the current batch in the open editor. Never log prompt text.
function modelDebug(anchor, editorLayout) {
    const button = document.createElement("button");
    button.textContent = "Debug";
    button.title = "Inspect the last model input before backend tokenization";
    const stylesReady = loadUIStyles();
    const view = createModal("Local AI Debug", "pe-model-debug", "Close debug");
    const grip = view.querySelector("header");
    grip.querySelector("strong").textContent = "Local AI · Debug";
    const constrain = movableGrip(view, grip);
    view.addEventListener("close", () => {
        window.removeEventListener("resize", constrain);
        view.remove();
    });
    const text = document.createElement("pre");
    const resize = document.createElement("div");
    resize.title = "Drag to resize";
    resize.textContent = "◢";
    resize.className = "pe-modal-resize";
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
    anchor.before(button);
    const batch = [];
    button.onclick = async () => {
        await stylesReady;
        if (!button.isConnected || view.open) return;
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
        document.body.append(view);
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
    };
    return {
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

export function openLocalAI(api, field, side, results, drag, apply, editorLayout) {
    const panel = document.createElement("dialog");
    panel.className = "pe-editor pe-lists pe-ai";
    panel.style.cssText = "width:min(860px,94vw);height:min(780px,90dvh);overflow:auto";
    panel.innerHTML = `<header><strong>Local AI · ${side}</strong><button>Done</button></header>
        <p>Runs on the ComfyUI host. Use trusted files and check server forwarding before sending private text.</p>
        <div><select aria-label="AI provider"><option value="native">ComfyUI folders</option><option value="ollama">Ollama</option>
        <option value="lmstudio">LM Studio</option><option value="llamacpp">llama.cpp</option></select>
        <button>Discover models</button></div>
        <div data-native>
            <label>Context <input type="number" min="512" max="32768" value="2048" style="width:6em"></label>
            <label>GGUF <input type="number" min="-1" max="256" value="0" style="width:5em"></label>
            <small>Unload after each request</small>
            <details style="min-height:0"><summary>Model folders and backends</summary>
            <p>For extra folders add one absolute path per line to PromptEnvy’s user/ai_paths.txt, then discover again. Hugging Face runs on CPU.</p>
            <div style="white-space:pre-line;overflow-wrap:anywhere;max-height:120px;overflow:auto"></div></details>
        </div>
        <label>Prompt<textarea aria-label="AI prompt" maxlength="8192"></textarea></label>
        <label>Candidate tags · rank up to 32, expand with the first 8<textarea aria-label="Candidate tags" style="height:64px"></textarea></label>
        <div><select aria-label="Embedding model"></select> <button>Rank tags</button></div>
        <small></small>
        <div><select aria-label="Chat model"></select> <select aria-label="Compare model"></select>
        <label><input type="checkbox" data-thinking> Thinking</label><button>Expand prompt</button></div>
        <p role="status"></p><section style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:12px"></section>`;
    const [provider, embed, chat, compare] = panel.querySelectorAll("select");
    const [done, discover, rank, expand] = panel.querySelectorAll("button");
    const debug = modelDebug(done, editorLayout);
    const [prompt, candidates] = panel.querySelectorAll("textarea");
    const status = panel.querySelector("[role=status]");
    const evidence = panel.querySelector("small");
    const outputs = panel.querySelector("section");
    const original = field.value;
    prompt.value = original;
    candidates.value = results.slice(0, 32).map(r => r.tag).join(", ");
    for (const select of [embed, chat, compare]) select.style.maxWidth = "100%";
    const native = panel.querySelector("[data-native]");
    const [context, layers] = native.querySelectorAll("input");
    const device = gpuPicker(layers, readRewrite("model")?.layers ?? 0);
    const searches = [embed, chat, compare].map(modelSearch);
    let entries = {};
    function populate(models) {
        searches.forEach(reset => reset());
        for (const [select, label] of [[embed,"Embedding model"], [chat,"Chat model"], [compare,"Compare (optional)"]]) {
            select.replaceChildren(new Option(label, ""));
            const role = select === embed ? "Embedding" : "Chat";
            const preferred = id => entries[id]?.role === role;
            for (const id of [...models].sort((a,b) => preferred(b) - preferred(a)))
                select.add(modelOption(entries[id], id));
        }
    }
    function ready() {
        rank.disabled = !embed.value;
        expand.disabled = !chat.value;
    }
    function reset() {
        native.hidden = provider.value !== "native";
        entries = {};
        populate([]);
        ready();
        status.textContent = "Start your inference server, then discover models.";
    }
    provider.onchange = () => {
        reset();
        if (!native.hidden) discover.click();
    };
    embed.onchange = ready;
    chat.onchange = context.onchange = layers.onchange = () => {
        ready();
        if (chat.value) saveRewrite("model", {provider:provider.value, model:chat.value,
            label:chat.selectedOptions[0].text, context:Number(context.value), layers:device.value()});
    };
    candidates.oninput = prompt.oninput = () => { evidence.textContent = ""; outputs.replaceChildren(); };
    done.onclick = () => panel.close();
    panel.onclose = () => panel.remove();
    async function call(action, payload = {}) {
        const response = await api.fetchApi("/promptenvy/local-ai", {
            method:"POST", headers:{"Content-Type":"application/json"},
            body:JSON.stringify({provider:provider.value, action, debug:true, ...payload,
                ...(native.hidden ? {} : {context:Number(context.value), layers:device.value()})}),
        });
        const result = await debug.response(response);
        if (!response.ok) {
            const error = Error(result.error || "Local request failed.");
            debug.add({...result, error:error.message}, {provider:provider.value, action, ...payload}, response.status);
            error.logged = true;
            throw error;
        }
        debug.add(result);
        return result;
    }
    async function run(task) {
        debug.reset();
        const controls = [discover, rank, expand, provider, embed, chat, compare, prompt, candidates, context, layers, device.select];
        controls.forEach(el => el.disabled = true);
        status.textContent = "Waiting for the local server…";
        try { await task(); }
        catch (error) {
            if (!error.logged) debug.add({error:error.message}, {provider:provider.value});
            status.textContent = error.message;
        }
        finally {
            controls.forEach(el => el.disabled = false);
            ready();
        }
    }
    discover.onclick = () => run(async () => {
        populate([]);
        const {models, entries:files, roots, missing} = await call("models");
        entries = files || {};
        if (roots) native.querySelector("details div").textContent = roots.join("\n");
        populate(models);
        const warnings = [];
        if (missing?.includes("llama_cpp")) warnings.push("GGUF requires llama-cpp-python in ComfyUI Python.");
        if (missing?.includes("transformers")) warnings.push("Hugging Face requires transformers.");
        status.textContent = [models.length + " models found.", ...warnings, models.length ?
            "Role labels are estimates. Select a model for each task." :
            native.hidden ? "Load a model on the server." : "Check Model folders and backends."].join(" ");
    });
    function tags() {
        return [...new Set(candidates.value.split(",").map(t => t.trim()).filter(Boolean))];
    }
    rank.onclick = () => run(async () => {
        const terms = tags();
        const data = await call("rank", {model:embed.value, prompt:prompt.value, tags:terms});
        const ordered = terms.map((tag,i) => ({tag, score:data.scores[i]})).sort((a,b) => b.score - a.score);
        candidates.value = ordered.map(t => t.tag).join(", ");
        evidence.textContent = (entries[embed.value]?.label || embed.value) + " · " + ordered.slice(0,8).map(t => t.tag + " " + t.score.toFixed(2)).join(" · ");
        outputs.replaceChildren();
        status.textContent = data.dimensions + " dimensions · Ranked by cosine similarity. Expansion uses the first eight tags.";
    });
    expand.onclick = () => run(async () => {
        outputs.replaceChildren();
        const input = {thinking:panel.querySelector("[data-thinking]").checked, prompt:prompt.value, tags:tags().slice(0,8), side};
        for (const model of new Set([chat.value, compare.value].filter(Boolean))) {
            if (!panel.open) return;
            status.textContent = "Running " + (entries[model]?.label || model) + "…";
            const result = await call("expand", {...input, model});
            const card = document.createElement("div");
            card.style.cssText = "min-width:0;overflow-wrap:anywhere";
            card.innerHTML = "<strong></strong><textarea aria-label='Expanded prompt'></textarea><button>Replace template</button>";
            card.querySelector("strong").textContent = (entries[model]?.label || model) + " · " + result.seconds + " s" +
                (result.tokens == null ? "" : " · " + result.tokens + " output tokens");
            const text = card.querySelector("textarea");
            text.value = result.text;
            if (result.reasoning) card.append(thinkingBox(result.reasoning));
            card.querySelector("button").onclick = () => {
                if (field.value !== original || field.disabled || field.readOnly || !text.value.trim()) {
                    status.textContent = "Check the template and preview before replacing.";
                    return;
                }
                panel.close();
                apply(text.value);
            };
            outputs.append(card);
        }
        status.textContent = "Review wording, wildcards and LoRA syntax before replacing the template.";
        outputs.scrollIntoView({block:"nearest"});
    });
    reset();
    document.body.append(panel);
    panel.showModal();
    nativeMonitor(panel, api, status);
    drag(panel);
    discover.click();
}

const rewriteMemory = {};
function saveRewrite(key, value) {
    rewriteMemory[key] = value;
    try { localStorage.setItem("PromptEnvy.Rewrite." + key, JSON.stringify(value)); } catch {}
}
function readRewrite(key) {
    try { return JSON.parse(localStorage.getItem("PromptEnvy.Rewrite." + key)) ?? rewriteMemory[key]; }
    catch { return rewriteMemory[key]; }
}

function editSystemPrompt(api, zen) {
    const field = zen.querySelector('[aria-label="System prompt"]');
    const notice = zen.querySelector("[data-system-location]");
    const save = zen.querySelector("[data-save-system]");
    const reset = zen.querySelector("[data-reset-system]");
    field.value = readRewrite("systemPrompt") ?? "";
    let revision = 0, loading = true;
    field.addEventListener("input", () => {
        revision++;
        notice.textContent = "";
    });

    async function request(body) {
        const response = await api.fetchApi("/promptenvy/system-prompt", {
            method:"POST", headers:{"Content-Type":"application/json"},
            body:JSON.stringify(body), signal:AbortSignal.timeout(15000),
        });
        const data = await response.json();
        if (!response.ok) throw Error(data.error || "Could not access the system prompt file.");
        return {response, prompt:data.prompt};
    }

    request({action:"load"}).then(({response, prompt}) => {
        if (!zen.isConnected || revision) return;
        if (prompt != null) {
            field.value = prompt;
            notice.textContent = "Saved in " + saveLocation(response);
        } else if (field.value) {
            notice.textContent = "This draft came from browser storage. Save it to your ComfyUI profile.";
        }
    }).catch(error => {
        if (zen.isConnected && !revision) notice.textContent = error.message;
    }).finally(() => { loading = false; });

    async function persist(prompt, restore = false) {
        revision++;
        save.disabled = reset.disabled = field.readOnly = true;
        notice.textContent = "Saving…";
        try {
            const {response} = await request({action:"save", prompt});
            try { localStorage.removeItem("PromptEnvy.Rewrite.systemPrompt"); } catch {}
            if (!zen.isConnected) return;
            field.value = prompt;
            notice.textContent = (restore ? "Default restored. " : "") + "Saved to " + saveLocation(response);
            savedAt(response);
        } catch (error) {
            notice.textContent = error.message;
        } finally {
            save.disabled = reset.disabled = field.readOnly = false;
        }
    }

    save.onclick = () => persist(field.value);
    reset.onclick = () => persist("", true);
    return {field, loading:() => loading && !revision};
}

export function protectRewrite(text, start, end) {
    const parts = [], stack = [];
    let cursor = start, prompt = "", left;
    const invalid = () => { throw Error("Select complete, balanced prompt expressions."); };
    if (/@@PE/i.test(text)) invalid();
    for (const match of text.matchAll(/\\[\s\S]|__[^_\n]+(?:_[^_\n]+)*__|<[^<>\n]+>|[()[\]{}<>]/g)) {
        const token = match[0], right = match.index + token.length;
        if (!stack.length) left = match.index;
        if (left >= end) break;
        if (token.length === 1) {
            const index = "([{".indexOf(token);
            if (index >= 0) stack.push(")]}"[index]);
            else if (stack.pop() !== token && right > start) invalid();
        }
        if (stack.length || right <= start) continue;
        if (left < start || right > end) invalid();
        prompt += text.slice(cursor, left) + "@@PE" + parts.length + "@@";
        parts.push(text.slice(left, right));
        cursor = right;
    }
    if (stack.length) invalid();
    prompt += text.slice(cursor, end);
    function restore(value) {
        let index = 0;
        const plain = value.replace(/@@PE\d+@@/g, "");
        const result = value.replace(/@@PE\d+@@/g, marker => {
            if (marker !== "@@PE" + index + "@@") invalid();
            return parts[index++];
        });
        if (index !== parts.length || /@@|__|[\\()[\]{}<>]/.test(plain) || !result.trim())
            throw Error("The model changed prompt syntax. Try regenerating.");
        return result;
    }
    return {prompt, restore, protected:parts.length > 0};
}

export function attachRewrite(dialog, templates, fields, api, checkpoint, count, editorLayout, scriptSettings, {quick = false, surrounding = {}} = {}) {
    const panel = document.createElement("div");
    panel.className = "pe-rewrite";
    panel.popover = "auto";
    panel.style.width = "min(490px,95vw)";
    panel.style.maxHeight = "50dvh";
    panel.innerHTML = '<button>Rewrite</button><button>Expand</button><button>Condense</button>' +
        '<button>Alternatives</button><button>Custom</button><button>Model</button><button>Cancel</button>' +
        '<div hidden><select aria-label="Rewrite provider"><option value="native">ComfyUI folders</option>' +
        '<option value="ollama">Ollama</option><option value="lmstudio">LM Studio</option>' +
        '<option value="llamacpp">llama.cpp</option></select><button>Discover</button>' +
        '<select style="max-width:100%" aria-label="Rewrite model"></select></div>' +
        '<div hidden><textarea style="width:95%" placeholder="Describe the edit"></textarea>' +
        '<select style="max-width:48%" aria-label="Saved instructions"></select><button>Save</button><button>Remove</button><button>Run</button></div>' +
        '<small role="status"></small><div data-rewrites></div>';
    dialog.append(panel);
    const [settings, custom] = panel.querySelectorAll("div");
    const [provider, model, presets] = panel.querySelectorAll("select");
    const instructions = custom.querySelector("textarea");
    const status = panel.querySelector("small"), results = panel.querySelector("[data-rewrites]");
    const [rewrite, expand, condense, alternatives, edit, setup, cancel, discover, save, remove, run] = panel.querySelectorAll("button");
    const debug = modelDebug(cancel, editorLayout);
    let active, controller;
    const refreshMonitor = nativeMonitor(panel, api, status, () => { if (active) position(); });
    function position() {
        if (zen) return;
        const box = active.field.getBoundingClientRect();
        panel.style.left = Math.max(4, Math.min(box.left, innerWidth - panel.offsetWidth - 6)) + "px";
        panel.style.top = Math.max(4, Math.min(box.bottom + 4, innerHeight - panel.offsetHeight - 8)) + "px";
    }
    const zenButton = document.createElement("button");
    zenButton.textContent = "Zen";
    zenButton.title = "Open the full rewrite workspace";
    setup.before(zenButton);
    let zen;
    function leaveZen() {
        if (!zen) return;
        // Disconnect before the shared popover returns to compact dimensions.
        zen.stopLayout();
        panel.style.width = "min(490px,95vw)";
        panel.style.height = "";
        panel.querySelector(".pe-zen-grip").remove();
        for (const key of ["margin","inset","position"]) panel.style.removeProperty(key);
        zen.remove();
        zen = null;
        setup.hidden = false;
        setup.style.display = "";
        refreshMonitor();
        panel.classList.remove("pe-zen", "pe-launch");
        zenButton.textContent = "Zen";
        for (const button of [rewrite, expand, condense, alternatives, edit, stash]) button.hidden = false;
    }
    zenButton.onclick = () => {
        if (zen && panel.classList.contains("pe-launch")) {
            panel.classList.remove("pe-launch");
            panel.querySelector(".pe-zen-grip").firstChild.textContent = "Zen - 🤖 Local AI Enhancement";
            zenButton.textContent = "Compact";
            zen.render();
            return;
        }
        if (zen) {
            leaveZen();
            position();
            return;
        }
        panel.style.width = "min(780px,95vw)";
        panel.style.removeProperty("inset");
        panel.classList.add("pe-zen");
        for (const button of [rewrite, expand, condense, alternatives, edit, stash]) button.hidden = true;
        const editingCustom = !custom.hidden;
        custom.hidden = true;
        zenButton.textContent = "Compact";
        zen = document.createElement("div");
        zen.className = "pe-zen-body";
        zen.innerHTML = `
            <div class="pe-zen-caption"><strong>Selected text</strong><small></small></div>
            <textarea aria-label="Selected text"></textarea>
            <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-context>
                Send surrounding text to the model (up to 240 characters per side)</label>
            <div class="pe-zen-caption"><strong>Final result</strong><small aria-live="polite"></small></div>
            <textarea readonly aria-label="Final result" placeholder="Choose a template or describe your edit, then generate."></textarea>
            <div hidden><b>Choices</b> · Hover to preview, click to select<div class="pe-zen-options"></div></div>
            <div class="pe-zen-caption"><strong>Instructions</strong>
            <select aria-label="Rewrite template"></select></div>
            <textarea aria-label="Custom instructions" placeholder="Describe your changes…"></textarea>
            <details data-system-prompt hidden>
                <summary>System prompt</summary>
                <textarea aria-label="System prompt" placeholder="You are an expert image generation prompt editor."></textarea>
                <button type="button" data-save-system>Save system prompt</button>
                <button type="button" data-reset-system>Restore default</button>
                <small>Replaces Zen’s default system message. The model still receives your editing instructions and selected text.</small>
                <p data-system-location role="status"></p>
            </details>
            <div class="pe-zen-actions" style="display:flex;align-items:center;flex-wrap:wrap;gap:6px"><button data-generate>Generate</button>
            <button disabled>Append</button><button disabled>Replace</button><span style="flex:1 1 auto"></span><button>Save preset</button></div>`;
        panel.append(zen);
        const systemSettings = editSystemPrompt(api, zen);
        const engineRow = document.createElement("div");
        engineRow.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap";
        engineRow.innerHTML = '<label>Inference engine <select data-engine><option value="local">PromptEnvy Local AI</option><option value="comfy">ComfyUI Text Generation</option></select></label>' +
            '<label data-comfy-model>Model <select aria-label="Native text encoder"></select></label>' +
            '<label data-comfy-type>Encoder type <select aria-label="Encoder type"></select></label>';
        zen.prepend(engineRow);
        const [engine, nativeModel, encoderType] = engineRow.querySelectorAll("select");
        const resetEncoderSearch = modelSearch(nativeModel);
        nativeModel.parentElement.style.flexDirection = "column";
        nativeModel.previousElementSibling.placeholder = "Search encoders · qwen 4b";
        const use = document.createElement("button");
        use.type = "button";
        use.textContent = "Use for scripts";
        use.title = "Save the selected TextGen or GGUF model as your default for local script calls";
        use.onclick = async () => {
            const comfy = engine.value === "comfy";
            const config = comfy ? zen.comfyConfig() : readRewrite("model");
            if (!config?.model || (!comfy && (config.provider !== "native" || !/\.gguf\b/i.test(config.label)))) {
                status.textContent = "Select a ComfyUI text encoder or a GGUF chat model first.";
                return;
            }
            const defaults = comfy ? {TextModel:config.model, EncoderType:config.encoder_type} :
                {GGUFModel:config.model, GGUFLayers:config.layers ?? 0};
            use.disabled = true;
            try {
                for (const [key, value] of Object.entries(defaults))
                    await scriptSettings.setSettingValue("PromptEnvy.Scripts." + key, value);
                status.textContent = "Saved default for " + (comfy ? "local.textGen" : "local.ggufGen");
                savedAt("Saved in the active ComfyUI profile · comfy.settings.json · PromptEnvy.Scripts");
            } catch (error) { status.textContent = error.message; }
            finally { use.disabled = false; }
        };
        engineRow.append(use);
        zen.engine = engine;
        engine.value = readRewrite("engine") === "comfy" ? "comfy" : "local";
        zenControls(panel, zen);
        const systemEditor = zen.querySelector("[data-system-prompt]");
        const systemToggle = document.createElement("input");
        systemToggle.type = "checkbox";
        systemToggle.checked = readRewrite("systemPromptEnabled") === true;
        const systemOption = document.createElement("label");
        systemOption.append(systemToggle, " Enable custom system prompt");
        const advanced = zen.querySelector(".pe-zen-options-panel details");
        advanced.querySelector(".pe-zen-row").append(systemOption);
        advanced.append(systemEditor);
        systemEditor.hidden = !systemToggle.checked;
        const warning = document.createElement("div");
        warning.hidden = true;
        warning.innerHTML = '<p role="status">Editing the system prompt is not recommended for most users. A custom prompt replaces Zen’s default system message.</p>' +
            '<div class="pe-zen-row"><button type="button">Cancel</button><button type="button">Enable</button></div>';
        systemEditor.before(warning);
        const [cancelOverride, enableOverride] = warning.querySelectorAll("button");
        function setSystemOverride(enabled) {
            warning.hidden = true;
            systemToggle.checked = enabled;
            saveRewrite("systemPromptEnabled", enabled);
            systemEditor.hidden = !enabled;
            systemEditor.open = enabled;
        }
        systemToggle.onchange = () => {
            if (systemToggle.checked) {
                systemToggle.checked = false;
                warning.hidden = false;
            } else {
                setSystemOverride(false);
            }
        };
        cancelOverride.onclick = () => { warning.hidden = true; };
        enableOverride.onclick = () => setSystemOverride(true);
        zen.systemPrompt = () => systemToggle.checked ? systemSettings.field.value : undefined;
        zen.systemPromptLoading = () => systemToggle.checked && systemSettings.loading();
        const rescan = document.createElement("button");
        rescan.textContent = "Discover";
        rescan.title = "Rescan ComfyUI text encoder folders";
        rescan.onclick = () => { if (!active.pending) syncEngine(true); };
        engineRow.insertBefore(rescan, use);
        let scan = 0;
        async function syncEngine(refresh = false) {
            const revision = ++scan;
            const workspace = zen;
            const comfy = engine.value === "comfy";
            for (const el of [nativeModel, encoderType]) el.parentElement.style.display = comfy ? "inline-flex" : "none";
            rescan.hidden = !comfy;
            setup.hidden = comfy;
            setup.style.display = comfy ? "none" : "";
            if (comfy) settings.hidden = true;
            zen.syncProvider();
            refreshMonitor();
            if (!comfy) return;
            rescan.disabled = nativeModel.disabled = encoderType.disabled = true;
            if (refresh) status.textContent = "Scanning text encoders…";
            try {
                const response = await api.fetchApi("/promptenvy/local-ai", {
                    method:"POST", headers:{"Content-Type":"application/json"},
                    cache:"no-store", body:JSON.stringify({provider:"comfy",action:"models",refresh})
                });
                const catalog = await debug.response(response);
                if (revision !== scan || zen !== workspace || engine.value !== "comfy") return;
                if (!response.ok) throw Error(catalog.error || "Native discovery failed.");
                zen.comfyCatalog = catalog;
                const config = readRewrite("comfyModel") || {};
                resetEncoderSearch();
                nativeModel.replaceChildren(new Option("Choose a text encoder",""), ...catalog.models.map(v => pathOption(v.split(/[\\/]/).pop(), v, catalog.paths?.[v] || v)));
                encoderType.replaceChildren(...catalog.encoder_types.map(v => new Option(v,v)));
                nativeModel.value = catalog.models.includes(config.model) ? config.model : "";
                if (refresh && config.model && !nativeModel.value) saveRewrite("comfyModel", {...config, model:""});
                if (refresh) status.textContent = catalog.models.length + " text encoders found.";
                encoderType.value = catalog.encoder_types.includes(config.encoder_type) ? config.encoder_type :
                    (catalog.encoder_types.includes("krea2") ? "krea2" : catalog.encoder_types[0]);
                nativeModel.disabled = encoderType.disabled = false;
                zen.syncProvider();
                refreshMonitor();
            } catch (error) {
                if (revision === scan && zen === workspace) {
                    debug.add({error:error.message}, {provider:"comfy", action:"models"});
                    status.textContent = error.message;
                }
            } finally {
                if (revision === scan) rescan.disabled = false;
            }
        }
        nativeModel.onchange = encoderType.onchange = () => {
            saveRewrite("comfyModel", {provider:"comfy", model:nativeModel.value, encoder_type:encoderType.value});
            refreshMonitor();
        };
        engine.onchange = () => {
            if (active.pending) { engine.value = readRewrite("engine") || "local"; return; }
            saveRewrite("engine", engine.value);
            syncEngine();
        };
        zen.comfyConfig = () => nativeModel.disabled || !nativeModel.value ? null :
            ({provider:"comfy",model:nativeModel.value,encoder_type:encoderType.value,...zen.nativeOptions()});
        const ready = syncEngine();
        const [source, output, command] = zen.querySelectorAll("textarea");
        const [contextLabel, tokens] = zen.querySelectorAll("small");
        const contextual = document.createElement("div");
        contextual.style.cssText = "display:flex;gap:10px;align-items:center;flex-wrap:nowrap;overflow-x:auto;white-space:nowrap";
        contextual.innerHTML = '<label style="display:inline-flex;flex-direction:row;align-items:center;gap:6px;white-space:nowrap"><input type="checkbox" style="width:auto;flex:0 0 auto;margin:0"> Show surrounding text in the result</label>' +
            '<label>Before: <input type="number" min="0" max="8192" step="25" style="width:5em" aria-label="Characters before"></label>' +
            '<label>After: <input type="number" min="0" max="8192" step="25" style="width:5em" aria-label="Characters after"></label>';
        const [contextualToggle, beforeLength, afterLength] = contextual.querySelectorAll("input");
        const viewKey = quick ? "quickContextualView" : "contextualView";
        const savedView = readRewrite(viewKey) || {};
        contextualToggle.checked = savedView.enabled !== false;
        beforeLength.value = savedView.before ?? 240;
        afterLength.value = savedView.after ?? 240;
        const contextualOutput = document.createElement("div");
        contextualOutput.setAttribute("role", "region");
        contextualOutput.setAttribute("aria-label", "Contextual finalized result");
        contextualOutput.style.cssText = "white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;min-height:5em;max-height:18em;padding:10px;border:1px solid var(--border-color,#555);border-radius:6px;background:var(--comfy-input-bg,#202020);color:var(--input-text,#ddd);font:inherit;line-height:1.65;user-select:text";
        output.before(contextual);
        output.after(contextualOutput);
        const lengthValue = input => Math.max(0, Math.min(8192, Math.trunc(Number(input.value) || 0)));
        function renderContextual(value) {
            const enabled = contextualToggle.checked;
            output.hidden = enabled;
            output.style.display = enabled ? "none" : "";
            contextualOutput.hidden = !enabled;
            contextualOutput.style.display = enabled ? "block" : "none";
            beforeLength.disabled = afterLength.disabled = !enabled;
            for (const input of [beforeLength, afterLength]) {
                input.parentElement.hidden = !enabled;
                input.parentElement.style.display = enabled ? "inline-flex" : "none";
                input.parentElement.style.flexDirection = "row";
                input.parentElement.style.alignItems = "center";
                input.parentElement.style.gap = "4px";
            }
            contextualOutput.replaceChildren();
            if (!enabled || value == null || !active) return;
            const context = surrounding[active.side] || {};
            const before = (context.before || "") + active.original.slice(0, active.start);
            const after = active.original.slice(active.end) + (context.after || "");
            const left = lengthValue(beforeLength), right = lengthValue(afterLength);
            // Keep character budgets, but never show a word cut by the outer preview boundary.
            let prefix = left ? before.slice(-left) : "";
            let suffix = after.slice(0, right);
            const cut = before.length - prefix.length;
            if (cut > 0 && /\S/u.test(before[cut - 1]) && /^\S/u.test(prefix))
                prefix = prefix.replace(/^\S+/u, "");
            if (suffix.length < after.length && /\S/u.test(after[suffix.length]) && /\S$/u.test(suffix))
                suffix = suffix.replace(/\S+$/u, "");
            const highlight = document.createElement("span");
            highlight.style.cssText = "background:#c5f5ce;color:#143b22;border-radius:3px;box-shadow:0 0 9px 2px #72e99b88;box-decoration-break:clone;-webkit-box-decoration-break:clone;padding:1px 2px";
            highlight.textContent = value;
            contextualOutput.append(
                document.createTextNode((before.length > prefix.length ? "…" : "") + prefix),
                highlight,
                document.createTextNode(suffix + (after.length > suffix.length ? "…" : ""))
            );
        }
        function changeContextual() {
            saveRewrite(viewKey, {enabled:contextualToggle.checked,
                before:lengthValue(beforeLength), after:lengthValue(afterLength)});
            const review = active?.review;
            renderContextual(review?.choices[review.displayed ?? review.selected]);
        }
        contextualToggle.onchange = changeContextual;
        beforeLength.oninput = afterLength.oninput = changeContextual;
        renderContextual(null);

        const [generateButton, append, replace, savePreset] = zen.querySelectorAll(".pe-zen-actions button");
        const picker = zen.querySelector('select[aria-label="Rewrite template"]');
        const list = zen.querySelector(".pe-zen-options");
        const thinking = thinkingBox("");
        list.parentElement.after(thinking);
        source.value = active.text ?? active.original.slice(active.start, active.end);
        const applySource = document.createElement("button");
        applySource.type = "button";
        applySource.textContent = "Apply text";
        applySource.title = "Replace the original selection with this edited text without running AI";
        applySource.className = "pe-button-primary";
        source.previousElementSibling.append(applySource);
        applySource.onclick = () => { if (!active?.pending) applySelection(source.value); };
        source.oninput = () => {
            if (!active) return;
            active.text = source.value;
            controller?.abort();
            active.pending = false;
            active.review = null;
            results.replaceChildren();
            debug.reset();
            status.textContent = "";
            zen.render();
        };
        contextLabel.textContent = active.side + (active.preview ? " preview" : " template");
        const templates = {
            Rewrite:"Improve clarity while preserving meaning.",
            Expand:"Add concrete visual details.",
            Condense:"Use fewer words while preserving key details.",
            Alternatives:"Generate at least three independently seeded alternatives.",
            Cinematic:"Describe the framing, lighting and atmosphere in cinematic language. Keep the subject and action.",
            "Prompt tags":"Convert the selection to concise comma-separated visual tags.",
            "Natural language":"Turn the selection into a fluent visual description without adding new subjects.",
            ...visionTemplates,
            Custom:"",
        };
        for (const name of Object.keys(templates)) picker.add(new Option(name, name));
        const saved = document.createElement("optgroup");
        saved.label = "Saved instructions";
        picker.append(saved);
        function populateSaved() {
            saved.replaceChildren(...[...presets.options].slice(1).map(o => new Option(o.text, "saved:" + o.value)));
        }
        populateSaved();
        picker.onchange = () => {
            command.value = templates[picker.value] ?? presetText(picker.value.slice(6));
            generateButton.textContent = "Generate";
            if (picker.value === "Custom") command.focus();
        };
        picker.value = editingCustom ? "Custom" : active.mode || "Rewrite";
        picker.onchange();
        if (picker.value === "Custom") command.value = instructions.value;
        const initial = readRewrite("defaultInstruction");
        if (!editingCustom && active.start !== active.end && initial?.text) {
            picker.value = templates[initial.mode] === initial.text ? initial.mode : "Custom";
            command.value = initial.text;
        }
        const makeDefault = document.createElement("button");
        makeDefault.type = "button";
        makeDefault.textContent = "Set as default";
        makeDefault.title = "Use these instructions for future text selections in Zen on this browser.";
        makeDefault.onclick = () => {
            if (!command.value.trim() && !zen.systemPrompt()?.trim()) return command.focus();
            const key = "PromptEnvy.Rewrite.defaultInstruction";
            try {
                localStorage.setItem(key, JSON.stringify({mode: picker.value, text: command.value}));
                status.textContent = "Default instruction saved in browser local storage · " + key;
            } catch {
                status.textContent = "Could not save default instruction. Check browser storage.";
            }
        };
        picker.after(makeDefault);
        command.oninput = () => {
            picker.value = "Custom";
            generateButton.textContent = "Generate";
        };
        zen.references = referencePanel(zen, engineRow, api, picker, active.start === active.end);
        zen.refreshPresets = () => {
            const previous = picker.value;
            populateSaved();
            if ([...picker.options].some(option => option.value === previous)) picker.value = previous;
            else picker.value = "Custom";
        };
        zen.selectPreset = name => { picker.value = "saved:" + name; };
        const updatePreset = document.createElement("button");
        const deletePreset = document.createElement("button");
        updatePreset.textContent = "Update preset";
        deletePreset.textContent = "Delete preset";
        savePreset.after(updatePreset, deletePreset);
        generateButton.style.setProperty("background", "#287a45", "important");
        generateButton.style.setProperty("color", "#fff", "important");
        deletePreset.style.setProperty("background", "#963737", "important");
        deletePreset.style.setProperty("color", "#fff", "important");
        let selectedPreset = picker.value.startsWith("saved:") ? picker.value.slice(6) : "";
        picker.addEventListener("change", () => {
            selectedPreset = picker.value.startsWith("saved:") ? picker.value.slice(6) : "";
        });
        zen.selectPreset = name => { picker.value = "saved:" + name; selectedPreset = name; };
        savePreset.onclick = () => {
            if (!active.pending) editPreset("save", "", command.value);
        };
        updatePreset.onclick = () => {
            if (active.pending) return;
            if (!command.value.trim()) { command.focus(); return; }
            if (!savedPresets.length) { status.textContent = "No saved presets to update."; return; }
            const value = command.value;
            const popup = document.createElement("dialog");
            popup.className = "pe-update-preset";
            popup.setAttribute("aria-label", "Update preset");
            popup.style.cssText = `
                position:fixed!important;inset:0!important;margin:auto!important;
                box-sizing:border-box;resize:both!important;overflow:auto;
                width:min(460px,90vw);height:min(270px,90dvh);
                min-width:min(300px,95vw);min-height:min(200px,95dvh);
                max-width:96vw;max-height:96dvh;padding:0 18px 18px;
                background:var(--comfy-menu-bg,#222);color:var(--input-text,#eee);
                border:1px solid var(--border-color,#555);border-radius:8px`;
            popup.innerHTML = '<form method="dialog" style="display:grid;grid-template-columns:minmax(0,1fr);gap:12px"><strong>Update preset</strong><label>Choose an existing preset<select aria-label="Preset to update" style="display:block;width:100%;margin-top:6px"></select></label><small>Replace the selected preset with the current instructions.</small><div style="display:flex;justify-content:flex-end;gap:8px"><button value="cancel">Cancel</button><button value="update">Update preset</button></div></form>';
            const title = popup.querySelector("strong");
            title.style.cssText = "position:sticky;top:0;padding:16px 0 6px;cursor:grab;touch-action:none;user-select:none;background:var(--comfy-menu-bg,#222)";
            const constrain = movableGrip(popup, title);
            const target = popup.querySelector("select");
            for (const entry of savedPresets) target.add(new Option(entry.name, entry.name));
            if (savedPresets.some(entry => entry.name === selectedPreset)) target.value = selectedPreset;
            popup.addEventListener("close", async () => {
                window.removeEventListener("resize", constrain);
                const confirmed = popup.returnValue === "update", name = target.value;
                popup.remove();
                if (!confirmed || !active || active.pending) return;
                try {
                    await presetRequest("update", {name, old_name:name, instructions:value.trim()});
                    presets.value = name;
                    zen?.selectPreset?.(name);
                } catch (error) { status.textContent = error.message; }
            }, {once:true});
            panel.append(popup);
            popup.showModal();
            editorLayout(popup, "PromptEnvy.updatePreset.layout.v1", false);
            constrain();
            window.addEventListener("resize", constrain);
        };
        deletePreset.onclick = async () => {
            if (!active.pending) await editPreset("delete", selectedPreset, command.value);
        };
        generateButton.onclick = () => {
            if (active.pending) return;
            if (!command.value.trim() && !zen.systemPrompt()?.trim()) return command.focus();
            const mode = ["Rewrite","Expand","Condense","Alternatives"].includes(picker.value) ? picker.value : "Custom";
            if (mode === "Custom") instructions.value = command.value;
            generate(mode);
        };
        command.onkeydown = e => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                generateButton.click();
            }
        };
        zen.render = () => {
            generateButton.disabled = source.disabled = !!active.pending;
            applySource.disabled = !!active.pending || source.value === active.original.slice(active.start, active.end);
            const review = active.review;
            generateButton.textContent = review ? "Regenerate" : "Generate";
            if (!review) list.replaceChildren();
            list.parentElement.hidden = !review || (review.choices.length < 2 && !panel.classList.contains("pe-launch"));
            replace.disabled = append.disabled = !review;
            output.value = tokens.textContent = "";
            renderContextual(null);
            thinking.hidden = true;
            if (!review) return;
            const {choices, apply, notes} = review;
            generateButton.textContent = "Regenerate";
            append.hidden = review.protected;
            replace.onclick = () => apply(choices[review.selected], false);
            append.onclick = () => apply(choices[review.selected], true);
            const caption = () => {
                const index = review.displayed;
                tokens.textContent = (index === review.selected ? "Selected " : "Preview ") +
                    (index + 1) + " / " + choices.length + " · " + notes[index].textContent;
            };
            const show = index => {
                review.displayed = index;
                output.value = choices[index];
                renderContextual(choices[index]);
                output.scrollTop = 0;
                for (const [i, el] of [...list.children].entries()) {
                    el.dataset.preview = String(i === index);
                    el.setAttribute("aria-pressed", String(i === review.selected));
                }
                thinking.hidden = !review.reasoning[index];
                thinking.lastElementChild.textContent = review.reasoning[index] || "";
                caption();
            };
            zen.refreshTokens = caption;
            list.onmouseleave = () => show(review.selected);
            choices.forEach((value, i) => {
                if (i < list.children.length) return;
                const card = document.createElement("button");
                card.type = "button";
                const duplicate = choices.indexOf(value);
                card.dataset.choice = "Choice " + (i+1) + (review.seeds[i] == null ? "" : " · Seed " + review.seeds[i]) +
                    (duplicate === i ? "" : " · Same as " + (duplicate+1));
                card.textContent = value;
                const preview = () => { if (review.displayed !== i) show(i); };
                const choose = () => { review.selected = i; show(i); };
                card.addEventListener("mouseenter", preview);
                card.addEventListener("pointerover", preview);
                card.addEventListener("focus", preview);
                card.addEventListener("pointerdown", e => { if (e.button === 0 && e.pointerType === "mouse") choose(); });
                card.addEventListener("click", choose);
                list.append(card);
            });
            show(review.displayed ?? review.selected);
        };
        const grip = panel.querySelector(".pe-zen-grip");
        const exit = document.createElement("button");
        styleClose(exit, "Close Zen");
        exit.onpointerdown = event => event.stopPropagation();
        exit.onclick = close;
        grip.append(exit);
        zen.launch = async value => {
            const workspace = zen;
            picker.value = value;
            picker.onchange();
            if (!picker.value || picker.value === "Custom") return;
            if (engine.value === "comfy") await ready;
            if (workspace !== zen || !active) return;
            if (engine.value === "comfy" ? !zen.comfyConfig() : !readRewrite("model")) {
                status.textContent = "Choose a model in Zen first.";
                return;
            }
            panel.classList.add("pe-launch");
            grip.firstChild.textContent = "Launch · " + picker.selectedOptions[0].text;
            zenButton.textContent = "Open Zen";
            contextualToggle.checked = true;
            for (const el of [source.previousElementSibling, source, contextual.previousElementSibling,
                    ...(quick ? [contextual] : []), output, contextualOutput, list.parentElement, thinking, generateButton.parentElement])
                el.dataset.launchVisible = "";
            generateButton.click();
        };
        zen.render();
        zen.stopLayout = editorLayout(panel, "PromptEnvy.zen.layout.v1", false);
        zen.keepVisible();
        if (zen.engine.value !== "comfy" && !readRewrite("model")) setup.click();
    };
    function applySelection(value, append = false, signal) {
        if (!active) return;
        const {field, original, start, end, preview} = active;
        if (signal?.aborted || field.value !== original || field.disabled || field.readOnly) {
            status.textContent = "Prompt changed. Select the text again.";
            return;
        }
        close();
        if (preview) checkpoint();
        field.focus();
        field.setSelectionRange(append ? end : start, end);
        const insert = append && end > 0 ? ", " + value : value;
        // Keep the browser's native undo transaction when available.
        if (!document.execCommand?.("insertText", false, insert)) {
            field.setRangeText(insert, append ? end : start, end, "end");
            field.dispatchEvent(new Event("input", {bubbles:true}));
        }
    }
    function close() {
        controller?.abort();
        active = null;
        panel.hidePopover();
    }
    panel.onbeforetoggle = e => {
        if (e.newState === "closed") { leaveZen(); controller?.abort(); active = null; }
    };
    const stash = document.createElement("button");
    stash.type = "button";
    stash.textContent = "Add to stash";
    cancel.before(stash);
    stash.onclick = () => {
        if (!active || active.pending) return;
        const {field, preview, original} = active;
        if (field.value !== original || field.disabled || field.readOnly) return;
        const start = field.selectionStart, end = field.selectionEnd;
        if (start === end) return;
        try { stashSelection(original.slice(start, end)); }
        catch (error) { status.textContent = "Could not save to Stash. " + error.message; return; }
        close();
        if (preview) checkpoint();
        field.setRangeText("", start, end, "end");
        field.dispatchEvent(new Event("input", {bubbles:true}));
        field.focus();
    };
    cancel.onclick = close;
    cancel.hidden = true;
    zenButton.dataset.expand = "";
    const mini = document.createElement("div");
    mini.className = "pe-mini";
    mini.innerHTML = `<select aria-label="Instruction mode"><option>Quick Actions</option><option>User</option></select>
        <select aria-label="Instruction preset"></select>
        <button title="Launch" aria-label="Launch">🚀</button>
        <button title="Open Zen" aria-label="Open Zen">🧘</button><button></button>`;
    const [mode, choice] = mini.querySelectorAll("select");
    const [launchAction, openZen, dismiss] = mini.querySelectorAll("button");
    stash.title = stash.textContent;
    stash.setAttribute("aria-label", stash.title);
    stash.textContent = "📦";
    launchAction.before(stash);
    styleClose(dismiss, "Close selection menu");
    dismiss.onclick = close;
    panel.prepend(mini);
    mode.value = readRewrite("miniMode") || "Quick Actions";
    function choices() {
        const user = mode.value === "User";
        const items = user ? savedPresets.map(p => new Option(p.name, "saved:" + p.name)) :
            [rewrite, expand, condense, alternatives, edit].map(b => new Option(b.textContent, b.textContent));
        choice.replaceChildren(...items);
        if (!items.length) choice.add(new Option("Save a preset in Zen", ""));
        const previous = readRewrite("mini." + mode.value);
        if (items.some(item => item.value === previous)) choice.value = previous;
        launchAction.disabled = !items.length;
    }
    mode.onchange = () => { saveRewrite("miniMode", mode.value); choices(); };
    choice.onchange = () => saveRewrite("mini." + mode.value, choice.value);
    openZen.onclick = () => zenButton.click();
    launchAction.onclick = () => {
        if (!active || active.pending) return;
        zenButton.click();
        zen?.launch(choice.value);
    };
    dialog.addEventListener("close", close);
    function select(field, side, preview, {allowEmpty = false, range = [field.selectionStart, field.selectionEnd]} = {}) {
        if (document.activeElement !== field || field.readOnly || field.disabled || !dialog.open) return;
        const original = field.value;
        const raw = original.slice(...range);
        const text = raw.trim();
        if (!text && !allowEmpty) return close();
        const start = range[0] + raw.length - raw.trimStart().length;
        const end = start + text.length;
        if (active?.field === field && active.start === start && active.end === end && panel.matches(":popover-open")) return;
        controller?.abort();
        leaveZen();
        debug.reset();
        active = {field, side, preview, original, start, end};
        settings.hidden = custom.hidden = true;
        status.textContent = "";
        setup.title = readRewrite("model")?.label || "Choose a local chat model";
        results.replaceChildren();
        panel.showPopover();
        position();
    }
    for (const [side, template] of Object.entries(templates)) {
        for (const field of [template, fields[side]].filter(Boolean)) {
            const launch = document.createElement("button");
            launch.type = "button";
            launch.className = "pe-check";
            launch.textContent = quick ? "Local AI" : "Vision";
            launch.title = quick ? "Open Zen with the selected text or the full prompt" :
                "Open Zen at the cursor or with the selected text";
            const selectionRange = () => [field.selectionStart, field.selectionEnd];
            let pressedSelection;
            launch.onpointerdown = event => {
                if (event.button === 0) pressedSelection = {value:field.value, range:selectionRange()};
            };
            launch.onpointercancel = () => { pressedSelection = null; };
            launch.onmousedown = event => {
                if (event.button === 0) event.preventDefault();
            };
            launch.onclick = e => {
                e.preventDefault();
                let range = e.detail && pressedSelection?.value === field.value ? pressedSelection.range : selectionRange();
                pressedSelection = null;
                if (quick && range[0] === range[1]) range = [0, field.value.length];
                field.focus();
                select(field, side, field !== template, {allowEmpty:true, range});
                if (active?.field === field && !zen) zenButton.click();
                if (!quick) {
                    const refs = zen?.querySelector("details:has([data-strip])");
                    if (refs) refs.open = true;
                }
            };
            if (quick) field.previousElementSibling.append(launch);
            else field.closest("label")?.querySelector("output")?.before(launch);
            const show = () => { if (!zen) select(field, side, field !== template); };
            let dragging = false;
            field.addEventListener("pointerdown", event => {
                if (event.button !== 0) return;
                dragging = true;
                const finish = up => {
                    if (up.pointerId !== event.pointerId) return;
                    dragging = false;
                    window.removeEventListener("pointerup", finish, true);
                    window.removeEventListener("pointercancel", finish, true);
                    if (up.type === "pointerup") requestAnimationFrame(() => {
                        if (!dialog.open || !field.isConnected) return;
                        if (field.selectionStart !== field.selectionEnd) field.focus({preventScroll:true});
                        show();
                    });
                };
                window.addEventListener("pointerup", finish, true);
                window.addEventListener("pointercancel", finish, true);
            });
            field.addEventListener("select", () => { if (!dragging) show(); });
            field.addEventListener("input", () => { if (active?.field === field) close(); });
            field.addEventListener("keydown", e => {
                if (e.ctrlKey && e.shiftKey && e.code === "KeyR" && field.selectionStart !== field.selectionEnd) {
                    e.preventDefault();
                    e.stopPropagation();
                    show();
                    if (active?.field === field) generate("Rewrite");
                } else if (active?.field === field) close();
            });
        }
    }
    let savedPresets = [];
    const update = document.createElement("button");
    update.textContent = "Update";
    remove.textContent = "Delete";
    remove.before(update);
    async function presetRequest(action, payload = {}) {
        const response = await api.fetchApi("/promptenvy/ai-presets", {
            method:"POST", headers:{"Content-Type":"application/json"},
            body:JSON.stringify({action, ...payload}),
        });
        const data = await response.json();
        if (!response.ok) throw Error(data.error || "Preset request failed.");
        if (action === "save" || action === "update") savedAt(response);
        savedPresets = data.presets;
        listPresets();
    }
    function listPresets() {
        presets.replaceChildren(new Option("Saved instructions", ""));
        for (const entry of savedPresets) presets.add(new Option(entry.name, entry.name));
        choices();
        zen?.refreshPresets?.();
    }
    function presetText(name) {
        return savedPresets.find(entry => entry.name === name)?.instructions || "";
    }
    async function loadPresets() {
        try {
            const legacy = readRewrite("presets");
            if (Array.isArray(legacy) && legacy.length) {
                await presetRequest("migrate", {presets:legacy});
                saveRewrite("presets", []);
            } else await presetRequest("list");
        } catch (error) { status.textContent = error.message; }
    }
    presets.onchange = () => instructions.value = presetText(presets.value);
    async function editPreset(action, name, value) {
        try {
            if (action === "delete") {
                if (!name || !window.confirm("Delete preset " + name + "?")) return;
                await presetRequest(action, {name});
                return;
            }
            if (!value.trim()) throw Error("Enter instructions first.");
            if (action === "update" && !name) throw Error("Select a saved preset first.");
            const next = window.prompt("Preset name", name || value.trim().slice(0,85));
            if (!next?.trim()) return;
            await presetRequest(action, {name:next.trim(), old_name:name, instructions:value.trim()});
            presets.value = next.trim();
            if (zen) zen.selectPreset?.(next.trim());
        } catch (error) { status.textContent = error.message; }
    }
    save.onclick = () => editPreset("save", "", instructions.value);
    update.onclick = () => editPreset("update", presets.value, instructions.value);
    remove.onclick = () => editPreset("delete", presets.value, instructions.value);
    choices();
    loadPresets();
    async function request(body, use, runs = 1) {
        controller?.abort();
        const scanning = body.action === "models";
        if (!scanning) debug.reset();
        const current = controller = new AbortController();
        active.pending = true;
        if (!scanning) {
            active.review = null;
            results.replaceChildren();
        }
        zen?.render();
        status.textContent = scanning ? "Scanning models…" : "Waiting for local AI…";
        position();
        let pending = body;
        try {
            const failures = [];
            const batch = runs > 1 && ["native", "comfy"].includes(body.provider);
            for (let i = 0; i < (batch ? 1 : runs); i++) {
                const payload = body.sampling ? {...body, sampling:{...body.sampling,
                    seed:(body.sampling.seed + i) % 2147483648}} : body;
                pending = payload;
                if (runs > 1) status.textContent = batch ? "Generating " + runs + " choices…" : "Generating " + (i+1) + " of " + runs + "…";
                const response = await api.fetchApi("/promptenvy/local-ai", {
                    method:"POST", headers:{"Content-Type":"application/json"},
                    cache:"no-store", body:JSON.stringify({...payload, runs:batch ? runs : 1, debug:true}), signal:current.signal,
                });
                const data = await debug.response(response);
                if (current.signal.aborted) return;
                if (!response.ok && !data.retryable) {
                    const error = data.error || "Local request failed.";
                    debug.add({...data, error}, payload, response.status);
                    failures.push("Run " + (i + 1) + " · " + error);
                    continue;
                }
                for (const [index, row] of (batch && data.results || [data]).entries()) {
                    try {
                        if (row.error) throw Error(row.error);
                        use(row, current.signal, row.seed ?? payload.sampling?.seed);
                        debug.add(row, payload);
                    } catch (error) {
                        debug.add({...row, error:error.message}, payload, response.ok ? undefined : response.status);
                        failures.push("Run " + (i + index + 1) + " · " + error.message);
                    }
                }
            }
            if (!scanning || failures.length) status.textContent = failures.join(" ");
            if (!scanning && !failures.length && active.review && new Set(active.review.choices).size < active.review.choices.length)
                status.textContent = "Repeated wording detected. Check Sample and try a higher temperature.";
        } catch (error) {
            if (!current.signal.aborted) {
                debug.add({error:error.message}, pending);
                status.textContent = error.message;
            }
        }
        if (active && !current.signal.aborted) {
            active.pending = false;
            zen?.render();
            position();
        }
    }
    const gpu = document.createElement("label");
    gpu.innerHTML = 'GGUF <input type="number" min="-1" max="256" style="width:5em">';
    settings.append(gpu);
    const layerInput = gpu.querySelector("input");
    const device = gpuPicker(layerInput, 0);
    const clearSearch = modelSearch(model);
    layerInput.onchange = () => {
        const saved = readRewrite("model");
        if (saved?.provider === "native" && model.value === saved.model)
            saveRewrite("model", {...saved, layers:device.value()});
    };
    setup.onclick = () => {
        if (zen?.engine?.value === "comfy") return;
        settings.hidden = false;
        provider.value = readRewrite("model")?.provider || "native";
        discover.click();
    };
    provider.onchange = discover.onclick = () => {
        gpu.hidden = provider.value !== "native";
        device.reset(readRewrite("model")?.layers ?? 0);
        clearSearch();
        model.replaceChildren(new Option("Choose a chat model", ""));
        request({action:"models", provider:provider.value, refresh:true}, data => {
            for (const id of data.models) model.add(modelOption(data.entries?.[id], id));
            const saved = readRewrite("model");
            if (saved?.provider === provider.value && data.models.includes(saved.model)) model.value = saved.model;
            else if (saved?.provider === provider.value) {
                saveRewrite("model", null);
                setup.title = "Choose a model";
                refreshMonitor();
            }
            status.textContent = data.models.length ? data.models.length + " models found. Choose a model." : "No models found.";
        });
    };
    model.onchange = () => {
        if (!model.value) return;
        saveRewrite("model", {provider:provider.value, model:model.value, label:model.selectedOptions[0].text,
            layers:device.value(), context:readRewrite("model")?.context});
        zen?.syncProvider();
        setup.title = model.selectedOptions[0].text;
        settings.hidden = true;
        status.textContent = "Using " + setup.title;
        position();
    };
    edit.onclick = () => { custom.hidden = false; position(); instructions.focus(); };
    run.onclick = () => generate("Custom");
    for (const button of [rewrite, expand, condense, alternatives]) button.onclick = () => generate(button.textContent);

    function generate(mode) {
        if (zen?.systemPromptLoading()) {
            status.textContent = "Loading the custom system prompt. Try again shortly.";
            return;
        }
        const comfy = zen?.engine?.value === "comfy";
        const config = comfy ? zen.comfyConfig() : readRewrite("model");
        if (!config) {
            if (comfy) { status.textContent = "Choose a native text encoder first."; return; }
            return setup.click();
        }
        const {original, start, end, side} = active;
        const before = original.slice(0, start), after = original.slice(end);
        const text = active.text ?? original.slice(start, end);
        const edited = before + text + after;
        let mask;
        try { mask = protectRewrite(edited, start, start + text.length); }
        catch (error) { debug.reset(); debug.add({error:error.message}, config); status.textContent = error.message; position(); return; }
        settings.hidden = true;
        active.mode = mode;
        custom.hidden = !!zen || mode !== "Custom";
        const {provider, model, context, layers} = config;
        let references;
        try { references = zen?.references(config) || {}; }
        catch (error) { debug.reset(); debug.add({error:error.message}, config); status.textContent = error.message; return; }
        const params = zen?.sampling();
        if (zen && !params) return;
        const {runs = 1, thinking = false, ...sampling} = params || {};
        const independent = !!params && mode === "Alternatives";
        request({...references, provider, model, context:references.images ? Math.max(context || 0, 4096 * references.images.length) : context, layers, encoder_type:config.encoder_type, use_default_template:config.use_default_template, mtp:config.mtp, thinking, independent, sampling:params ? sampling : undefined, action:"rewrite", mode, side,
            instructions:mode === "Custom" ? instructions.value : "",
            system_prompt:zen?.systemPrompt(),
            prompt:mask.prompt, ...(zen?.querySelector("[data-context]").checked ?
                {include_context:true, before:before.slice(-240), after:after.slice(0,240)} : {})}, (data, signal, seed) => {
            const lines = mode === "Alternatives" && !independent ? data.text.split(/\r?\n/).filter(s => s.trim()).slice(0,3) : [data.text];
            const choices = lines.map(line => mask.restore(line.trim()));
            if ((before.trim() || after.trim()) && choices.some(value => [original.trim(), edited.trim()].includes(value.trim())))
                throw Error("The model repeated the full prompt. Try again with surrounding text off.");
            function apply(value, append) { applySelection(value, append, signal); }
            function add(tag, label, click) {
                const el = document.createElement(tag);
                el.textContent = label;
                if (click) el.onclick = click;
                results.append(el);
                return el;
            }
            if (!active.review) add("p", "Original · " + text);
            if (data.reasoning) results.append(thinkingBox(data.reasoning));
            const notes = choices.map(value => {
                add("p", value);
                add("button", "Replace", () => apply(value, false));
                if (!mask.protected) add("button", "Append", () => apply(value, true));
                return add("small", seed == null ? "" : "Seed " + seed);
            });
            if (!active.review) {
                active.review = {choices:[], seeds:[], reasoning:[], notes:[], apply, selected:0, protected:mask.protected};
                active.review.retry = add("button", "Regenerate", () => generate(mode));
            }
            active.review.choices.push(...choices);
            active.review.seeds.push(...choices.map(() => seed));
            active.review.notes.push(...notes);
            active.review.reasoning.push(...choices.map(() => data.reasoning));
            results.append(active.review.retry);
            zen?.render();
            count(edited, choices.map(value => ({text:before + value + after}))).then(({counts, family}) => {
                if (signal.aborted || !counts) return;
                notes.forEach((note, i) => note.textContent = (seed == null ? "" : "Seed " + seed + " · ") + family + " tokens · " + counts[0].tokens + " → " + counts[i+1].tokens);
                zen?.refreshTokens?.();
                position();
            });
        }, independent ? Math.max(3, runs) : runs);
    }
}

// Keep the native worker reachable even after a previous editor was dismissed.
function nativeMonitor(panel, api, anchor, reposition) {
    const bar = document.createElement("div");
    bar.style.cssText = "overflow-wrap:anywhere;font-size:12px;padding:4px 0";
    const label = document.createElement("span");
    const eject = document.createElement("button");
    eject.textContent = "Force eject";
    eject.title = "Stop this PromptEnvy native request on the ComfyUI host and release its model";
    eject.hidden = true;
    bar.className = "pe-monitor";
    const flip = document.createElement("button");
    flip.dataset.switch = "";
    flip.textContent = "‹ ›";
    flip.title = "Switch between Local AI and ComfyUI TextGen";
    flip.onclick = () => {
        saveRewrite("engine", readRewrite("engine") === "comfy" ? "local" : "comfy");
        refresh();
    };
    bar.append(label, eject);
    if (reposition) bar.append(flip);
    anchor.before(bar);
    let timer, revision = 0;
    const visible = () => panel.open || panel.matches(":popover-open");
    async function refresh(job) {
        const version = ++revision;
        clearTimeout(timer);
        if (!visible()) return;
        const comfy = (panel.querySelector("[data-engine]")?.value ?? (reposition && readRewrite("engine"))) === "comfy";

        if (job) {
            eject.disabled = true;
            label.textContent = "Stopping native worker… ";
        }
        try {
            const response = await api.fetchApi("/promptenvy/local-ai", {
                method:"POST", headers:{"Content-Type":"application/json"},
                body:JSON.stringify({provider:comfy ? "comfy" : "native", action:job ? "eject" : "status", job}),
                signal:AbortSignal.timeout(5000),
            });
            const data = await response.json();
            if (revision !== version || !visible()) return;
            if (!response.ok) throw Error(data.error || "Native status unavailable");
            const config = readRewrite("model");
            const name = comfy ? (data.model || panel.querySelector('[aria-label="Native text encoder"]')?.value || readRewrite("comfyModel")?.model || "No text encoder selected") : data.model || (config?.provider === "native" ?
                config.label?.split(" · ")[1] || config.label || config.model : config?.label || config?.model || "No local model selected");
            const phase = document.createElement("strong");
            phase.textContent = data.phase || "Idle";
            phase.style.color = ({Idle:"#a2abb5", Generating:"#55cc91", Embedding:"#55cc91",
                Ejecting:"#ff807a", Unloading:"#e7b65f"})[data.phase] || "#68b9fa";
            label.replaceChildren((comfy ? "ComfyUI Text Generation: " : "Native AI: ") + name + " · ", phase,
                comfy ? (data.seconds != null ? " · " + data.seconds + "s" : "") :
                data.job ? " · " + data.device + " · " + data.seconds + "s " : "");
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

function gpuPicker(input, initial) {
    const select = document.createElement("select");
    select.setAttribute("aria-label", "GGUF device");
    for (const text of ["CPU", "Partial GPU", "Full GPU"]) select.add(new Option(text, text));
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

function movableGrip(panel, grip) {
    grip.title = "Drag to move · Double-click to center";
    function place(x, y) {
        const box = panel.getBoundingClientRect();
        // Even on a small display let the body move aside while keeping the grip reachable.
        const visible = Math.min(200, box.width, innerWidth);
        const left = Math.max(visible - box.width, Math.min(innerWidth - visible, x));
        const top = Math.max(0, Math.min(innerHeight - grip.offsetHeight - 40, y));
        panel.style.setProperty("position", "fixed", "important");
        panel.style.setProperty("margin", "0", "important");
        panel.style.setProperty("inset", top + "px auto auto " + left + "px", "important");
    }
    grip.onpointerdown = e => {
        if (e.button !== 0 || e.target.closest("button")) return;
        e.preventDefault();
        e.stopPropagation();
        const box = panel.getBoundingClientRect();
        const dx = e.clientX - box.left, dy = e.clientY - box.top;
        grip.setPointerCapture(e.pointerId);
        grip.onpointermove = move => {
            if (move.pointerId !== e.pointerId) return;
            move.stopPropagation();
            place(move.clientX - dx, move.clientY - dy);
        };
        grip.onlostpointercapture = () => { grip.onpointermove = null; };
    };
    const constrain = () => {
        const box = panel.getBoundingClientRect();
        if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight)
            place(Math.max(0, Math.min(box.left, innerWidth - box.width)),
                  Math.max(0, Math.min(box.top, innerHeight - box.height)));
    };
    grip.ondblclick = () => place((innerWidth-panel.offsetWidth)/2, (innerHeight-panel.offsetHeight)/2);
    return constrain;
}

function zenControls(panel, zen) {
    const grip = document.createElement("div");
    grip.className = "pe-zen-grip";
    grip.textContent = "Zen - 🤖 Local AI Enhancement";
    panel.prepend(grip);
    zen.keepVisible = movableGrip(panel, grip);
    const options = document.createElement("div");
    options.className = "pe-zen-options-panel";
    options.innerHTML = `<div class="pe-zen-row"></div>
        <details><summary>Advanced sampling</summary><div class="pe-zen-row"></div>
        <small>Lengths count generated tokens. MTP and reusable model state are unavailable.</small></details>`;
    zen.querySelector(".pe-zen-actions").before(options);
    const [basic, advanced] = options.querySelectorAll(".pe-zen-row");
    const isComfy = () => zen.engine?.value === "comfy";
    const samplingKey = () => isComfy() ? "comfySampling" : "sampling";
    const saved = readRewrite(samplingKey()) || {};
    const inputs = {};
    const values = () => Object.fromEntries(Object.entries(inputs).map(([name, el]) =>
        [name, el.type === "checkbox" ? el.checked : Number(el.value)]));
    function add(name, label, value, min, max, step = 1, row = advanced) {
        const wrap = document.createElement("label");
        const el = inputs[name] = document.createElement("input");
        if (typeof value === "boolean") {
            el.type = "checkbox";
            el.checked = saved[name] ?? value;
        } else {
            Object.assign(el, {type:"number", required:true, min, max, step, value:saved[name] ?? value});
        }
        el.onchange = () => { if (el.checkValidity()) saveRewrite(samplingKey(), values()); };
        wrap.append(label, el);
        row.append(wrap);
    }
    add("runs", "Runs", 1, 1, 8, 1, basic);
    add("seed", "AI seed", -1, -1, 2147483647, 1, basic);
    add("random", "Random", Number(inputs.seed.value) === -1, null, null, 1, basic);
    const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;
    inputs.seed.oninput = () => {
        inputs.random.checked = inputs.seed.value === "-1";
    };
    inputs.random.onchange = () => {
        if (inputs.random.checked || inputs.seed.value === "-1") inputs.seed.value = randomSeed();
        saveRewrite(samplingKey(), values());
    };
    add("do_sample", "Sample", true, null, null, 1, basic);
    add("thinking", "Thinking", false, null, null, 1, basic);
    add("variation", "Seeded wording variation", true);
    inputs.variation.title = "Use the AI seed to vary phrasing guidance in addition to token sampling";
    inputs.thinking.title = "Request thinking on compatible models and allow 1,536 extra output tokens";
    add("min_length", "Min length", 0, 0, 4095);
    add("max_length", "Max length", 512, 1, 4096);
    add("temperature", "Temperature", 0.8, 0, 2, 0.01);
    add("top_k", "Top K", 40, 1, 1000);
    add("top_p", "Top P", 0.95, 0.001, 1, 0.001);
    add("min_p", "Min P", 0.05, 0, 1, 0.001);
    add("repetition_penalty", "Repetition penalty", 1, 0.1, 3, 0.01);
    add("presence_penalty", "Presence penalty", 0, -2, 2, 0.01);
    const nativeExtras = document.createElement("div");
    nativeExtras.style.cssText = "display:flex;align-items:center;gap:16px;flex-wrap:wrap";
    nativeExtras.innerHTML = '<label style="display:inline-flex;flex-direction:row;align-items:center;gap:6px;white-space:nowrap"><input type="checkbox" checked style="width:auto;flex:0 0 auto;margin:0"> Use default template</label> <label style="display:inline-flex;flex-direction:row;align-items:center;gap:6px">MTP <select style="width:auto"></select></label>';
    advanced.after(nativeExtras);
    const template = nativeExtras.querySelector("input"), mtp = nativeExtras.querySelector("select");
    template.checked = readRewrite("comfyTemplate") !== false;
    template.onchange = () => saveRewrite("comfyTemplate", template.checked);
    mtp.onchange = () => saveRewrite("comfyMtp", mtp.value);
    zen.nativeOptions = () => ({use_default_template:template.checked, mtp:mtp.value || "auto"});
    zen.syncProvider = () => {
        const comfy = isComfy();
        const catalog = zen.comfyCatalog;
        const local = readRewrite("model")?.provider === "native";
        for (const key of ["min_length","top_k","min_p","repetition_penalty"])
            inputs[key].parentElement.hidden = comfy ? key === "min_length" : !local;
        nativeExtras.style.display = comfy ? "flex" : "none";
        options.querySelector("details small").textContent = comfy ?
            "Native generation lengths count generated tokens." :
            "Lengths count generated tokens. MTP and reusable model state are unavailable.";
        const ranges = {max_length:[512,1,32768],temperature:[0.7,0.01,2],top_k:[64,0,1000],
            top_p:[0.95,0,1],min_p:[0.05,0,1],repetition_penalty:[1.05,0,5],presence_penalty:[0,0,5]};
        const old = {max_length:[512,1,4096],temperature:[0.8,0,2],top_k:[40,1,1000],
            top_p:[0.95,0.001,1],min_p:[0.05,0,1],repetition_penalty:[1,0.1,3],presence_penalty:[0,-2,2]};
        const settings = readRewrite(samplingKey()) || {};
        if (zen.lastEngine !== comfy) {
            for (const [key, el] of Object.entries(inputs)) {
                const range = (comfy ? catalog?.sampling?.[key] || ranges[key] : old[key]);
                if (range) {
                    el.min = range[1]; el.max = range[2]; el.value = settings[key] ?? range[0];
                } else if (el.type === "checkbox") el.checked = settings[key] ?? ["random","do_sample","variation"].includes(key);
                else el.value = settings[key] ?? (key === "runs" ? 1 : key === "seed" ? -1 : 0);
            }
            zen.lastEngine = comfy;
        }
        const modes = catalog?.mtp || [];
        mtp.replaceChildren(...modes.map(v => new Option(v,v)));
        mtp.value = modes.includes(readRewrite("comfyMtp")) ? readRewrite("comfyMtp") : "auto";
        mtp.parentElement.style.display = modes.length ? "inline-flex" : "none";
    };
    zen.syncProvider();
    zen.sampling = () => {
        for (const el of Object.values(inputs)) {
            if (!el.parentElement.hidden && !el.checkValidity()) {
                options.querySelector("details").open = true;
                el.reportValidity();
                return null;
            }
        }
        const data = values();
        if (inputs.min_length.parentElement.hidden) data.min_length = 0;
        if (data.random || data.seed === -1) {
            data.seed = randomSeed();
            inputs.seed.value = data.seed;
            inputs.random.checked = true;
            saveRewrite(samplingKey(), values());
        }
        if (data.do_sample && (data.temperature === 0 || (!isComfy() && !inputs.top_k.parentElement.hidden && data.top_k === 1))) {
            options.querySelector("details").open = true;
            const el = data.temperature === 0 ? inputs.temperature : inputs.top_k;
            el.setCustomValidity("Sampling needs temperature above zero and Top K above one. Or turn Sample off.");
            el.reportValidity();
            el.setCustomValidity("");
            return null;
        }
        delete data.random;
        return data;
    };
}

function thinkingBox(text) {
    const box = document.createElement("details");
    box.className = "pe-thinking";
    box.innerHTML = "<summary>Model thinking</summary><div></div>";
    box.lastElementChild.textContent = text;
    box.hidden = !text;
    return box;
}

function modelSearch(select) {
    const input = document.createElement("input");
    input.type = "search";
    input.placeholder = "Search " + select.getAttribute("aria-label").toLowerCase();
    input.setAttribute("aria-label", input.placeholder);
    input.style.cssText = "width:100%;min-width:0;margin:4px 0;padding:6px";
    select.before(input);
    function reset() {
        input.value = "";
        select.removeAttribute("size");
        for (const option of select.options) option.hidden = false;
    }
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
        select.size = Math.max(2, Math.min(6, count));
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
