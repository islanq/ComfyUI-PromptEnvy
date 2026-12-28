// The Community window: its balance slider, sidebar and the state its pages share.
// The pages are in community_forms.js, community_collection.js and community_gallery.js.
import { activeEmbedding, balance, balanceId, collectionName, communityRequest, count, saveSetting } from "./community_store.js";
import { showCollection } from "./community_collection.js";
import { showMerge, showNewCollection, showNewVault } from "./community_forms.js";
import { button, element, field } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { createModal, openModal } from "../shared/ui.js";

// Bring the page tabs back when scrolling up, without going all the way to the top.
// In narrow windows the body scrolls instead of the part around main.
function returnTabs(body, main) {
    let last = 0;
    body.addEventListener("scroll", ({target}) => {
        if (!target.contains(main)) return;
        const moved = target.scrollTop - last;
        if (Math.abs(moved) < 4) return;
        last = target.scrollTop;
        main.classList.toggle("pe-scrolled-up", moved < 0);
    }, {capture:true, passive:true});
}

export function openCommunity(api, context, drag, settings) {
    const panel = createModal("Community", "pe-panel pe-pages pe-community", "Close Community");
    panel.querySelector("header").prepend(icon("users-three", "keep"));
    panel.dataset.layout = "PromptEnvy.pe-editor.pe-lists.pe-community.layout.v2";
    const using = element("p", {className:"pe-community-using"});
    const list = element("nav", {ariaLabel:"Collections"});
    const main = element("main");
    const status = element("p", {role:"status"});
    const {view:balanceView, slider} = balanceSlider(settings, status);
    const body = element("div", {className:"pe-community-body"}, list, element("div", {}, main, status));
    panel.append(element("div", {className:"pe-community-balance"}, using, balanceView), body);
    returnTabs(body, main);

    // Everything the pages share. They draw into main and report in status.
    const community = {
        context, settings, panel, list, main, status, slider,
        sets:[], families:[],
        current:undefined,  // The open collection's ID, or "new", "merge" or "vault" for a form.
        vaultId:undefined,  // The vault that ☆ saves to.
        dragged:undefined,  // The gallery image being dragged, as {set, item, saved}.
        working:false,      // A task is running, so don't start another.

        request:data => communityRequest(api, data),
        vaults:() => community.sets.filter(set => set.kind === "vault"),

        async reload() {
            const {sets, families} = await community.request({action:"list"});
            Object.assign(community, {sets, families});
        },

        // Run one task at a time and show its error, if any.
        async run(message, task) {
            if (community.working) return;
            community.working = main.inert = list.inert = true;
            status.textContent = message;
            try { await task(); }
            catch (error) { status.textContent = error.message; }
            finally { community.working = main.inert = list.inert = false; }
        },

        // Keep the server's latest copy of a collection.
        store(set) {
            const at = community.sets.findIndex(other => other.id === set.id);
            if (at < 0) community.sets.unshift(set);
            else community.sets[at] = set;
            drawSidebar(community, using);
            return set;
        },

        async createVault(name) {
            const vault = community.store(await community.request({action:"new_vault", name}));
            community.vaultId = vault.id;
            return vault;
        },

        // Mark a page as open in the sidebar and clear the last message.
        turnTo(page) {
            community.current = page;
            drawSidebar(community, using);
            status.textContent = "";
        },
        drawSidebar:() => drawSidebar(community, using),
        showNew:() => showNewCollection(community, api),
        showMerge:() => showMerge(community),
        showNewVault:(from, item) => showNewVault(community, from, item),
        showSet:(set, page) => showCollection(community, api, set, page),
    };

    openModal(panel, drag);
    community.run("Loading collections…", async () => {
        await community.reload();
        const start = community.sets.find(set => set.id === activeEmbedding("positive")?.id) ?? community.sets.find(set => set.family === context.family);
        if (start) community.showSet(start);
        else community.showNew();
    });
    return panel;
}

function balanceSlider(settings, status) {
    const slider = field("input", "Personal to community balance", {type:"range", min:0, max:100, step:5, value:balance() * 100, oninput:show,
        onchange:() => saveSetting(settings, balanceId, Number(slider.value)).catch(() => { status.textContent = "Could not save the balance."; })});
    const yours = element("span"), theirs = element("span");
    function show() {
        yours.textContent = "Your history " + (100 - slider.value) + "%";
        theirs.textContent = slider.value + "% Community";
        slider.setAttribute("aria-valuetext", yours.textContent + ", " + theirs.textContent);
    }
    show();
    return {slider, view:element("label", {title:"How suggestions mix while a community embedding is in use"},
        element("span", {className:"pe-community-title"}, icon("clock-counter-clockwise", "write"), yours), slider,
        element("span", {className:"pe-community-title"}, theirs, icon("users-three", "keep")))};
}

// The forms and collections on the left, and which embedding is in use above them.
function drawSidebar(community, using) {
    const {current, list, sets} = community, vaults = community.vaults();
    const active = activeEmbedding("positive");
    using.replaceChildren(...active ? ["Suggesting from ", element("b", {textContent:collectionName(active)}), " and your history"] : ["Suggesting from your history only"]);
    const form = (label, name, open, props) => button(label, open, {ariaCurrent:String(current === name), ...props});
    const row = set => collectionRow(community, set, active);
    list.replaceChildren(
        form("New collection", "new", community.showNew, {icon:"plus-circle", kind:"write"}),
        form("Merge collections…", "merge", community.showMerge, {icon:"arrows-merge", kind:"direct", disabled:sets.length < 2, title:"Combine two or more into a new one"}),
        ...sets.filter(set => set.kind !== "vault").map(row),
        element("b", {textContent:"Training vaults"}),
        droppable(community, form("New vault", "vault", () => community.showNewVault(), {icon:"plus-circle", kind:"refine"}), ({set, item}) => community.showNewVault(set, item)),
        ...vaults.map(vault => droppable(community, row(vault), drop => saveDropped(community, vault, drop))));
}

const kindIcons = {search:["books", "write"], merged:["arrows-merge", "direct"], vault:["star", "refine"]};

function collectionRow(community, set, active) {
    const open = () => community.run("", async () => {
        // Vault changes can mark other collections as changed.
        await community.reload();
        const found = community.sets.find(other => other.id === set.id);
        if (found) community.showSet(found);
        else community.showNew();
    });
    const training = !set.trained ? "Not trained" : set.changed ? "Train again" : "Trained";
    return element("button", {type:"button", ariaCurrent:String(set.id === community.current), onclick:open},
        element("span", {className:"pe-community-title"}, icon(...kindIcons[set.kind] ?? kindIcons.search), collectionName(set)),
        set.id === active?.id ? element("span", {className:"pe-in-use", textContent:"● In use"}) : "",
        element("small", {textContent:count(set.prompts, "prompt") + " · " + training}));
}

// Let a sidebar button accept an image dragged from the gallery.
function droppable(community, target, drop) {
    target.addEventListener("dragover", event => {
        if (!community.dragged || community.working) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        target.classList.add("pe-drop");
    });
    target.addEventListener("dragleave", () => target.classList.remove("pe-drop"));
    target.addEventListener("drop", event => {
        event.preventDefault();
        target.classList.remove("pe-drop");
        if (community.dragged && !community.working) drop(community.dragged);
    });
    return target;
}

async function saveDropped(community, vault, {set, item, saved}) {
    try {
        const updated = await community.request({action:"save", id:set.id, image:item.image, vault:vault.id, saved:true});
        community.store(updated);
        saved(vault.id);
        community.status.textContent = updated.prompts === vault.prompts ? "Already in " + vault.name + "." :
            "Saved to " + vault.name + " · " + count(updated.prompts, "prompt") + ".";
    } catch (error) { community.status.textContent = error.message; }
}
