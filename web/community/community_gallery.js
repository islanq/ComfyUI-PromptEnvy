// The images and prompts in a collection, with buttons to vote on them and save them to a vault.
import { count, ratingId } from "./community_store.js";
import { button, element, field, iconButton, iconSelect, searchBox, setOptions } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { hoverZoom } from "../shared/image_zoom.js";

const sizeKey = "PromptEnvy.Community.ThumbnailSize";
const voteChoices = [
    ["arrow-fat-up", "write", 1, "Promote: counts three times in training"],
    ["arrow-fat-down", "refine", -1, "Use less: counts a quarter in training"],
    ["prohibit", "remove", -2, "Leave out of training"],
];

// Calls refresh when a vote or removal changes the collection's totals.
export function mountGallery(community, set, view, refresh) {
    // The ticket numbers each request, so a slow reply can't replace a newer one.
    let offset = 0, found = 0, ticket = 0;
    const inVault = set.kind === "vault";
    const filter = field("select", "Show", {onchange:restart});
    const search = field("input", "Search prompts", {type:"search", placeholder:"Search prompts", onchange:restart});
    const grid = element("div", {className:"pe-community-grid"});
    const total = element("small", {role:"status"});
    const next = button("Show more", load, {icon:"caret-down", hidden:true});
    const thumbnails = thumbnailSize(grid);
    const target = vaultMenu(community, set, restart);

    function nameFilters() {
        const chosen = filter.value;
        setOptions(filter, [["All prompts", ""], ["Promoted · " + set.promoted, 1], ["Used less · " + set.downvoted, -1], ["Left out · " + set.omitted, -2]]);
        filter.value = chosen;
    }
    function restart() {
        offset = 0;
        thumbnails.images.clear();
        grid.replaceChildren();
        load();
    }
    async function load() {
        const mine = ++ticket;
        try {
            const page = await community.request({action:"gallery", id:set.id, offset, rating:community.settings.getSettingValue(ratingId) || "PG",
                query:search.value, vault:community.vaultId, ...filter.value && {vote:Number(filter.value)}});
            if (mine !== ticket || !view.isConnected) return;
            grid.append(...page.items.map(item => galleryCard(community, gallery, item)));
            showTotal(page.total);
        } catch (error) { if (mine === ticket) total.textContent = error.message; }
    }
    function showTotal(all) {
        found = all;
        offset = grid.childElementCount;
        next.hidden = offset >= found;
        total.textContent = found ? "Showing " + offset.toLocaleString() + " of " + found.toLocaleString() :
            inVault && !set.prompts ? "Empty. Open a collection’s Gallery and click the star on prompts you like." : "Nothing here.";
    }

    // What the cards need from the gallery.
    const gallery = {
        set, inVault, thumbnails, listVaults:target.list,
        // Show new totals but keep the place in the gallery instead of redrawing it.
        update(updated) {
            Object.assign(set, updated);
            nameFilters();
            refresh();
        },
        removed:() => showTotal(found - 1),
    };
    nameFilters();
    target.list();
    thumbnails.resize();
    view.append(element("div", {className:"pe-community-filter"}, iconSelect("funnel", filter), searchBox(search),
        inVault ? "" : iconSelect("star", target.menu), element("label", {title:"Image size"}, icon("image"), thumbnails.slider), total), grid, next);
    load();
}

// The Size slider. It keeps the images on the page, so it can load a sharper copy when they grow.
function thumbnailSize(grid) {
    const images = new Map();
    const slider = field("input", "Image size", {type:"range", min:140, max:480, step:20, value:localStorage.getItem(sizeKey) || 180,
        oninput:resize, onchange:() => localStorage.setItem(sizeKey, slider.value)});
    const source = item => item.url.replace("/original=true/", Number(slider.value) > 260 ? "/width=800/" : "/width=450/");
    function resize() {
        grid.style.setProperty("--pe-thumbnail", slider.value + "px");
        for (const [image, item] of images) if (image.src !== source(item)) image.src = source(item);
    }
    return {images, slider, source, resize};
}

// Chooses the vault that the star saves to.
function vaultMenu(community, set, changed) {
    const menu = field("select", "Save favorites to", {onchange:() => {
        if (menu.value === "new") return community.showNewVault(set);
        community.vaultId = Number(menu.value);
        changed();
    }});
    function list() {
        const vaults = community.vaults();
        if (!vaults.some(vault => vault.id === community.vaultId)) community.vaultId = vaults[0]?.id;
        setOptions(menu, [...vaults.length ? vaults.map(vault => [vault.name, vault.id]) : [["Favorites", ""]], ["New vault…", "new"]]);
        menu.value = community.vaultId ?? "";
    }
    return {menu, list};
}

function galleryCard(community, gallery, item) {
    const {inVault, thumbnails} = gallery;
    const image = element("img", {loading:"lazy", alt:"Image " + item.image, referrerPolicy:"no-referrer",
        onerror:() => { thumbnails.images.delete(image); image.replaceWith("Image unavailable"); }, src:thumbnails.source(item)});
    if (item.url) thumbnails.images.set(image, item);
    const votes = voteChoices.map(([name, kind, vote, hint]) =>
        iconButton(name, hint.split(":")[0], () => castVote(community, gallery, item, vote, mark), {kind, title:hint}));
    const keep = inVault ? iconButton("trash", "Remove from vault", takeOut, {kind:"remove", title:"Take this prompt out of the vault"}) :
        iconButton("star", "Save to vault", () => toggleSaved(community, gallery, item, mark), {className:"pe-toggle"});
    const link = imageLink(community, gallery.set, item, image, id => {
        if (inVault || id !== community.vaultId) return;
        item.saved = true;
        mark();
    });
    const card = element("article", {}, link,
        element("div", {className:"pe-community-votes"}, ...votes, keep,
            element("small", {}, icon("heart", "remove"), item.likes.toLocaleString() + (item.author ? " · " + item.author : ""))),
        element("details", {}, element("summary", {textContent:item.positive}), element("p", {textContent:item.positive})));

    async function takeOut() {
        try {
            gallery.update(community.store(await community.request({action:"save", id:gallery.set.id, image:item.image, vault:gallery.set.id, saved:false})));
            thumbnails.images.delete(image);
            card.remove();
            gallery.removed();
            community.status.textContent = "Removed from this vault.";
        } catch (error) { community.status.textContent = error.message; }
    }
    // Show the image's vote and whether it is saved.
    function mark() {
        card.dataset.vote = item.vote;
        if (!inVault) {
            keep.title = item.saved ? "Saved. Click to remove it from the vault" : "Save to the chosen training vault";
            keep.ariaPressed = String(Boolean(item.saved));
        }
        votes.forEach((control, i) => { control.ariaPressed = String(item.vote === voteChoices[i][2]); });
    }
    mark();
    return card;
}

// The image, linked to its Civitai page. Drag it onto a vault to save it, or rest the pointer on it for a larger view.
function imageLink(community, set, item, image, saved) {
    // Civitai redirects anything above PG to its other domain.
    const href = "https://civitai." + (item.level > 1 ? "red" : "com") + "/images/" + item.image;
    const link = element("a", {href, target:"_blank", rel:"noopener noreferrer", ariaLabel:"Open image " + item.image + " on Civitai", draggable:true,
        ondragstart:event => {
            community.dragged = {set, item, saved};
            event.dataTransfer.effectAllowed = "copy";
            community.list.classList.add("pe-dragging");
        },
        ondragend:() => {
            community.dragged = undefined;
            community.list.classList.remove("pe-dragging");
        }}, item.url ? image : "No image");
    if (item.url) hoverZoom(link, image, {original:item.url, large:item.url.replace("/original=true/", "/width=1200/"), name:"civitai-" + item.image});
    return link;
}

// Vote on an image, or take the vote back when it is the same one.
async function castVote(community, gallery, item, vote, mark) {
    const {set} = gallery, chosen = item.vote === vote ? 0 : vote;
    try {
        const updated = community.store(await community.request({action:"vote", id:set.id, image:item.image, vote:chosen}));
        item.vote = chosen;
        gallery.update(updated);
        mark();
        community.status.textContent = set.trained ? "Saved. Train again to include your votes." : "Saved.";
    } catch (error) { community.status.textContent = error.message; }
}

// Save an image to the chosen vault or take it out again. The first one saved creates Favorites.
async function toggleSaved(community, gallery, item, mark) {
    try {
        if (!community.vaultId) {
            await community.createVault("Favorites");
            gallery.listVaults();
        }
        const vault = community.store(await community.request({action:"save", id:gallery.set.id, image:item.image, vault:community.vaultId, saved:!item.saved}));
        item.saved = !item.saved;
        mark();
        community.status.textContent = (item.saved ? "Saved to " : "Removed from ") + vault.name + " · " + count(vault.prompts, "prompt") + ".";
    } catch (error) { community.status.textContent = error.message; }
}
