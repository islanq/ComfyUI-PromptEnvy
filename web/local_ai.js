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
    embed.onchange = chat.onchange = ready;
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
    drag(panel);
    discover.click();
}
