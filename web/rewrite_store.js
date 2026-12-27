// Local AI settings and prompt protection. Keep DOM code in rewrite.js, zen_controls.js and local_ai.js.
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
