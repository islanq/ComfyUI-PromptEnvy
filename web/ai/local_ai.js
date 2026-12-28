import { button, element, field as labeled, iconSelect, panelSection, setOptions } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { gpuPicker, modelDebug, modelSearch, nativeMonitor, thinkingBox } from "./model_controls.js";
import { modelOption } from "./model_paths.js";
import { generateLocalAI, protectRewrite, readRewrite, saveRewrite } from "./rewrite_store.js";
import { createModal, loadUIStyles, openModal } from "../shared/ui.js";

export const providers = [["ComfyUI folders", "native"], ["Ollama", "ollama"], ["LM Studio", "lmstudio"], ["llama.cpp", "llamacpp"]];

export async function openLocalAI(api, field, side, results, drag, apply, editorLayout) {
    await loadUIStyles();
    const original = field.value;
    let entries = {}, controller;
    const clearResults = () => { evidence.textContent = ""; outputs.replaceChildren(); };

    const provider = labeled("select", "AI provider", {onchange:() => {
        reset();
        if (!native.hidden) discover.click();
    }});
    setOptions(provider, providers);
    const discover = button("Discover models", () => run(findModels), {icon:"magnifying-glass", kind:"write"});
    const context = element("input", {type:"number", min:512, max:32768, value:2048, onchange:chooseModel});
    const layers = element("input", {type:"number", min:-1, max:256, value:0, onchange:chooseModel});
    const roots = element("div", {className:"pe-ai-roots"});
    const row = (...controls) => element("div", {className:"pe-panel-row"}, ...controls);
    const hint = textContent => element("small", {textContent});
    const native = element("div", {className:"pe-ai-native"},
        row(element("label", {}, "Context ", context), element("label", {}, "GGUF ", layers),
            hint("The model stays loaded between requests. Change this in Settings → PromptEnvy.")),
        element("details", {}, element("summary", {}, icon("folder", "refine"), "Model folders and backends"),
            element("p", {textContent:"For extra folders add one absolute path per line to PromptEnvy’s user/ai_paths.txt, then discover again. Hugging Face runs on CPU."}), roots));
    const device = gpuPicker(layers, readRewrite("model")?.layers ?? 0);

    const prompt = labeled("textarea", "AI prompt", {maxLength:8192, value:original, oninput:clearResults});
    const candidates = labeled("textarea", "Candidate tags", {
        value:results.slice(0, 32).map(result => result.tag).join(", "), oninput:clearResults});
    const embed = labeled("select", "Embedding model", {onchange:ready});
    const rank = button("Rank tags", () => run(rankTags), {icon:"sort-descending", kind:"refine"});
    const evidence = element("small");
    const chat = labeled("select", "Chat model", {onchange:chooseModel});
    const compare = labeled("select", "Compare model");
    const thinking = element("input", {type:"checkbox"});
    const expand = button("Expand prompt", () => run(expandPrompt), {icon:"sparkle", className:"pe-button-accept"});
    const status = element("p", {role:"status"});
    const live = element("p", {className:"pe-ai-live", hidden:true});
    const cancel = button("Cancel", () => controller.abort(), {icon:"stop", kind:"remove", hidden:true});
    const outputs = element("div", {className:"pe-ai-results"});

    const panel = createModal("Local AI · " + side, "pe-panel pe-panel-small pe-ai", "Close Local AI");
    panel.dataset.layout = "PromptEnvy.pe-editor.pe-lists.pe-ai.layout.v1";
    panel.querySelector("header").prepend(icon("robot", "direct"));
    const debug = modelDebug(panel.querySelector(".pe-button-close"), editorLayout);
    panel.append(
        element("p", {textContent:"Runs on the ComfyUI host. Use trusted files and check server forwarding before sending private text."}),
        row(iconSelect("cpu", provider), discover),
        element("main", {className:"pe-panel-scroll"},
            native,
            element("div", {className:"pe-panel-cards"},
                panelSection("Prompt", "text-align-left", "write", prompt),
                panelSection("Candidate tags", "tag", "refine", candidates),
                panelSection("New wording", "sparkle", "direct", chat, compare,
                    row(element("label", {}, thinking, " Thinking"), expand)),
                panelSection("Tag order", "sort-descending", "refine", embed,
                    row(rank, hint("Ranks up to 32 tags. New wording uses the first 8.")), evidence)),
            live, outputs),
        status, cancel,
    );
    const searches = [embed, chat, compare].map(modelSearch);

    function populate(models) {
        searches.forEach(clear => clear());
        for (const [select, label] of [[embed,"Embedding model"], [chat,"Chat model"], [compare,"Compare (optional)"]]) {
            const role = select === embed ? "Embedding" : "Chat";
            const preferred = id => entries[id]?.role === role;
            select.replaceChildren(new Option(label, ""),
                ...models.toSorted((a, b) => preferred(b) - preferred(a)).map(id => modelOption(entries[id], id)));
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
    function chooseModel() {
        ready();
        if (chat.value) saveRewrite("model", {provider:provider.value, model:chat.value,
            label:chat.selectedOptions[0].text, context:Number(context.value), layers:device.value()});
    }
    async function call(action, payload = {}, preview = text => text) {
        const response = await generateLocalAI(api, {provider:provider.value, action, debug:true, ...payload,
            ...(native.hidden ? {} : {context:Number(context.value), layers:device.value()})},
            ({thought, answer}) => { live.hidden = false; live.textContent = preview(answer) || "Thinking…\n\n" + thought; }, {signal:controller.signal});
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
        controls.forEach(el => { el.disabled = true; });
        controller = new AbortController();
        const {signal} = controller;
        cancel.hidden = false;
        status.textContent = "Waiting for the local server…";
        status.classList.toggle("pe-working", native.hidden);
        try { await task(); }
        catch (error) {
            if (signal.aborted) { status.textContent = "Cancelled."; return; }
            if (!error.logged) debug.add({error:error.message}, {provider:provider.value});
            status.textContent = error.message;
        }
        finally {
            cancel.hidden = live.hidden = true;
            status.classList.remove("pe-working");
            controls.forEach(el => { el.disabled = false; });
            ready();
        }
    }
    async function findModels() {
        populate([]);
        const found = await call("models");
        const {models, missing} = found;
        entries = found.entries || {};
        if (found.roots) roots.textContent = found.roots.join("\n");
        populate(models);
        const warnings = [];
        if (missing?.includes("llama_cpp")) warnings.push("GGUF requires llama-cpp-python in ComfyUI Python.");
        if (missing?.includes("transformers")) warnings.push("Hugging Face requires transformers.");
        status.textContent = [models.length + " models found.", ...warnings, models.length ?
            "Role labels are estimates. Select a model for each task." :
            native.hidden ? "Load a model on the server." : "Check Model folders and backends."].join(" ");
    }
    const name = model => entries[model]?.label || model;
    const tags = () => [...new Set(candidates.value.split(",").map(tag => tag.trim()).filter(Boolean))];
    async function rankTags() {
        const terms = tags();
        const data = await call("rank", {model:embed.value, prompt:prompt.value, tags:terms});
        const ordered = terms.map((tag,i) => ({tag, score:data.scores[i]})).sort((a,b) => b.score - a.score);
        candidates.value = ordered.map(t => t.tag).join(", ");
        evidence.textContent = name(embed.value) + " · " + ordered.slice(0,8).map(t => t.tag + " " + t.score.toFixed(2)).join(" · ");
        outputs.replaceChildren();
        status.textContent = data.dimensions + " dimensions · Ranked by cosine similarity. Expansion uses the first eight tags.";
    }
    async function expandPrompt() {
        outputs.replaceChildren();
        const mask = protectRewrite(prompt.value, 0, prompt.value.length);
        const input = {thinking:thinking.checked, prompt:mask.prompt, tags:tags().slice(0,8), side};
        for (const model of new Set([chat.value, compare.value].filter(Boolean))) {
            if (!panel.open) return;
            status.textContent = "Running " + name(model) + "…";
            live.hidden = true;
            outputs.append(resultCard(model, await call("expand", {...input, model}, mask.preview), mask));
        }
        status.textContent = "Review wording, wildcards and LoRA syntax before replacing the template.";
        outputs.scrollIntoView({block:"nearest"});
    }
    function resultCard(model, result, mask) {
        const heading = element("strong", {textContent:name(model) + " · " + result.seconds + " s" +
            (result.tokens == null ? "" : " · " + result.tokens + " output tokens")});
        const thoughts = result.reasoning ? [thinkingBox(result.reasoning)] : [];
        const text = labeled("textarea", "Expanded prompt");
        try { text.value = mask.restore(result.text, true); }
        catch {
            text.value = mask.preview(result.text);
            text.readOnly = true;
            return element("div", {}, heading, text,
                element("p", {textContent:"This reply lost a wildcard, LoRA tag or other prompt syntax, so it can’t replace the template. Expand again or choose another model."}), ...thoughts);
        }
        return element("div", {}, heading, text, button("Replace template", () => {
            if (field.value !== original || field.disabled || field.readOnly || !text.value.trim()) {
                status.textContent = "Check the template and preview before replacing.";
                return;
            }
            panel.close();
            apply(text.value);
        }, {icon:"check-circle", kind:"write"}), ...thoughts);
    }
    reset();
    openModal(panel, drag);
    panel.addEventListener("close", () => controller?.abort());
    nativeMonitor(panel, api, status);
    discover.click();
}
