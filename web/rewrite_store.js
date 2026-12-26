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
    return {prompt, restore, protected:parts.length > 0};
}

export function requestLocalAI(api, body, options = {}) {
    return api.fetchApi("/promptenvy/local-ai", {
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body), ...options,
    });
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
