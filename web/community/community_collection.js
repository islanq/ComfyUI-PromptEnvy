// One collection or vault in the Community window: training, its actions and its three pages.
import { activeEmbedding, civitaiKeyId, collectionName, count, loadEmbedding, minimum, useEmbedding } from "./community_store.js";
import { choice, collect } from "./community_forms.js";
import { mountGallery } from "./community_gallery.js";
import { mountInsights } from "./community_insights.js";
import { button, element, iconButton, toolbar } from "../shared/components.js";
import { historyWording } from "../history/history_store.js";
import { icon } from "../shared/icons.js";
import { mountTagGraph } from "./tag_graph.js";
import { showPrompt } from "../shared/ui.js";

// How many prompts work well, and where more stopped helping in testing.
const useful = 300, plenty = 1000;

export function showCollection(community, api, set, page = "Analytics") {
    community.turnTo(set.id);
    const inUse = activeEmbedding("positive")?.id === set.id;
    const bar = element("progress", {max:plenty, ariaLabel:"Prompts collected"}), ready = element("span");
    const train = trainButton(community, api, set, inUse);
    // Votes and removals change these without redrawing the gallery.
    function refresh() {
        const usable = set.prompts - set.omitted + set.extra;
        bar.value = Math.min(usable, plenty);
        ready.textContent = count(set.prompts, "prompt") + (set.kind === "vault" ? " saved. " : " from " + count(set.received, "image") + ". ") +
            (set.extra ? "Vaults add " + set.extra.toLocaleString() + ". " : "") + trainingAdvice(set, usable);
        train.disabled = usable < minimum;
    }
    const view = element("div", {className:"pe-community-view"});
    const pageIcons = {Analytics:["chart-bar", "keep"], Gallery:["images", "write"], Explore:["graph", "direct"]};
    const pages = {
        Analytics:() => showAnalytics(community, api, set, view),
        Gallery:() => mountGallery(community, set, view, refresh),
        Explore:() => showExplore(community, api, set, view),
    };
    const tabs = Object.keys(pages).map(label => {
        const [name, kind] = pageIcons[label];
        return button(label, () => open(label), {icon:name, kind, disabled:label !== "Gallery" && !set.trained});
    });
    function open(label) {
        page = label;
        for (const tab of tabs) tab.ariaCurrent = tab.textContent === label ? "page" : "false";
        view.replaceChildren();
        pages[label]();
    }
    community.main.replaceChildren(
        element("h3", {}, collectionName(set), inUse ? element("span", {className:"pe-in-use", textContent:"● In use"}) : ""),
        element("div", {className:"pe-community-ready"}, bar, ready),
        set.trained && set.changed ? element("p", {className:"pe-community-changed"}, icon("warning-circle", "refine"), "Changed since training. Train again to include it.") : "",
        vaultChoices(community, set, () => page),
        element("div", {className:"pe-community-actions"}, train, useButton(community, api, set, inUse, () => page),
            button("Collect 1,000 more", () => collect(community, {id:set.id}, 1000, community.settings.getSettingValue(civitaiKeyId) || ""),
                {icon:"download-simple", kind:"write", hidden:!set.more}),
            deleteButton(community, set, inUse)),
        toolbar("Collection pages", {Pages:tabs}), view);
    refresh();
    open(set.trained ? page : "Gallery");
}

// Whether there are enough prompts to train on, and how to get more.
function trainingAdvice(set, usable) {
    if (usable < minimum) return "Needs at least " + minimum + " to train. " + (
        set.kind === "vault" ? "Until then, add it to another collection’s training." :
        set.kind === "merged" ? "Merge in more or add a vault." : "Collect more, use fewer tags or add a vault.");
    if (usable < useful) return "Enough to try. " + useful + " or more works better.";
    if (usable < plenty) return "Good to train. Results improve up to about " + plenty.toLocaleString() + ".";
    return "Plenty to train on.";
}

function trainButton(community, api, set, inUse) {
    return button(set.trained ? "Train again" : "Train embedding", () => community.run("Training on this computer…", async () => {
        const next = community.store(await community.request({action:"train", id:set.id}));
        if (inUse) useEmbedding(await loadEmbedding(api, set.id));
        community.showSet(next);
        community.status.textContent = "Trained on " + count(next.trained.prompts, "prompt") + ".";
    }), {icon:"brain", kind:set.trained && !set.changed ? "direct" : "", className:set.trained && !set.changed ? "" : "pe-button-accept"});
}

// Turns the embedding on or off for suggestions, then returns to the open page.
function useButton(community, api, set, inUse, openPage) {
    const main = set.trained && !set.changed && !inUse;
    return button(inUse ? "Stop using" : "Use for suggestions", () => community.run("Loading…", async () => {
        useEmbedding(inUse ? undefined : await loadEmbedding(api, set.id));
        community.showSet(set, openPage());
        community.status.textContent = inUse ? "Suggestions now come from your history only." : "In use for positive prompts. Set the balance above.";
    }), {icon:inUse ? "stop" : "sparkle", kind:inUse ? "remove" : main ? "" : "write",
        disabled:!set.trained, title:set.trained ? "" : "Train it first", className:main ? "pe-button-accept" : ""});
}

function deleteButton(community, set, inUse) {
    return iconButton("trash", "Delete…", async event => {
        if (!await showPrompt({title:set.kind === "vault" ? "Delete this vault?" : "Delete this collection?", event, action:"Delete", danger:true,
            message:collectionName(set) + "\n" + count(set.prompts, "prompt") + ", your votes and the trained embedding are removed from this computer."})) return;
        community.run("Deleting…", async () => {
            await community.request({action:"delete", id:set.id});
            if (inUse) useEmbedding();
            community.sets = community.sets.filter(other => other.id !== set.id);
            community.showNew();
            // Collections that trained with a deleted vault have changed.
            await community.reload();
            community.drawSidebar();
            community.status.textContent = "Deleted.";
        });
    }, {kind:"remove"});
}

// Checkboxes for the vaults this collection also trains with.
function vaultChoices(community, set, openPage) {
    const vaults = community.vaults();
    if (set.kind === "vault" || !vaults.length) return "";
    return element("div", {className:"pe-community-choices", role:"group", ariaLabel:"Also train with"},
        element("b", {textContent:"Also train with"}), ...vaults.map(vault => choice(vault, set.vaults.includes(vault.id), checked => {
            const chosen = checked ? [...set.vaults, vault.id] : set.vaults.filter(id => id !== vault.id);
            community.run("Saving…", async () => {
                community.showSet(community.store(await community.request({action:"vaults", id:set.id, vaults:chosen})), openPage());
                community.status.textContent = checked ? "Added. Its favorites count as promoted." : "Removed from this training.";
            });
        })));
}

// Fill a page once its data arrives, unless another page or collection was opened meanwhile.
async function showWhenLoaded(community, set, view, load) {
    view.textContent = "Loading…";
    try {
        const content = await load();
        if (view.isConnected && community.current === set.id && view.textContent === "Loading…") view.replaceChildren(content());
    } catch (error) { view.textContent = error.message; }
}

function showAnalytics(community, api, set, view) {
    return showWhenLoaded(community, set, view, async () => {
        const [embedding, personal] = await Promise.all([loadEmbedding(api, set.id), historyWording(api, "positive")]);
        return () => mountInsights({set, embedding, personal, slider:community.slider, inUse:activeEmbedding("positive")?.id === set.id});
    });
}

function showExplore(community, api, set, view) {
    return showWhenLoaded(community, set, view, async () => {
        const embedding = await loadEmbedding(api, set.id);
        return () => mountTagGraph(embedding);
    });
}
