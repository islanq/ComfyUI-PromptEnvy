export function openLocalAI(api, field, side, results, drag, apply) {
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
            <label>GGUF GPU layers <input type="number" min="-1" max="256" value="0" style="width:5em"></label>
            <small>0 CPU · -1 all · unload after each request</small>
            <details style="min-height:0"><summary>Model folders and backends</summary>
            <p>For extra folders add one absolute path per line to ai_paths.txt beside PromptEnvy’s __init__.py, then discover again. Hugging Face runs on CPU.</p>
            <div style="white-space:pre-line;overflow-wrap:anywhere;max-height:120px;overflow:auto"></div></details>
        </div>
        <label>Prompt<textarea aria-label="AI prompt" maxlength="8192"></textarea></label>
        <label>Candidate tags · rank up to 32, expand with the first 8<textarea aria-label="Candidate tags" style="height:64px"></textarea></label>
        <div><select aria-label="Embedding model"></select> <button>Rank tags</button></div>
        <small></small>
        <div><select aria-label="Chat model"></select> <select aria-label="Compare model"></select>
        <button>Expand prompt</button></div>
        <p role="status"></p><section style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:12px"></section>`;
    const [provider, embed, chat, compare] = panel.querySelectorAll("select");
    const [done, discover, rank, expand] = panel.querySelectorAll("button");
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
    let entries = {};
    function populate(models) {
        for (const [select, label] of [[embed,"Embedding model"], [chat,"Chat model"], [compare,"Compare (optional)"]]) {
            select.replaceChildren(new Option(label, ""));
            const role = select === embed ? "Embedding" : "Chat";
            const preferred = id => entries[id]?.role === role;
            for (const id of [...models].sort((a,b) => preferred(b) - preferred(a)))
                select.add(new Option(entries[id]?.label || id, id));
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
            label:chat.selectedOptions[0].text, context:Number(context.value), layers:Number(layers.value)});
    };
    candidates.oninput = prompt.oninput = () => { evidence.textContent = ""; outputs.replaceChildren(); };
    done.onclick = () => panel.close();
    panel.onclose = () => panel.remove();
    async function call(action, payload = {}) {
        const response = await api.fetchApi("/promptenvy/local-ai", {
            method:"POST", headers:{"Content-Type":"application/json"},
            body:JSON.stringify({provider:provider.value, action, ...payload,
                ...(native.hidden ? {} : {context:Number(context.value), layers:Number(layers.value)})}),
        });
        const result = await response.json();
        if (!response.ok) throw Error(result.error || "Local request failed.");
        return result;
    }
    async function run(task) {
        const controls = [discover, rank, expand, provider, embed, chat, compare, prompt, candidates, context, layers];
        controls.forEach(el => el.disabled = true);
        status.textContent = "Waiting for the local server…";
        try { await task(); }
        catch (error) { status.textContent = error.message; }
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
        const input = {prompt:prompt.value, tags:tags().slice(0,8), side};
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

export function attachRewrite(dialog, templates, fields, api, checkpoint, count) {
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
        '<div hidden><input style="width:95%" maxlength="500" placeholder="Describe the edit">' +
        '<select style="max-width:48%" aria-label="Saved instructions"></select><button>Save</button><button>Remove</button><button>Run</button></div>' +
        '<small role="status"></small><div data-rewrites></div>';
    dialog.append(panel);
    const [settings, custom] = panel.querySelectorAll("div");
    const [provider, model, presets] = panel.querySelectorAll("select");
    const instructions = panel.querySelector("input");
    const status = panel.querySelector("small"), results = panel.querySelector("[data-rewrites]");
    const [rewrite, expand, condense, alternatives, edit, setup, cancel, discover, save, remove, run] = panel.querySelectorAll("button");
    let active, controller;
    nativeMonitor(panel, api, status, () => { if (active) position(); });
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
        panel.style.width = "min(490px,95vw)";
        panel.style.height = "";
        zen.remove();
        zen = null;
        panel.classList.remove("pe-zen");
        zenButton.textContent = "Zen";
        for (const button of [rewrite, expand, condense, alternatives, edit]) button.hidden = false;
    }
    zenButton.onclick = () => {
        if (zen) {
            leaveZen();
            position();
            return;
        }
        panel.style.width = "min(780px,95vw)";
        panel.classList.add("pe-zen");
        for (const button of [rewrite, expand, condense, alternatives, edit]) button.hidden = true;
        const editingCustom = !custom.hidden;
        custom.hidden = true;
        zenButton.textContent = "Compact";
        zen = document.createElement("div");
        zen.className = "pe-zen-body";
        zen.innerHTML = `
            <div class="pe-zen-caption"><strong>Selected text</strong><small></small></div>
            <textarea readonly aria-label="Selected text"></textarea>
            <div class="pe-zen-caption"><strong>Final result</strong><small></small></div>
            <textarea readonly aria-label="Final result" placeholder="Choose a template or describe your edit, then generate."></textarea>
            <div hidden><b>Choices</b> · Hover to preview, click to select<div class="pe-zen-options"></div></div>
            <div class="pe-zen-caption"><strong>Instructions</strong>
            <select aria-label="Rewrite template"></select></div>
            <textarea aria-label="Custom instructions" maxlength="500" placeholder="Describe your changes…"></textarea>
            <div class="pe-zen-actions"><button>Save preset</button><button>Generate</button>
            <button disabled>Append</button><button disabled>Replace</button></div>`;
        panel.append(zen);
        const [source, output, command] = zen.querySelectorAll("textarea");
        const [contextLabel, tokens] = zen.querySelectorAll("small");
        const [savePreset, generateButton, append, replace] = zen.querySelectorAll("button");
        const picker = zen.querySelector("select");
        const list = zen.querySelector(".pe-zen-options");
        source.value = active.original.slice(active.start, active.end);
        contextLabel.textContent = active.side + (active.preview ? " preview" : " template");
        const templates = {
            Rewrite:"Improve clarity while preserving meaning.",
            Expand:"Add concrete visual details.",
            Condense:"Use fewer words while preserving key details.",
            Alternatives:"Give three distinct replacements, one per line without numbering.",
            Cinematic:"Describe the framing, lighting and atmosphere in cinematic language. Keep the subject and action.",
            "Prompt tags":"Convert the selection to concise comma-separated visual tags.",
            "Natural language":"Turn the selection into a fluent visual description without adding new subjects.",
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
            command.value = templates[picker.value] ?? picker.value.slice(6);
            generateButton.textContent = "Generate";
            if (picker.value === "Custom") command.focus();
        };
        picker.value = editingCustom ? "Custom" : active.mode || "Rewrite";
        picker.onchange();
        if (picker.value === "Custom") command.value = instructions.value;
        command.oninput = () => {
            picker.value = "Custom";
            generateButton.textContent = "Generate";
        };
        savePreset.onclick = () => {
            if (active.pending) return;
            if (!command.value.trim()) return command.focus();
            instructions.value = command.value.trim();
            save.click();
            populateSaved();
            picker.value = "saved:" + instructions.value;
        };
        generateButton.onclick = () => {
            if (active.pending) return;
            if (!command.value.trim()) return command.focus();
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
            generateButton.disabled = !!active.pending;
            const review = active.review;
            list.replaceChildren();
            list.parentElement.hidden = !review || review.choices.length < 2;
            replace.disabled = append.disabled = !review;
            output.value = tokens.textContent = "";
            if (!review) return;
            const {choices, apply, notes} = review;
            generateButton.textContent = "Regenerate";
            append.hidden = review.protected;
            replace.onclick = () => apply(choices[review.selected], false);
            append.onclick = () => apply(choices[review.selected], true);
            const show = index => {
                output.value = choices[index];
                tokens.textContent = notes[index].textContent;
                review.displayed = index;
            };
            zen.refreshTokens = () => { tokens.textContent = notes[review.displayed].textContent; };
            list.onmouseleave = () => show(review.selected);
            choices.forEach((value, i) => {
                const card = document.createElement("button");
                card.textContent = value;
                card.setAttribute("aria-pressed", String(i === review.selected));
                card.onmouseenter = () => show(i);
                card.onclick = () => {
                    review.selected = i;
                    for (const el of list.children) el.setAttribute("aria-pressed", String(el === card));
                    show(i);
                };
                list.append(card);
            });
            show(review.selected);
        };
        zen.render();
        position();
        if (!readRewrite("model")) setup.click();
    };
    function close() {
        controller?.abort();
        active = null;
        panel.hidePopover();
    }
    panel.onbeforetoggle = e => {
        if (e.newState === "closed") { leaveZen(); controller?.abort(); active = null; }
    };
    cancel.onclick = close;
    dialog.addEventListener("close", close);
    function select(field, side, preview) {
        if (document.activeElement !== field || field.readOnly || field.disabled || !dialog.open) return;
        const original = field.value;
        const raw = original.slice(field.selectionStart, field.selectionEnd);
        if (!raw.trim()) return close();
        const start = field.selectionStart + raw.length - raw.trimStart().length;
        const end = start + raw.trim().length;
        if (active?.field === field && active.start === start && active.end === end) return;
        controller?.abort();
        leaveZen();
        active = {field, side, preview, original, start, end};
        settings.hidden = custom.hidden = true;
        status.textContent = "";
        setup.title = readRewrite("model")?.label || "Choose a local chat model";
        results.replaceChildren();
        panel.showPopover();
        position();
    }
    for (const [side, template] of Object.entries(templates)) {
        for (const field of [template, fields[side]]) {
            const show = () => select(field, side, field !== template);
            field.addEventListener("select", show);
            field.addEventListener("pointerup", show);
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
    function listPresets(values) {
        presets.replaceChildren(new Option("Saved instructions", ""));
        for (const value of values) presets.add(new Option(value, value));
    }
    listPresets(readRewrite("presets") || []);
    presets.onchange = () => instructions.value = presets.value;
    save.onclick = remove.onclick = e => {
        const value = instructions.value.trim();
        const values = (readRewrite("presets") || []).filter(v => v !== value);
        if (e.currentTarget === save && value) values.unshift(value);
        saveRewrite("presets", values);
        listPresets(values);
        presets.value = value;
    };
    async function request(body, use) {
        controller?.abort();
        const current = controller = new AbortController();
        active.pending = true;
        active.review = null;
        zen?.render();
        status.textContent = "Waiting for local AI…";
        results.replaceChildren();
        position();
        try {
            const response = await api.fetchApi("/promptenvy/local-ai", {
                method:"POST", headers:{"Content-Type":"application/json"},
                body:JSON.stringify(body), signal:current.signal,
            });
            const data = await response.json();
            if (current.signal.aborted) return;
            if (!response.ok) throw Error(data.error || "Local request failed.");
            status.textContent = "";
            use(data, current.signal);
        } catch (error) {
            if (!current.signal.aborted) status.textContent = error.message;
        }
        if (active && !current.signal.aborted) {
            active.pending = false;
            if (zen) zen.querySelector(".pe-zen-actions button:nth-child(2)").disabled = false;
            position();
        }
    }
    const gpu = document.createElement("label");
    gpu.innerHTML = 'GGUF GPU layers · 0 CPU, -1 all <input type="number" min="-1" max="256" style="width:5em">';
    settings.append(gpu);
    const layerInput = gpu.querySelector("input");
    layerInput.onchange = () => {
        const saved = readRewrite("model");
        if (saved?.provider === "native" && model.value === saved.model)
            saveRewrite("model", {...saved, layers:Number(layerInput.value)});
    };
    setup.onclick = () => {
        settings.hidden = false;
        provider.value = readRewrite("model")?.provider || "native";
        discover.click();
    };
    provider.onchange = discover.onclick = () => {
        gpu.hidden = provider.value !== "native";
        layerInput.value = readRewrite("model")?.layers ?? 0;
        model.replaceChildren(new Option("Choose a chat model", ""));
        request({action:"models", provider:provider.value}, data => {
            for (const id of data.models) model.add(new Option(data.entries?.[id]?.label || id, id));
            const saved = readRewrite("model");
            if (saved?.provider === provider.value && data.models.includes(saved.model)) model.value = saved.model;
            status.textContent = data.models.length ? "Choose a model, then a rewrite action." : "No models found.";
        });
    };
    model.onchange = () => {
        if (!model.value) return;
        saveRewrite("model", {provider:provider.value, model:model.value, label:model.selectedOptions[0].text,
            layers:Number(layerInput.value), context:readRewrite("model")?.context});
        setup.title = model.selectedOptions[0].text;
        settings.hidden = true;
        status.textContent = "Using " + setup.title;
        position();
    };
    edit.onclick = () => { custom.hidden = false; position(); instructions.focus(); };
    run.onclick = () => generate("Custom");
    for (const button of [rewrite, expand, condense, alternatives]) button.onclick = () => generate(button.textContent);

    function generate(mode) {
        const config = readRewrite("model");
        if (!config) return setup.click();
        const {field, original, start, end, side, preview} = active;
        const before = original.slice(0, start), after = original.slice(end);
        let mask;
        try { mask = protectRewrite(original, start, end); }
        catch (error) { status.textContent = error.message; position(); return; }
        settings.hidden = true;
        active.mode = mode;
        custom.hidden = !!zen || mode !== "Custom";
        const {provider, model, context, layers} = config;
        request({provider, model, context, layers, action:"rewrite", mode, side,
            instructions:mode === "Custom" ? instructions.value : "",
            prompt:mask.prompt, before:before.slice(-240), after:after.slice(0,240)}, (data, signal) => {
            const lines = mode === "Alternatives" ? data.text.split(/\r?\n/).filter(s => s.trim()).slice(0,3) : [data.text];
            const choices = lines.map(line => mask.restore(line.trim()));
            function apply(value, append) {
                if (signal.aborted || field.value !== original || field.disabled || field.readOnly) {
                    status.textContent = "Prompt changed. Select the text again.";
                    return;
                }
                close();
                if (preview) checkpoint();
                field.focus();
                field.setSelectionRange(append ? end : start, end);
                const insert = append ? ", " + value : value;
                // Keep the browser's native undo transaction when available.
                if (!document.execCommand?.("insertText", false, insert)) {
                    field.setRangeText(insert, append ? end : start, end, "end");
                    field.dispatchEvent(new Event("input", {bubbles:true}));
                }
            }
            function add(tag, label, click) {
                const el = document.createElement(tag);
                el.textContent = label;
                if (click) el.onclick = click;
                results.append(el);
                return el;
            }
            add("p", "Original · " + original.slice(start, end));
            const notes = choices.map(value => {
                add("p", value);
                add("button", "Replace", () => apply(value, false));
                if (!mask.protected) add("button", "Append", () => apply(value, true));
                return add("small", "");
            });
            add("button", "Regenerate", () => generate(mode));
            active.review = {choices, notes, apply, selected:0, protected:mask.protected};
            zen?.render();
            count(original, choices.map(value => ({text:before + value + after}))).then(({counts, family}) => {
                if (signal.aborted || !counts) return;
                notes.forEach((note, i) => note.textContent = family + " tokens · " + counts[0].tokens + " → " + counts[i+1].tokens);
                zen?.refreshTokens?.();
                position();
            });
        });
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
    bar.append(label, eject);
    anchor.before(bar);
    let timer, revision = 0;
    const visible = () => panel.open || panel.matches(":popover-open");
    async function refresh(job) {
        const version = ++revision;
        clearTimeout(timer);
        if (!visible()) return;
        if (job) {
            eject.disabled = true;
            label.textContent = "Stopping native worker… ";
        }
        try {
            const response = await api.fetchApi("/promptenvy/local-ai", {
                method:"POST", headers:{"Content-Type":"application/json"},
                body:JSON.stringify({provider:"native", action:job ? "eject" : "status", job}),
                signal:AbortSignal.timeout(5000),
            });
            const data = await response.json();
            if (revision !== version || !visible()) return;
            if (!response.ok) throw Error(data.error || "Native status unavailable");
            label.textContent = data.job ?
                [data.phase, data.model, data.device, data.seconds + "s"].join(" · ") + " " : "Native AI · Idle";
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
}
