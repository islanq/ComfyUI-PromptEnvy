import { civitaiKeyId, communityRequest, describePage, installedModels, matchesModel, ratingId, ratings, saveRating } from "./community_store.js";
import { button, element, field, setOptions } from "./components.js";
import { savedAt } from "./save_notice.js";
import { mountTagGraph } from "./tag_graph.js";
import { createModal, openModal } from "./ui.js";

export function openCommunity(api, context, drag, settings, activate) {
    let choices = [], page, collecting = false;
    const select = field("select", "Community model", {onchange:reset});
    const rating = field("select", "Maximum rating", {onchange:changeRating});
    setOptions(rating, ratings.map(label => [label, label]));
    const saved = settings.getSettingValue(ratingId);
    rating.value = ratings.includes(saved) ? saved : "PG";
    const key = element("input", {
        type:"password", autocomplete:"off", spellcheck:false, placeholder:"This panel only",
        value:settings.getSettingValue(civitaiKeyId) || "", oninput:reset,
    });
    const lookup = button("Look up model", () => fetchPage("lookup"));
    const refresh = button("Refresh", () => fetchPage("refresh"));
    const more = button("Next page", () => fetchPage("more"));
    const batch = button("Collect 5 pages", collect);
    const train = button("Train on CPU", () => fetchPage("train"));
    const use = button("Use for suggestions", () => {
        activate(page, choices[select.value].name, rating.value);
        panel.close();
    });
    const status = element("p", {role:"status"});
    const result = element("div", {className:"pe-community-result"});

    const panel = createModal("Community · Civitai", "pe-panel pe-panel-small pe-community", "Close Community");
    panel.dataset.layout = "PromptEnvy.pe-editor.pe-lists.pe-community.layout.v1";
    panel.append(
        element("label", {}, "Installed model ", select),
        element("label", {}, "Maximum rating ", rating),
        element("label", {}, "Optional Civitai API key ", key),
        element("p", {textContent:"Includes lower ratings. Civitai limits anonymous results and applies your account settings when signed in. Use a key only on a trusted local or HTTPS server."}),
        element("p", {textContent:"Lookup sends the model hash and optional key through ComfyUI to Civitai. Metadata is cached in your profile."}),
        element("div", {}, lookup, " ", refresh, " ", more, " ", batch, " ", train, " ", use),
        status, result,
    );

    function busy(active) {
        select.disabled = rating.disabled = key.disabled = active;
        lookup.disabled = active || !select.value;
        refresh.disabled = train.disabled = active || !page;
        more.disabled = active || !page?.more;
        batch.disabled = !collecting && (active || !page?.more);
        use.hidden = !activate;
        use.disabled = active || !page || context.ambiguous ||
            Boolean(context.model && !matchesModel(choices[select.value], context.model));
        use.title = context.ambiguous ? "Multiple workflow models detected" :
            context.model ? "Select the active checkpoint · " + context.model : "Use on this node until a checkpoint is detected";
    }

    function reset() {
        page = null;
        result.textContent = "";
        status.textContent = select.value ? "Most Collected · Up to 50 results per page." : "Choose a model to continue.";
        busy(false);
    }

    async function changeRating() {
        reset();
        try {
            await saveRating(settings, rating.value);
            savedAt("Saved in the active ComfyUI profile · comfy.settings.json · " + ratingId);
        } catch {
            status.textContent = "Rating changed for this panel only. Could not save preference.";
        }
    }

    async function fetchPage(action) {
        busy(true);
        status.textContent = action === "train" ? "Training on cached prompts…" : "Checking model and loading metadata… First-time hashing can take several minutes.";
        try {
            const token = key.value.trim();
            const {page:data, response} = await communityRequest(api, choices[select.value], action,
                {version:page?.model.id, rating:rating.value, token});
            if (!data.cached || action === "train") savedAt(response);
            page = data;
            const model = data.model;
            status.textContent = [model.name, model.version, model.base, "Version " + model.id].filter(Boolean).join(" · ");
            result.textContent = describePage(data, rating.value, key.value.trim(), activate);
            renderIntelligenceLab(result, data.lab);
            return true;
        } catch (error) {
            status.textContent = error.message;
        } finally { busy(collecting); }
    }

    async function collect() {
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
    }

    async function loadModels() {
        busy(true);
        status.textContent = "Reading installed model names…";
        try {
            choices = await installedModels(api);
        } catch (error) {
            status.textContent = error.message;
            return;
        }
        select.add(new Option("Choose a model…", ""));
        for (const kind of new Set(choices.map(choice => choice.kind))) {
            const group = element("optgroup", {label:kind === "checkpoints" ? "Checkpoints" : "Diffusion models"});
            choices.forEach((choice, i) => { if (choice.kind === kind) group.append(new Option(choice.name, i)); });
            select.append(group);
        }
        const active = choices.flatMap((choice, i) => matchesModel(choice, context.model) ? [i] : []);
        if (active.length === 1) select.value = active[0];
        reset();
        if (!choices.length) status.textContent = "No installed models found.";
    }

    panel.addEventListener("close", () => { key.value = ""; });
    openModal(panel, drag);
    loadModels();
    return panel;
}

function renderIntelligenceLab(result, lab) {
    if (!lab) return;
    const box = document.createElement("section");
    box.className = "pe-lab";
    box.innerHTML = `<strong>Intelligence Lab · Tag associations</strong><p></p>
        <select aria-label="Explore tag"></select>
        <div aria-live="polite"></div>
        <p>Cosine similarity measures overlap. Small samples can score highly. Only pairs shared by at least two distinct tag sets appear.</p>
        <strong>LoRA usage · Mean recorded weight</strong><div></div>`;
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
