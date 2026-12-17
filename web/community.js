export function openCommunity(api, context, drag) {
    const panel = document.createElement("dialog");
    panel.className = "pe-editor pe-lists pe-community";
    panel.innerHTML = `<header><strong>Community · Civitai</strong><button>Done</button></header>
        <label>Installed model <select aria-label="Community model" style="width:100%"></select></label>
        <p>Lookup sends the file’s SHA-256 hash to Civitai. Public PG metadata stays in your ComfyUI profile. No model, local filename, or prompt is uploaded.</p>
        <div><button disabled>Look up model</button> <button disabled>Refresh</button>
        <button disabled>Next page</button></div>
        <p role="status"></p><div style="overflow:auto;white-space:pre-line"></div>`;
    const [done, lookup, refresh, more] = panel.querySelectorAll("button");
    const select = panel.querySelector("select"), status = panel.querySelector('[role="status"]');
    const result = panel.lastElementChild;
    const choices = [];
    let page;
    function busy(active) {
        select.disabled = active;
        lookup.disabled = active || !select.value;
        refresh.disabled = active || !page;
        more.disabled = active || !page?.more;
    }
    select.onchange = () => {
        page = null;
        result.textContent = "";
        status.textContent = select.value ? "Most Collected · Up to 50 results per page." : "Choose a model to continue.";
        busy(false);
    };
    async function fetchPage(action) {
        busy(true);
        status.textContent = "Checking model and loading metadata… First-time hashing can take several minutes.";
        try {
            const response = await api.fetchApi("/promptenvy/community", {
                method:"POST", headers:{"Content-Type":"application/json"},
                body:JSON.stringify({...choices[select.value], action, version:page?.model.id}),
            });
            const data = await response.json();
            if (!response.ok) throw Error(data.error || "Community lookup failed.");
            page = data;
            const model = data.model;
            status.textContent = [model.name, model.version, model.base, "Version " + model.id].filter(Boolean).join(" · ");
            result.textContent = [
                (data.cached ? "Cached" : "Fetched") + " · " + new Date(data.fetched * 1000).toLocaleString(),
                "Most Collected · " + data.pages + " of up to 5 pages",
                data.matched + " distinct matching images from " + data.received + " results",
                data.prompts + " with positive prompts",
                data.weighted + " with recorded LoRA weights",
                "Metadata only. These samples do not affect suggestions yet.",
            ].join("\n");
        } catch (error) {
            status.textContent = error.message;
        } finally { busy(false); }
    }
    lookup.onclick = () => fetchPage("lookup");
    refresh.onclick = () => fetchPage("refresh");
    more.onclick = () => fetchPage("more");
    done.onclick = () => panel.close();
    panel.onclose = () => panel.remove();
    document.body.append(panel);
    panel.showModal();
    drag(panel);
    busy(true);
    status.textContent = "Reading installed model names…";
    api.fetchApi("/promptenvy/community", {cache:"no-store"}).then(async response => {
        if (!response.ok) throw Error("Could not list installed models.");
        const models = await response.json();
        select.add(new Option("Choose a model…", ""));
        const matches = [];
        for (const [kind, paths] of Object.entries(models)) {
            const group = document.createElement("optgroup");
            group.label = kind === "checkpoints" ? "Checkpoints" : "Diffusion models";
            for (const name of paths) {
                const index = choices.push({kind, name}) - 1;
                group.append(new Option(name, String(index)));
                if (name.replaceAll("\\", "/").toLowerCase() === context.model) matches.push(index);
            }
            select.append(group);
        }
        if (matches.length === 1) select.value = String(matches[0]);
        select.onchange();
        if (!choices.length) status.textContent = "No installed models found.";
    }).catch(error => { status.textContent = error.message; });
}
