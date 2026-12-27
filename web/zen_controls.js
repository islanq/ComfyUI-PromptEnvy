import { button, element, field, setOptions } from "./components.js";
import { readRewrite, saveRewrite, surroundingText } from "./rewrite_store.js";
import { savedAt, saveLocation } from "./save_notice.js";
import { movableGrip } from "./ui.js";

export function zenControls(panel, zen) {
    const grip = element("div", {className:"pe-zen-grip", textContent:"🧘 Zen"});
    panel.prepend(grip);
    zen.keepVisible = movableGrip(panel, grip);
    const basic = element("div", {className:"pe-zen-row"});
    const advanced = element("div", {className:"pe-zen-fields"});
    const quick = element("div", {className:"pe-zen-quick"});
    const lengths = element("small");
    const sampling = element("details", {}, element("summary", {textContent:"Generation settings"}), basic, advanced, lengths);
    zen.querySelector(".pe-zen-input").append(element("div", {className:"pe-zen-options-panel"}, sampling));
    zen.querySelector("[data-generate]").after(quick);
    const isComfy = () => zen.models.usesComfy();
    const samplingKey = () => isComfy() ? "comfySampling" : "sampling";
    const saved = readRewrite(samplingKey()) || {};
    const inputs = {};
    const values = () => Object.fromEntries(Object.entries(inputs).map(([name, el]) =>
        // Keep the user's choice while a model decides it for them.
        [name, name === "thinking" && el.disabled ? readRewrite(samplingKey())?.thinking ?? false : el.type === "checkbox" ? el.checked : Number(el.value)]));
    function add(name, label, value, min, max, step = 1, row = advanced) {
        const el = inputs[name] = element("input", typeof value === "boolean" ?
            {type:"checkbox", checked:saved[name] ?? value} :
            {type:"number", required:true, min, max, step, value:saved[name] ?? value});
        el.onchange = () => { if (el.checkValidity()) saveRewrite(samplingKey(), values()); };
        row.append(el.type === "checkbox" ? element("label", {}, el, label) : element("label", {}, label, el));
    }
    add("runs", "Runs", 1, 1, 8, 1, quick);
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
    add("thinking", "Thinking", false, null, null, 1, quick);
    add("variation", "Seeded wording variation", true, null, null, 1, basic);
    inputs.variation.title = "Use the AI seed to vary phrasing guidance in addition to token sampling";
    const levels = [["light", "Light", 512], ["medium", "Medium", 1536], ["heavy", "Heavy", 4096], ["cram", "Cram session 🎓", 12288]];
    const levelName = element("output");
    const level = element("input", {type:"range", min:0, max:levels.length - 1, step:1, ariaLabel:"Thinking level", oninput:showLevel});
    level.value = Math.max(0, levels.findIndex(([key]) => key === (readRewrite("thinkingEffort") ?? "medium")));
    const levelLabel = element("label", {className:"pe-thinking-level"}, level, levelName);
    inputs.thinking.parentElement.after(levelLabel);
    inputs.thinking.addEventListener("change", showLevel);
    function showLevel() {
        const [key, name, tokens] = levels[level.value];
        saveRewrite("thinkingEffort", key);
        levelName.textContent = name;
        level.setAttribute("aria-valuetext", name);
        levelLabel.title = "Up to " + tokens.toLocaleString() + " tokens of thinking, then the model has to answer. Higher levels take longer and use more VRAM.";
        levelLabel.hidden = !inputs.thinking.checked;
    }
    function syncThinking() {
        const support = zen.models.thinking();
        inputs.thinking.disabled = support === "" || support === "always";
        inputs.thinking.checked = support === "always" || support !== "" && (readRewrite(samplingKey())?.thinking ?? false);
        inputs.thinking.parentElement.title = support === "" ? "This model can’t think before answering" :
            support === "always" ? "This model always thinks before answering" : "Let the model think before it answers";
        showLevel();
    }
    add("min_length", "Min length", 0, 0, 4095);
    add("max_length", "Max length", 512, 1, 4096);
    add("temperature", "Temperature", 0.8, 0, 2, 0.01);
    add("top_k", "Top K", 40, 1, 1000);
    add("top_p", "Top P", 0.95, 0.001, 1, 0.001);
    add("min_p", "Min P", 0.05, 0, 1, 0.001);
    add("repetition_penalty", "Repetition penalty", 1, 0.1, 3, 0.01);
    add("presence_penalty", "Presence penalty", 0, -2, 2, 0.01);
    const template = element("input", {type:"checkbox", checked:readRewrite("comfyTemplate") !== false,
        onchange:() => saveRewrite("comfyTemplate", template.checked)});
    const mtp = element("select", {onchange:() => saveRewrite("comfyMtp", mtp.value)});
    const mtpOption = element("label", {}, "MTP ", mtp);
    const nativeExtras = element("div", {className:"pe-zen-native"},
        element("label", {}, template, " Use default template"), mtpOption);
    advanced.after(nativeExtras);
    zen.nativeOptions = () => ({use_default_template:template.checked, mtp:mtp.value || "auto"});
    zen.syncProvider = () => {
        const comfy = isComfy();
        const catalog = zen.models.catalog();
        const local = readRewrite("model")?.provider === "native";
        for (const key of ["min_length","top_k","min_p","repetition_penalty"])
            inputs[key].parentElement.hidden = comfy ? key === "min_length" : !local;
        nativeExtras.hidden = !comfy;
        lengths.textContent = comfy ?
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
        syncThinking();
        const modes = catalog?.mtp || [];
        setOptions(mtp, modes.map(mode => [mode, mode]));
        mtp.value = modes.includes(readRewrite("comfyMtp")) ? readRewrite("comfyMtp") : "auto";
        mtpOption.hidden = !modes.length;
    };
    zen.syncProvider();
    zen.sampling = () => {
        for (const el of Object.values(inputs)) {
            if (!el.parentElement.hidden && !el.checkValidity()) {
                sampling.open = true;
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
            sampling.open = true;
            const el = data.temperature === 0 ? inputs.temperature : inputs.top_k;
            el.setCustomValidity("Sampling needs temperature above zero and Top K above one. Or turn Sample off.");
            el.reportValidity();
            el.setCustomValidity("");
            return null;
        }
        delete data.random;
        data.thinking = inputs.thinking.checked;
        data.effort = levels[level.value][0];
        return data;
    };
}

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

    async function request(body) {
        const response = await api.fetchApi("/promptenvy/system-prompt", {
            method:"POST", headers:{"Content-Type":"application/json"},
            body:JSON.stringify(body), signal:AbortSignal.timeout(15000),
        });
        const data = await response.json();
        if (!response.ok) throw Error(data.error || "Could not access the system prompt file.");
        return {response, prompt:data.prompt};
    }

    request({action:"load"}).then(({response, prompt:saved}) => {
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
            const {response} = await request({action:"save", prompt:value});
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

// The result shown inside the text around the selection.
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
        ding.textContent = entry?.id ? "🔔 Recorded" : "🔔 Didn’t follow instructions";
        ding.setAttribute("aria-pressed", String(!!entry?.id));
        reason.hidden = !entry?.id;
        reason.value = entry?.reason ?? "Ignored instructions";
    }
    return {controls:[ding, reason], show};
}

export function contextPreview(output, viewKey, surrounding, changed) {
    const saved = readRewrite(viewKey) || {};
    const enabled = element("input", {type:"checkbox", checked:saved.enabled !== false, onchange:change});
    const length = (label, value) => field("input", label, {type:"number", min:0, max:8192, step:25, value, oninput:change});
    const before = length("Characters before", saved.before ?? 240);
    const after = length("Characters after", saved.after ?? 240);
    const lengths = [element("label", {}, "Before: ", before), element("label", {}, "After: ", after)];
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
