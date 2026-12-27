// Local AI settings and prompt protection. Keep DOM code in rewrite.js, zen_controls.js, vision.js and local_ai.js.
import { savedAt } from "./save_notice.js";

export const visionTemplates = {
    "Describe image": "Describe the reference as a precise visual prompt including subject, setting, framing and lighting.",
    "Extract style": "Describe only the visual style, palette, lighting, lens and composition of the reference.",
    "Extract subject": "Describe the main subject, appearance, pose and expression without the background.",
    "Merge references": "Combine the subject of image 1 with the visual style and surroundings of the other references in one coherent prompt.",
    "Reverse prompt": "Infer a concise image generation prompt that could reproduce the reference. Avoid guessing model names or settings.",
    "Compare prompt": "Revise the supplied prompt to match the visible reference. Correct discrepancies and return only the improved prompt.",
};

// What each choice in Zen's template list asks for.
export const rewriteTemplates = {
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

const rewriteMemory = {};
export function saveRewrite(key, value) {
    rewriteMemory[key] = value;
    try { localStorage.setItem("PromptEnvy.Rewrite." + key, JSON.stringify(value)); } catch {}
}
export function readRewrite(key) {
    try { return JSON.parse(localStorage.getItem("PromptEnvy.Rewrite." + key)) ?? rewriteMemory[key]; }
    catch { return rewriteMemory[key]; }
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
    // Unfinished text can end inside a marker, or have lost one.
    const preview = value => value.replace(/@@PE(\d+)@@/g, (marker, i) => parts[i] ?? marker).replace(/@@?(?:P(?:E\d*@?)?)?$/, "");
    return {prompt, restore, preview, protected:parts.length > 0};
}

export function requestLocalAI(api, body, options = {}) {
    return api.fetchApi("/promptenvy/local-ai", {
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body), ...options,
    });
}

// Generate with a model on the ComfyUI host. Shows the text as it grows and stops the model on abort.
export function generateLocalAI(api, body, onText, {signal, ...options}) {
    if (!["native", "comfy"].includes(body.provider)) return requestLocalAI(api, body, {signal, ...options});
    const request = Date.now().toString(36) + Math.random().toString(36).slice(2);
    const receive = ({detail}) => {
        if (detail.request === request && !signal.aborted) onText(splitThinking(detail.text, body.thinking));
    };
    const stop = () => requestLocalAI(api, {provider:body.provider, action:"cancel", request}).catch(() => {});
    api.addEventListener("promptenvy-ai", receive);
    signal.addEventListener("abort", stop, {once:true});
    return requestLocalAI(api, {...body, request, client_id:api.clientId}, {signal, ...options}).finally(() => {
        api.removeEventListener("promptenvy-ai", receive);
        signal.removeEventListener("abort", stop);
    });
}

// Separate thoughts from the answer while a reply is still being written.
export function splitThinking(text, thinking) {
    const parts = text.split(/<\/think(?:ing)?\s*>/i), open = /^\s*<think(?:ing)?\s*>\s*/i;
    if (parts.length > 1) return {thought:parts.slice(0, -1).join("\n\n").replace(open, "").trim(), answer:parts.at(-1).trimStart()};
    return thinking || open.test(text) ? {thought:text.replace(open, ""), answer:""} : {thought:"", answer:text};
}

// The text around a selection, up to a length on each side. Words cut by a limit are left out.
export function surroundingText(before, after, left, right) {
    let prefix = left ? before.slice(-left) : "";
    let suffix = after.slice(0, right);
    const cut = before.length - prefix.length;
    if (cut > 0 && /\S/u.test(before[cut - 1]) && /^\S/u.test(prefix)) prefix = prefix.replace(/^\S+/u, "");
    if (suffix.length < after.length && /\S/u.test(after[suffix.length]) && /\S$/u.test(suffix))
        suffix = suffix.replace(/\S+$/u, "");
    return {prefix:(before.length > prefix.length ? "…" : "") + prefix, suffix:suffix + (after.length > suffix.length ? "…" : "")};
}

// List, save, update, delete or migrate instruction presets. Returns the presets that remain.
export async function presetRequest(api, action, payload = {}) {
    const response = await api.fetchApi("/promptenvy/ai-presets", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action, ...payload}),
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "Preset request failed.");
    if (action === "save" || action === "update") savedAt(response);
    return data.presets;
}

export async function systemPromptRequest(api, body) {
    const response = await api.fetchApi("/promptenvy/system-prompt", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify(body), signal:AbortSignal.timeout(15000),
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "Could not access the system prompt file.");
    return {response, prompt:data.prompt};
}

export async function downloadReference(api, url) {
    const response = await api.fetchApi("/promptenvy/reference-image", {method:"POST",
        headers:{"Content-Type":"application/json"}, body:JSON.stringify({url})});
    if (!response.ok) throw Error((await response.json()).error || "Download failed.");
    return response.blob();
}

export function checkReference(blob, count) {
    if (count >= 4) throw Error("Remove a reference before adding more.");
    if (blob.size > 32*1024*1024 || !/^image\/(png|jpeg|webp|gif)$/.test(blob.type))
        throw Error("Use PNG, JPEG, WebP or GIF up to 32 MiB.");
}

// The part of a request that carries reference images. options holds the image settings for GGUF models.
export function referenceInputs(provider, images, image_edge, options) {
    if (!["native", "comfy"].includes(provider))
        throw Error("Images need a model on this computer. Choose one marked “sees images”, or remove the images.");
    return {images:images.map(src => src.split(",")[1]), image_edge, ...(provider === "native" ? options : {})};
}

// Settings that make a model the default for local script calls, or nothing if scripts can't use it.
export function scriptDefaults(config) {
    if (config?.provider === "comfy") return {TextModel:config.model, EncoderType:config.encoder_type};
    if (config?.provider === "native" && /\.gguf\b/i.test(config.label))
        return {GGUFModel:config.model, GGUFLayers:config.layers ?? 0};
}

// The selection split from its surroundings, with prompt syntax protected. text replaces the selection when edited.
export function rewriteDraft({original, start, end, text = original.slice(start, end)}) {
    const before = original.slice(0, start), after = original.slice(end), edited = before + text + after;
    return {original, before, text, after, edited, mask:protectRewrite(edited, start, start + text.length)};
}

export function rewriteRequest(draft, config, {mode, side, instructions, systemPrompt, template, references = {}, params, context}) {
    const {provider, model, layers} = config;
    const {runs = 1, thinking = false, effort, ...sampling} = params || {};
    const independent = !!params && mode === "Alternatives";
    return {runs:independent ? Math.max(3, runs) : runs, sampling, body:{
        ...references, provider, model,
        context:references.images ? Math.max(config.context || 0, 4096 * references.images.length) : config.context,
        layers, encoder_type:config.encoder_type, use_default_template:config.use_default_template, mtp:config.mtp,
        thinking, effort, independent, sampling:params ? sampling : undefined, action:"rewrite", mode, side,
        instructions:mode === "Custom" ? instructions : "",
        system_prompt:systemPrompt, template, prompt:draft.mask.prompt,
        ...(context ? {include_context:true, before:draft.before.slice(-240), after:draft.after.slice(0,240)} : {}),
    }};
}

// Finished choices from a reply. Throws when the model broke prompt syntax or repeated the whole prompt.
export function rewriteChoices(draft, {mode, independent}, text) {
    const lines = mode === "Alternatives" && !independent ? text.split(/\r?\n/).filter(s => s.trim()).slice(0,3) : [text];
    const choices = lines.map(line => draft.mask.restore(line.trim()));
    if ((draft.before.trim() || draft.after.trim()) &&
        choices.some(value => [draft.original.trim(), draft.edited.trim()].includes(value.trim())))
        throw Error("The model repeated the full prompt. Try again with surrounding text off.");
    return choices;
}

// Ask for one or more replies. Models on this computer answer several runs in one request.
// Returns what failed, or nothing when aborted. Failed replies don't stop the others.
export async function runRewrites(api, body, runs, {signal, read, starting, writing, use, record}) {
    const failures = [];
    const batch = runs > 1 && ["native", "comfy"].includes(body.provider);
    for (let i = 0; i < (batch ? 1 : runs); i++) {
        const payload = body.sampling ? {...body, sampling:{...body.sampling,
            seed:(body.sampling.seed + i) % 2147483648}} : body;
        starting(payload, i, batch);
        const response = await generateLocalAI(api, {...payload, runs:batch ? runs : 1, debug:true}, writing,
            {cache:"no-store", signal});
        const data = await read(response);
        if (signal.aborted) return;
        if (!response.ok && !data.retryable) {
            const error = data.error || "Local request failed.";
            record({...data, error}, payload, response.status);
            failures.push("Run " + (i + 1) + " · " + error);
            continue;
        }
        for (const [index, row] of (batch && data.results || [data]).entries()) {
            try {
                if (row.error) throw Error(row.error);
                use({settings:data.settings, ...row}, row.seed ?? payload.sampling?.seed);
                record(row, payload);
            } catch (error) {
                record({...row, error:error.message}, payload, response.ok ? undefined : response.status);
                failures.push("Run " + (i + index + 1) + " · " + error.message);
            }
        }
    }
    return failures;
}
