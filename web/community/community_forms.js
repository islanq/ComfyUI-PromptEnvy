// The Community window's forms: a new collection and its progress, a new vault, and merging.
import { civitaiKeyId, collectionName, count, minimum, ratingId, ratings, saveSetting } from "./community_store.js";
import { button, element, field, iconSelect, panelSection, searchBox, setLabel, setOptions } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { scriptCatalog } from "../editor/script_search.js";

// Civitai sends up to this many images per request.
const batch = 200;
const amounts = [["200 · quick look", 200], ["1,000 · good start", 1000], ["2,000 · recommended", 2000], ["4,000 · everything", 4000]];

export function showNewCollection(community, api) {
    const {context, families, main, settings, status} = community;
    community.turnTo("new");
    const family = field("select", "Model family"), amount = field("select", "Images to search"), sort = field("select", "Order");
    setOptions(family, families.map(name => [name, name]));
    if (families.includes(context.family)) family.value = context.family;
    setOptions(amount, amounts);
    amount.value = 2000;
    setOptions(sort, [["Most collected", "Most Collected"], ["Most reactions", "Most Reactions"]]);
    const rating = field("select", "Maximum rating", {onchange:() => saveSetting(settings, ratingId, rating.value).catch(() => {
        status.textContent = "Rating changed for this search only. Could not save it.";
    })});
    setOptions(rating, ratings.map(name => [name, name]));
    rating.value = settings.getSettingValue(ratingId) || "PG";
    const key = field("input", "Civitai API key", {type:"password", autocomplete:"off", spellcheck:false, placeholder:"Optional",
        value:settings.getSettingValue(civitaiKeyId) || ""});
    const tags = tagPicker(api, status);
    const row = (label, control, note) => element("label", {}, element("b", {textContent:label}), control, note ? element("small", {textContent:note}) : "");
    main.replaceChildren(
        element("h3", {textContent:"New collection"}),
        element("p", {textContent:"Collect the best-loved prompts for a model family, train an embedding on them, and let it suggest wording as you type."}),
        element("div", {className:"pe-community-form"},
            row("Model family", iconSelect("cube", family)),
            row("Images to search", iconSelect("images", amount)),
            row("Maximum rating", iconSelect("eye", rating), "Includes lower ratings."),
            row("Order", iconSelect("sort-descending", sort)),
            element("div", {className:"pe-community-tags"}, element("b", {textContent:"Tags"}), tags.view,
                element("small", {textContent:"Optional, up to 8. Results must have every tag, so use one or two for a large collection."}))),
        element("details", {}, element("summary", {textContent:"Civitai account"}), key,
            element("p", {textContent:"Anonymous results are limited. A read-only key uses your account's permissions. Only enter one on a trusted local or HTTPS server."})),
        button("Collect prompts", () => {
            const search = {family:family.value, tags:tags.names(), rating:rating.value, sort:sort.value};
            collect(community, search, Number(amount.value), key.value.trim());
        }, {icon:"download-simple", className:"pe-button-accept"}),
        element("p", {}, element("small", {textContent:"Sends the family, tag numbers and rating to Civitai when you click. Your prompts, files and history are never sent."})));
}

// Tag names come from the Civitai list that ships with PromptEnvy.
function tagPicker(api, status) {
    const chosen = new Set(), chips = element("div", {className:"pe-community-chips"});
    const matches = element("div", {className:"pe-community-chips", role:"group", ariaLabel:"Matching tags"});
    let tags = {};
    scriptCatalog(api).then(catalog => { tags = catalog.tags; }).catch(() => { status.textContent = "Could not load the tag list."; });
    function pick(name) {
        if (chosen.size < 8) chosen.add(name);
        search.value = "";
        draw();
        search.focus();
    }
    function remove(name) {
        chosen.delete(name);
        draw();
        search.focus();
    }
    function draw() {
        chips.replaceChildren(...[...chosen].map(name => {
            const chip = button(name, () => remove(name), {ariaLabel:"Remove " + name, className:"pe-chosen"});
            chip.append(icon("x"));
            return chip;
        }));
        const words = search.value.toLowerCase().replaceAll("_", " ").split(/\s+/).filter(Boolean);
        const found = words.length ? Object.keys(tags).filter(name => !chosen.has(name) && words.every(word => name.includes(word)))
            .sort((a, b) => a.length - b.length).slice(0, 10) : [];
        matches.replaceChildren(...found.length || !words.length ? found.map(name => button(name, () => pick(name), {icon:"plus-circle", kind:"write", content:true})) : ["No Civitai tag matches. Try another word."]);
    }
    const search = field("input", "Tags", {type:"search", placeholder:"Such as portrait or outdoors", oninput:draw, onkeydown:event => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        matches.querySelector("button")?.click();
    }});
    return {view:element("div", {}, chips, searchBox(search), matches), names:() => [...chosen]};
}

// Search Civitai one batch at a time, until enough images are found, none are left or Stop is clicked.
// The request describes a new collection, or has only the ID of one to continue.
export async function collect(community, request, amount, token) {
    const {list, main, panel, status} = community;
    if (community.working) return;
    // Opening another page would hide the progress and the Stop button.
    community.working = list.inert = true;
    let stopping = false, set;
    const stop = button("Stop", () => { stopping = true; stop.disabled = true; }, {icon:"stop", kind:"remove"});
    const bar = element("progress", {max:amount, value:0, ariaLabel:"Images searched"});
    const message = element("p", {role:"status", textContent:"Asking Civitai…"});
    main.replaceChildren(panelSection("Collecting prompts", "download-simple", "write", bar, message, stop));
    status.textContent = "";
    const next = async data => { set = community.store(await community.request({action:"collect", token:token || undefined, ...data})); };
    try {
        await next(request);
        // A continued collection's total already includes the batch that just arrived.
        const goal = request.id ? set.received + amount - batch : amount;
        bar.max = goal;
        while (set.more && set.received < goal && !stopping && panel.open) {
            bar.value = set.received;
            message.textContent = count(set.prompts, "prompt") + " found in " + count(set.received, "image") + "…";
            await next({id:set.id});
        }
    } catch (error) { status.textContent = error.message; }
    community.working = list.inert = false;
    if (!panel.open) return;
    const problem = status.textContent;
    set ??= community.sets.find(other => other.id === request.id);
    if (set) community.showSet(set);
    else community.showNew();
    status.textContent = problem || (stopping ? "Stopped. What was found is saved." : set.more ? "" : "That is everything Civitai returned.");
}

// Comes back to a collection's gallery when it was opened from there, saving the image dropped on the button.
export function showNewVault(community, from, item) {
    const {main, status} = community;
    community.turnTo("vault");
    const name = field("input", "Vault name", {maxLength:80, placeholder:"Such as Moody portraits"});
    const create = () => community.run("Creating…", async () => {
        const vault = await community.createVault(name.value);
        if (item) community.store(await community.request({action:"save", id:from.id, image:item.image, vault:vault.id, saved:true}));
        community.showSet(from ?? vault);
        if (item) status.textContent = "Saved to " + vault.name + ".";
    });
    main.replaceChildren(
        element("h3", {textContent:"New training vault"}),
        element("p", {textContent:"Save favorite prompts here from any collection. Add a vault to other trainings, or train it on its own once it has " + minimum + " prompts."}),
        element("form", {className:"pe-community-actions", onsubmit:event => { event.preventDefault(); create(); }},
            name, button("Create vault", null, {type:"submit", icon:"star", className:"pe-button-accept"})));
    name.focus();
}

export function showMerge(community) {
    const {main, sets, status} = community;
    community.turnTo("merge");
    const chosen = new Map();
    const joined = () => [...chosen.values()].map(collectionName).join(" + ");
    const name = field("input", "Name", {maxLength:80});
    const merge = button("Merge", () => community.run("Merging…", async () => {
        const merged = await community.request({action:"merge", ids:[...chosen.keys()], name:name.value.trim() || joined().slice(0, 80)});
        community.showSet(community.store(merged));
        status.textContent = "Merged. The originals are unchanged.";
    }), {className:"pe-button-accept"});
    function update() {
        merge.disabled = chosen.size < 2;
        setLabel(merge, "arrows-merge", chosen.size < 2 ? "Choose at least two" : "Merge " + chosen.size);
        name.placeholder = joined() || "Named after what you choose";
    }
    update();
    main.replaceChildren(
        element("h3", {textContent:"Merge collections"}),
        element("p", {textContent:"Makes a new collection with every prompt from the ones you choose. Your votes come along, and images found twice count once."}),
        element("div", {className:"pe-community-choices", role:"group", ariaLabel:"Collections to merge"}, ...sets.map(set => choice(set, false, checked => {
            if (checked) chosen.set(set.id, set);
            else chosen.delete(set.id);
            update();
        }))),
        element("label", {className:"pe-community-name"}, "Name", name), merge);
}

// A checkbox for a collection, with its number of prompts.
export function choice(set, checked, change) {
    return element("label", {}, element("input", {type:"checkbox", checked, onchange:event => change(event.currentTarget.checked)}),
        element("span", {textContent:collectionName(set)}), element("small", {textContent:count(set.prompts, "prompt")}));
}
