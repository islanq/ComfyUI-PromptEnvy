// Zen's system prompt, reply feedback and the preview inside the surrounding text.
import { button, element, field, setLabel, setOptions } from "../shared/components.js";
import { readRewrite, saveRewrite, surroundingText, systemPromptRequest } from "./rewrite_store.js";
import { savedAt, saveLocation } from "../shared/save_notice.js";

// Zen’s own system message, saved in the ComfyUI profile. Off unless the user confirms.
export function systemPromptControls(api, zen) {
    const prompt = field("textarea", "System prompt", {placeholder:"You are an expert image generation prompt editor.",
        value:readRewrite("systemPrompt") ?? ""});
    const notice = element("p", {role:"status", className:"pe-system-location"});
    const save = button("Save system prompt", () => persist(prompt.value));
    const reset = button("Restore default", () => persist("", true));
    const editor = element("details", {}, element("summary", {textContent:"System prompt"}), prompt, save, " ", reset,
        element("small", {textContent:"Replaces Zen’s default system message. The model still receives your editing instructions and selected text."}), notice);
    const enabled = element("input", {type:"checkbox", checked:readRewrite("systemPromptEnabled") === true, onchange:() => {
        if (!enabled.checked) return setEnabled(false);
        enabled.checked = false;
        warning.hidden = false;
    }});
    const warning = element("div", {hidden:true},
        element("p", {role:"status", textContent:"Editing the system prompt is not recommended for most users. A custom prompt replaces Zen’s default system message."}),
        element("div", {className:"pe-zen-row"}, button("Cancel", () => { warning.hidden = true; }),
            button("Enable", () => setEnabled(true))));
    editor.hidden = !enabled.checked;
    const advanced = zen.querySelector(".pe-zen-options-panel details");
    advanced.querySelector(".pe-zen-row").append(element("label", {}, enabled, " Enable custom system prompt"));
    advanced.append(warning, editor);
    function setEnabled(value) {
        warning.hidden = true;
        enabled.checked = value;
        saveRewrite("systemPromptEnabled", value);
        editor.hidden = !value;
        editor.open = value;
    }

    let revision = 0, loading = true;
    prompt.addEventListener("input", () => {
        revision++;
        notice.textContent = "";
    });

    systemPromptRequest(api, {action:"load"}).then(({response, prompt:saved}) => {
        if (!zen.isConnected || revision) return;
        if (saved != null) {
            prompt.value = saved;
            notice.textContent = "Saved in " + saveLocation(response);
        } else if (prompt.value) {
            notice.textContent = "This draft came from browser storage. Save it to your ComfyUI profile.";
        }
    }).catch(error => {
        if (zen.isConnected && !revision) notice.textContent = error.message;
    }).finally(() => { loading = false; });

    async function persist(value, restore = false) {
        revision++;
        save.disabled = reset.disabled = prompt.readOnly = true;
        notice.textContent = "Saving…";
        try {
            const {response} = await systemPromptRequest(api, {action:"save", prompt:value});
            try { localStorage.removeItem("PromptEnvy.Rewrite.systemPrompt"); } catch {}
            if (!zen.isConnected) return;
            prompt.value = value;
            notice.textContent = (restore ? "Default restored. " : "") + "Saved to " + saveLocation(response);
            savedAt(response);
        } catch (error) {
            notice.textContent = error.message;
        } finally {
            save.disabled = reset.disabled = prompt.readOnly = false;
        }
    }

    zen.systemPrompt = () => enabled.checked ? prompt.value : undefined;
    zen.systemPromptLoading = () => enabled.checked && loading && !revision;
}

// Record a reply that ignored its instructions, with everything needed to see why.
export function dingControls(models, status) {
    let entry;
    const ding = button("", () => save(entry.id ? {id:entry.id} : entry),
        {title:"Save this reply, its instructions and settings, to track which models follow instructions. Saved only on this computer."});
    const reason = field("select", "What went wrong", {onchange:() => save({id:entry.id, reason:reason.value})});
    setOptions(reason, ["Ignored instructions", "Added extra text", "Wrong format", "Refused", "Something else"].map(text => [text, text]));
    async function save(change) {
        const target = entry, {provider, model} = target;
        ding.disabled = reason.disabled = true;
        try {
            const {id} = await models.ding({...change, provider, model});
            target.id = change.id && !change.reason ? undefined : id;
            target.reason = change.reason;
            status.textContent = target.id ? "Recorded. See Analytics › Error rate in the model list." : "Record removed.";
        } catch (error) { status.textContent = error.message; }
        ding.disabled = reason.disabled = false;
        show(entry);
    }
    function show(next) {
        entry = next;
        ding.parentElement.hidden = !entry;
        setLabel(ding, "bell", entry?.id ? "Recorded" : "Didn’t follow instructions");
        ding.setAttribute("aria-pressed", String(!!entry?.id));
        reason.hidden = !entry?.id;
        reason.value = entry?.reason ?? "Ignored instructions";
    }
    return {controls:[ding, reason], show};
}

// The result shown inside the text around the selection.
export function contextPreview(output, viewKey, surrounding, changed) {
    const saved = readRewrite(viewKey) || {};
    const enabled = element("input", {type:"checkbox", checked:saved.enabled !== false, onchange:change});
    const length = (label, value) => field("input", label, {type:"number", min:0, max:8192, step:25, value, oninput:change});
    const before = length("Characters before", saved.before ?? 240);
    const after = length("Characters after", saved.after ?? 240);
    const lengths = [element("label", {}, "Before ", before), element("label", {}, "After ", after)];
    const row = element("div", {className:"pe-zen-context"},
        element("label", {}, enabled, " Show surrounding text"), ...lengths);
    const view = field("div", "Contextual finalized result", {role:"region", className:"pe-zen-context-result"});
    view.dataset.placeholder = output.placeholder;
    output.after(view, row);
    const characters = input => Math.max(0, Math.min(8192, Math.trunc(Number(input.value) || 0)));
    function change() {
        saveRewrite(viewKey, {enabled:enabled.checked, before:characters(before), after:characters(after)});
        changed();
    }
    return {row, view, enabled, render(value, active) {
        output.hidden = enabled.checked;
        view.hidden = !enabled.checked;
        for (const label of lengths) label.hidden = !enabled.checked;
        view.replaceChildren();
        if (!enabled.checked || value == null || !active) return;
        const context = surrounding[active.side] || {};
        const {prefix, suffix} = surroundingText((context.before || "") + active.original.slice(0, active.start),
            active.original.slice(active.end) + (context.after || ""), characters(before), characters(after));
        view.append(prefix, element("span", {textContent:value}), suffix);
    }};
}
