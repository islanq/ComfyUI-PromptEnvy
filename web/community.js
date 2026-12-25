import { savedAt } from "./save_notice.js";
const civitaiKeyId = "PromptEnvy.Community.CivitaiKey";
const ratingId = "PromptEnvy.Community.MaximumRating";
const ratings = ["PG", "PG-13", "R", "X", "XXX"];

export function setupCommunity(settings) {
    settings.addSetting({
        id:civitaiKeyId, name:"Civitai API key", type:"text", defaultValue:"",
        attrs:{type:"password", autocomplete:"off", spellcheck:false},
        tooltip:"Optional read-only key stored in ComfyUI settings for Community and Civitai micro-scripts. Leave blank for panel-only use.",
    });
    for (const source of ["Overlap", "Learned"]) settings.addSetting({
        id: "PromptEnvy.Community." + source, type:"slider", name:source + " influence",
        defaultValue:50, attrs:{min:0, max:100, step:5},
        tooltip:"Weight in positive suggestions after activating a Community collection. Zero disables this source.",
    });
    settings.addSetting({
        id: ratingId, type: "combo", name: "Maximum Civitai rating", options: ratings, defaultValue: "PG",
        tooltip: "Community metadata and Civitai micro-scripts. Includes all ratings up to the selected level.",
    });
}

export function openCommunity(api, context, drag, settings, activate) {
    const panel = document.createElement("dialog");
    panel.className = "pe-editor pe-lists pe-community";
    panel.innerHTML = `<header><strong>Community · Civitai</strong><button>Done</button></header>
        <label>Installed model <select aria-label="Community model" style="width:100%"></select></label>
        <label>Maximum rating <select aria-label="Maximum rating"></select></label>
        <label>Optional Civitai API key <input type="password" autocomplete="off" spellcheck="false" placeholder="This panel only"></label>
        <p>Includes lower ratings. Civitai limits anonymous results and applies your account settings when signed in. Use a key only on a trusted local or HTTPS server.</p>
        <p>Lookup sends the model hash and optional key through ComfyUI to Civitai. Metadata is cached in your profile.</p>
        <div><button disabled>Look up model</button> <button disabled>Refresh</button>
        <button disabled>Next page</button>
        <button disabled>Collect 5 pages</button> <button disabled>Train on CPU</button> <button disabled>Use for suggestions</button></div>
        <p role="status"></p><div style="overflow:auto;white-space:pre-line"></div>`;
    const [done, lookup, refresh, more, batch, train, use] = panel.querySelectorAll("button");
    const select = panel.querySelector("select"), status = panel.querySelector('[role="status"]');
    const result = panel.lastElementChild;
    const rating = panel.querySelector('[aria-label="Maximum rating"]');
    const key = panel.querySelector("input");
    key.value = settings.getSettingValue(civitaiKeyId) || "";
    for (const label of ratings) rating.add(new Option(label, label));
    const saved = settings.getSettingValue(ratingId);
    rating.value = ratings.includes(saved) ? saved : "PG";
    const choices = [];
    let page, collecting = false;
    function busy(active) {
        select.disabled = rating.disabled = key.disabled = active;
        lookup.disabled = active || !select.value;
        refresh.disabled = active || !page;
        batch.disabled = !collecting && (active || !page?.more);
        use.hidden = !activate;
        use.disabled = active || !page || context.ambiguous || Boolean(context.model &&
            choices[select.value]?.name.replaceAll("\\", "/").toLowerCase() !== context.model);
        use.title = context.ambiguous ? "Multiple workflow models detected" :
            context.model ? "Select the active checkpoint · " + context.model : "Use on this node until a checkpoint is detected";
        train.disabled = active || !page;
        more.disabled = active || !page?.more;
    }
    select.onchange = () => {
        page = null;
        result.textContent = "";
        status.textContent = select.value ? "Most Collected · Up to 50 results per page." : "Choose a model to continue.";
        busy(false);
    };
    key.oninput = () => select.onchange();
    rating.onchange = async () => {
        select.onchange();
        try {
            if (settings.setSettingValueAsync) await settings.setSettingValueAsync(ratingId, rating.value);
            else await settings.setSettingValue(ratingId, rating.value);
            savedAt("Saved in the active ComfyUI profile · comfy.settings.json · " + ratingId);
        } catch {
            status.textContent = "Rating changed for this panel only. Could not save preference.";
        }
    };
    async function fetchPage(action) {
        busy(true);
        status.textContent = action === "train" ? "Training on cached prompts…" : "Checking model and loading metadata… First-time hashing can take several minutes.";
        try {
            const response = await api.fetchApi("/promptenvy/community", {
                method:"POST", headers:{"Content-Type":"application/json"},
                body:JSON.stringify({...choices[select.value], action, version:page?.model.id,
                    rating:rating.value, token:key.value.trim() || undefined}),
            });
            const data = await response.json();
            if (!response.ok) throw Error(data.error || "Community lookup failed.");
            if (!data.cached || action === "train") savedAt(response);
            page = data;
            const model = data.model;
            status.textContent = [model.name, model.version, model.base, "Version " + model.id].filter(Boolean).join(" · ");
            result.textContent = [
                (data.cached ? "Cached" : "Fetched") + " · " + new Date(data.fetched * 1000).toLocaleString(),
                "Most Collected · " + data.pages + " of up to " + data.maxPages + " pages",
                data.matched + " distinct matching images from " + data.received + " results",
                "Up to " + rating.value + " · " + (key.value.trim() ? "Account" : "Public"),
                Object.entries(data.counts || {}).filter(([,n]) => n).map(([label,n]) => label + " " + n).join(" · "),
                data.prompts + " with positive prompts",
                data.weighted + " with recorded LoRA weights",
                activate ? "Enable this snapshot for this node until reload or removal." : "Open positive Suggestions to use these tags.",
            ].join("\n");
            renderIntelligenceLab(result, data.lab);
            return true;
        } catch (error) {
            status.textContent = error.message;
        } finally { busy(collecting); }
    }
    use.onclick = () => {
        activate(page, choices[select.value].name, rating.value);
        panel.close();
    };
    lookup.onclick = () => fetchPage("lookup");
    refresh.onclick = () => fetchPage("refresh");
    more.onclick = () => fetchPage("more");
    train.onclick = () => fetchPage("train");
    batch.onclick = async () => {
        if (collecting) {
            collecting = false;
            batch.disabled = true;
            return;
        }
        collecting = true;
        batch.textContent = "Stop after page";
        for (let i = 0; i < 5 && collecting && panel.open && page.more; i++) {
            if (!await fetchPage("more")) break;
        }
        collecting = false;
        batch.textContent = "Collect 5 pages";
        busy(false);
    };
    done.onclick = () => panel.close();
    panel.onclose = () => { key.value = ""; panel.remove(); };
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
    return panel;
}

function renderIntelligenceLab(result, lab) {
    if (!lab) return;
    const box = document.createElement("section");
    box.style.cssText = "margin-top:14px;border-top:1px solid #8885;padding-top:12px;display:grid;gap:8px;white-space:normal";
    box.innerHTML = `<strong>Intelligence Lab · Tag associations</strong><p></p>
        <select aria-label="Explore tag" style="min-width:0;width:100%"></select>
        <div aria-live="polite" style="white-space:pre-line"></div>
        <p>Cosine similarity measures overlap. Small samples can score highly. Only pairs shared by at least two distinct tag sets appear.</p>
        <strong>LoRA usage · Mean recorded weight</strong><div style="white-space:pre-line"></div>`;
    box.querySelector("p").textContent = lab.documents + " distinct positive tag sets · " + lab.unique + " unique tags";
    const picker = box.querySelector("select");
    for (const [i, term] of lab.terms.entries()) picker.add(new Option(term.tag + " · " + term.count, i));
    picker.hidden = !lab.terms.length;
    picker.onchange = () => {
        const term = lab.terms[picker.selectedIndex];
        box.querySelector("[aria-live]").textContent = term?.neighbors.map(n =>
            n.cosine.toFixed(2) + "   " + n.tag + " · " + n.shared + " shared"
        ).join("\n") || "No recurring pairs yet. Try collecting another page.";
    };
    picker.onchange();
    box.lastElementChild.textContent = lab.loras.map(l =>
        "Version " + l.version + " · " + l.images + " images · " +
        (l.mean == null ? "No weights recorded" : l.mean + " mean from " + l.recorded)
    ).join("\n") || "No LoRA versions recorded.";
    if (lab.trained) {
        const {dimensions, neighbors, evaluation} = lab.trained;
        const title = document.createElement("strong");
        title.textContent = "Learned context · " + dimensions + " dimensions";
        const matches = document.createElement("div");
        matches.style.whiteSpace = "pre-line";
        const score = document.createElement("p");
        score.textContent = evaluation
            ? "Held-out hits in top 8 · Learned " + evaluation.learned + " vs overlap " + evaluation.overlap + " across " + evaluation.queries + " queries"
            : "More creators and recurring tags needed for a held-out comparison.";
        const overlap = picker.onchange;
        picker.onchange = () => {
            overlap();
            const tag = lab.terms[picker.selectedIndex].tag;
            matches.textContent = neighbors[tag].map(n =>
                n.cosine.toFixed(2) + "   " + n.tag + " · " + n.shared + " shared"
            ).join("\n") || "No positive context matches.";
        };
        picker.onchange();
        box.querySelector("p:nth-of-type(2)").after(title, matches, score);
    }
    if (lab.terms.length) mountTagGraph(picker, lab);
    result.append(box);
}

function mountTagGraph(picker, lab) {
    const graph = document.createElement("section");
    graph.className = "pe-tag-graph";
    graph.innerHTML = `<div><strong>Tag graph</strong>
        <select aria-label="Graph connections"><option>Overlap</option><option>Learned</option></select>
        <button type="button">Back</button></div>
        <div class="pe-network" role="group" aria-label="Connected tags"></div>
        <p>Pick a neighbor to explore. Thicker lines mean higher cosine similarity.</p>`;
    picker.after(graph);
    const mode = graph.querySelector("select");
    mode.options[1].disabled = !lab.trained;
    mode.selectedIndex = lab.trained ? 1 : 0;
    const back = graph.querySelector("button");
    const network = graph.querySelector(".pe-network");
    const history = [];
    let current = picker.selectedIndex;
    function draw() {
        back.disabled = !history.length;
        const term = lab.terms[current];
        const learned = mode.selectedIndex === 1;
        const links = learned ? lab.trained.neighbors[term.tag] : term.neighbors;
        network.replaceChildren();
        network.style.setProperty("--accent", learned ? "#af9cf6" : "#63d7ac");
        if (!links.length) {
            network.textContent = learned ? "No learned neighbors. Try Overlap." : "No recurring pairs for this tag yet.";
            return;
        }
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("aria-hidden", "true");
        const center = document.createElement("strong");
        center.textContent = center.title = term.tag;
        network.append(svg, center);
        links.forEach((link, i) => {
            const side = i % 2;
            const rows = Math.ceil((links.length - side) / 2);
            const y = 100 * (Math.floor(i / 2) + .5) / rows;
            const line = document.createElementNS(svg.namespaceURI, "line");
            for (const [key, value] of Object.entries({x1:50, y1:50, x2:side ? 86 : 14, y2:y}))
                line.setAttribute(key, value + "%");
            line.setAttribute("stroke-width", 1 + 4 * link.cosine);
            svg.append(line);
            const button = document.createElement("button");
            button.type = "button";
            button.style[side ? "right" : "left"] = "1%";
            button.style.top = y + "%";
            const label = document.createElement("span");
            label.textContent = link.tag;
            button.append(label, link.cosine.toFixed(2));
            button.title = link.tag + " · " + link.shared + " shared tag sets";
            button.onclick = () => {
                picker.selectedIndex = lab.terms.findIndex(t => t.tag === link.tag);
                picker.onchange();
                back.focus({preventScroll:true});
            };
            network.append(button);
        });
    }
    const updateLists = picker.onchange;
    picker.onchange = () => {
        if (current !== picker.selectedIndex) history.push(current);
        current = picker.selectedIndex;
        updateLists();
        draw();
    };
    back.onclick = () => {
        current = history.pop();
        picker.selectedIndex = current;
        picker.onchange();
    };
    mode.onchange = draw;
    draw();
}
