import { activeEmbedding, balance, balanceId, civitaiKeyId, collectionName, communityRequest, loadEmbedding, ratingId, ratings, saveSetting, useEmbedding } from "./community_store.js";
import { mountInsights } from "./community_insights.js";
import { button, element, field, setOptions, toolbar } from "./components.js";
import { historyWording } from "./history_store.js";
import { hoverZoom } from "./image_zoom.js";
import { scriptCatalog } from "./script_search.js";
import { mountTagGraph } from "./tag_graph.js";
import { createModal, openModal, showPrompt } from "./ui.js";

// Prompts needed to train, to work well, and where more stopped helping in testing.
const minimum = 50, useful = 300, plenty = 1000;
const count = (n, noun) => n.toLocaleString() + " " + noun + (n === 1 ? "" : "s");
const sizeKey = "PromptEnvy.Community.ThumbnailSize";

export function openCommunity(api, context, drag, settings) {
    let sets = [], families = [], current, vaultId, dragged, working = false, stopping = false;
    const panel = createModal("Community", "pe-panel pe-pages pe-community", "Close Community");
    panel.dataset.layout = "PromptEnvy.pe-editor.pe-lists.pe-community.layout.v2";
    const using = element("p", {className:"pe-community-using"});
    const slider = field("input", "Personal to community balance", {type:"range", min:0, max:100, step:5, value:balance() * 100, oninput:showBalance,
        onchange:() => saveSetting(settings, balanceId, Number(slider.value)).catch(() => { status.textContent = "Could not save the balance."; })});
    const yours = element("span"), theirs = element("span");
    function showBalance() {
        yours.textContent = "Your history " + (100 - slider.value) + "%";
        theirs.textContent = slider.value + "% Community";
        slider.setAttribute("aria-valuetext", yours.textContent + ", " + theirs.textContent);
    }
    showBalance();
    const list = element("nav", {ariaLabel:"Collections"});
    const main = element("main");
    const status = element("p", {role:"status"});
    panel.append(
        element("div", {className:"pe-community-balance"}, using,
            element("label", {title:"How suggestions mix while a community embedding is in use"}, yours, slider, theirs)),
        element("div", {className:"pe-community-body"}, list, element("div", {}, main, status)));

    async function run(message, task) {
        if (working) return;
        working = true;
        main.inert = list.inert = true;
        status.textContent = message;
        try { await task(); }
        catch (error) { status.textContent = error.message; }
        finally { working = main.inert = list.inert = false; }
    }

    function store(set) {
        const at = sets.findIndex(other => other.id === set.id);
        if (at < 0) sets.unshift(set);
        else sets[at] = set;
        drawList();
        return set;
    }

    const badge = () => element("span", {className:"pe-in-use", textContent:"● In use"});

    function drawList() {
        const active = activeEmbedding("positive");
        using.replaceChildren(...active ? ["Suggesting from ", element("b", {textContent:collectionName(active)}), " and your history"] : ["Suggesting from your history only"]);
        const row = set => element("button", {type:"button", ariaCurrent:String(set.id === current), onclick:() => run("", async () => {
            // Vault changes can mark other collections as changed.
            ({sets} = await communityRequest(api, {action:"list"}));
            const found = sets.find(other => other.id === set.id);
            if (found) showSet(found);
            else showNew();
        })},
            element("span", {textContent:collectionName(set)}), set.id === active?.id ? badge() : "", element("small", {textContent:count(set.prompts, "prompt") + " · " +
                (!set.trained ? "Not trained" : set.changed ? "Train again" : "Trained")}));
        const page = (label, name, open, props) => button(label, open, {ariaCurrent:String(current === name), ...props});
        list.replaceChildren(
            page("+ New collection", "new", showNew),
            page("Merge collections…", "merge", showMerge, {disabled:sets.length < 2, title:"Combine two or more into a new one"}),
            ...sets.filter(set => set.kind !== "vault").map(row),
            element("b", {textContent:"Training vaults"}),
            droppable(page("+ New vault", "vault", () => showNewVault()), ({set, item}) => showNewVault(set, item)),
            ...vaults().map(vault => droppable(row(vault), drop => saveDropped(vault, drop))));
    }

    function droppable(target, drop) {
        target.addEventListener("dragover", event => {
            if (!dragged || working) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            target.classList.add("pe-drop");
        });
        target.addEventListener("dragleave", () => target.classList.remove("pe-drop"));
        target.addEventListener("drop", event => {
            event.preventDefault();
            target.classList.remove("pe-drop");
            if (dragged && !working) drop(dragged);
        });
        return target;
    }

    async function saveDropped(vault, {set, item, saved}) {
        try {
            const updated = await communityRequest(api, {action:"save", id:set.id, image:item.image, vault:vault.id, saved:true});
            store(updated);
            saved(vault.id);
            status.textContent = updated.prompts === vault.prompts ? "Already in " + vault.name + "." :
                "Saved to " + vault.name + " · " + count(updated.prompts, "prompt") + ".";
        } catch (error) { status.textContent = error.message; }
    }

    const vaults = () => sets.filter(set => set.kind === "vault");

    async function createVault(name) {
        const vault = store(await communityRequest(api, {action:"new_vault", name}));
        vaultId = vault.id;
        return vault;
    }

    // Comes back to a collection's gallery when it was opened from there, saving the image dropped on the button.
    function showNewVault(from, item) {
        current = "vault";
        drawList();
        status.textContent = "";
        const name = field("input", "Vault name", {maxLength:80, placeholder:"Such as Moody portraits"});
        main.replaceChildren(
            element("h3", {textContent:"New training vault"}),
            element("p", {textContent:"Save favorite prompts here from any collection. Add a vault to other trainings, or train it on its own once it has " + minimum + " prompts."}),
            element("form", {className:"pe-community-actions", onsubmit:event => {
                event.preventDefault();
                run("Creating…", async () => {
                    const vault = await createVault(name.value);
                    if (item) store(await communityRequest(api, {action:"save", id:from.id, image:item.image, vault:vault.id, saved:true}));
                    showSet(from ?? vault);
                    if (item) status.textContent = "Saved to " + vault.name + ".";
                });
            }}, name, element("button", {type:"submit", className:"pe-button-primary", textContent:"Create vault"})));
        name.focus();
    }

    function showMerge() {
        current = "merge";
        drawList();
        status.textContent = "";
        const chosen = new Map();
        const name = field("input", "Name", {maxLength:80, oninput:update});
        const merge = button("Merge", () => run("Merging…", async () => {
            const names = [...chosen.values()].map(collectionName);
            showSet(store(await communityRequest(api, {action:"merge", ids:[...chosen.keys()], name:name.value.trim() || names.join(" + ").slice(0, 80)})));
            status.textContent = "Merged. The originals are unchanged.";
        }), {className:"pe-button-primary"});
        function update() {
            merge.disabled = chosen.size < 2;
            merge.textContent = chosen.size < 2 ? "Choose at least two" : "Merge " + chosen.size;
            name.placeholder = [...chosen.values()].map(collectionName).join(" + ") || "Named after what you choose";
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

    function choice(set, checked, change) {
        return element("label", {}, element("input", {type:"checkbox", checked, onchange:event => change(event.currentTarget.checked)}),
            element("span", {textContent:collectionName(set)}), element("small", {textContent:count(set.prompts, "prompt")}));
    }

    // Tag names come from the Civitai list that ships with PromptEnvy.
    function tagPicker() {
        const chosen = new Map(), chips = element("div", {className:"pe-community-chips"});
        const matches = element("div", {className:"pe-community-chips", role:"group", ariaLabel:"Matching tags"});
        let tags = {};
        scriptCatalog(api).then(catalog => { tags = catalog.tags; }).catch(() => { status.textContent = "Could not load the tag list."; });
        function pick(name) {
            if (chosen.size < 8) chosen.set(name, true);
            search.value = "";
            draw();
            search.focus();
        }
        function draw() {
            chips.replaceChildren(...[...chosen.keys()].map(name => button(name + " ✕", () => { chosen.delete(name); draw(); search.focus(); },
                {ariaLabel:"Remove " + name, className:"pe-chosen"})));
            const words = search.value.toLowerCase().replaceAll("_", " ").split(/\s+/).filter(Boolean);
            const found = words.length ? Object.keys(tags).filter(name => !chosen.has(name) && words.every(word => name.includes(word)))
                .sort((a, b) => a.length - b.length).slice(0, 10) : [];
            matches.replaceChildren(...found.length || !words.length ? found.map(name => button("+ " + name, () => pick(name))) : ["No Civitai tag matches. Try another word."]);
        }
        const search = field("input", "Tags", {type:"search", placeholder:"Such as portrait or outdoors", oninput:draw, onkeydown:event => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            matches.querySelector("button")?.click();
        }});
        return {view:element("div", {}, chips, search, matches), names:() => [...chosen.keys()]};
    }

    function showNew() {
        current = "new";
        drawList();
        const family = field("select", "Model family"), amount = field("select", "Images to search"), sort = field("select", "Order");
        setOptions(family, families.map(name => [name, name]));
        if (families.includes(context.family)) family.value = context.family;
        setOptions(amount, [["200 · quick look", 200], ["1,000 · good start", 1000], ["2,000 · recommended", 2000], ["4,000 · everything", 4000]]);
        amount.value = 2000;
        setOptions(sort, [["Most collected", "Most Collected"], ["Most reactions", "Most Reactions"]]);
        const rating = field("select", "Maximum rating", {onchange:() => saveSetting(settings, ratingId, rating.value).catch(() => {
            status.textContent = "Rating changed for this search only. Could not save it.";
        })});
        setOptions(rating, ratings.map(name => [name, name]));
        rating.value = settings.getSettingValue(ratingId) || "PG";
        const key = field("input", "Civitai API key", {type:"password", autocomplete:"off", spellcheck:false, placeholder:"Optional",
            value:settings.getSettingValue(civitaiKeyId) || ""});
        const tags = tagPicker();
        const row = (label, control, note) => element("label", {}, element("b", {textContent:label}), control, note ? element("small", {textContent:note}) : "");
        status.textContent = "";
        main.replaceChildren(
            element("p", {textContent:"Collect the best-loved prompts for a model family, train an embedding on them, and let it suggest wording as you type."}),
            element("div", {className:"pe-community-form"},
                row("Model family", family),
                row("Images to search", amount),
                row("Maximum rating", rating, "Includes lower ratings."),
                row("Order", sort),
                element("div", {className:"pe-community-tags"}, element("b", {textContent:"Tags"}), tags.view,
                    element("small", {textContent:"Optional, up to 8. Results must have every tag, so use one or two for a large collection."}))),
            element("details", {}, element("summary", {textContent:"Civitai account"}), key,
                element("p", {textContent:"Anonymous results are limited. A read-only key uses your account's permissions. Only enter one on a trusted local or HTTPS server."})),
            button("Collect prompts", () => {
                const names = tags.names();
                collect({family:family.value, tags:names, rating:rating.value, sort:sort.value}, Number(amount.value), key.value.trim());
            }, {className:"pe-button-primary"}),
            element("p", {}, element("small", {textContent:"Sends the family, tag numbers and rating to Civitai when you click. Your prompts, files and history are never sent."})));
    }

    async function collect(request, amount, token) {
        if (working) return;
        working = true;
        stopping = false;
        const stop = button("Stop", () => { stopping = true; stop.disabled = true; });
        const bar = element("progress", {max:amount, value:0, ariaLabel:"Images searched"});
        const message = element("p", {role:"status", textContent:"Asking Civitai…"});
        main.replaceChildren(element("b", {textContent:"Collecting prompts"}), bar, message, stop);
        status.textContent = "";
        let set;
        try {
            set = store(await communityRequest(api, {action:"collect", token:token || undefined, ...request}));
            const goal = request.id ? set.received + amount - 200 : amount;
            bar.max = goal;
            while (set.more && set.received < goal && !stopping && panel.open) {
                bar.value = set.received;
                message.textContent = count(set.prompts, "prompt") + " found in " + count(set.received, "image") + "…";
                set = store(await communityRequest(api, {action:"collect", id:set.id, token:token || undefined}));
            }
        } catch (error) { status.textContent = error.message; }
        working = false;
        if (!panel.open) return;
        const problem = status.textContent;
        set ??= sets.find(other => other.id === request.id);
        if (set) showSet(set);
        else showNew();
        status.textContent = problem || (stopping ? "Stopped. What was found is saved." : set.more ? "" : "That is everything Civitai returned.");
    }

    function showSet(set, page = "Analytics") {
        current = set.id;
        drawList();
        status.textContent = "";
        const inUse = activeEmbedding("positive")?.id === set.id;
        const vault = set.kind === "vault";
        const bar = element("progress", {max:plenty, ariaLabel:"Prompts collected"}), ready = element("span");
        // Votes and removals change these without redrawing the gallery.
        function refresh() {
            const usable = set.prompts - set.omitted + set.extra;
            const advice = usable < minimum ? "Needs at least " + minimum + " to train. " + (vault ? "Until then, add it to another collection’s training." :
                set.kind === "merged" ? "Merge in more or add a vault." : "Collect more, use fewer tags or add a vault.") :
                usable < useful ? "Enough to try. " + useful + " or more works better." :
                usable < plenty ? "Good to train. Results improve up to about " + plenty.toLocaleString() + "." : "Plenty to train on.";
            bar.value = Math.min(usable, plenty);
            ready.textContent = count(set.prompts, "prompt") + (vault ? " saved. " : " from " + count(set.received, "image") + ". ") +
                (set.extra ? "Vaults add " + set.extra.toLocaleString() + ". " : "") + advice;
            train.disabled = usable < minimum;
        }
        const train = button(set.trained ? "Train again" : "Train embedding", () => run("Training on this computer…", async () => {
            const next = store(await communityRequest(api, {action:"train", id:set.id}));
            if (inUse) useEmbedding(await loadEmbedding(api, set.id));
            showSet(next);
            status.textContent = "Trained on " + count(next.trained.prompts, "prompt") + ".";
        }), {className:set.trained && !set.changed ? "" : "pe-button-primary"});
        const use = button(inUse ? "Stop using" : "Use for suggestions", () => run("Loading…", async () => {
            useEmbedding(inUse ? undefined : await loadEmbedding(api, set.id));
            showSet(set, page);
            status.textContent = inUse ? "Suggestions now come from your history only." : "In use for positive prompts. Set the balance above.";
        }), {disabled:!set.trained, title:set.trained ? "" : "Train it first", className:set.trained && !set.changed && !inUse ? "pe-button-primary" : ""});
        const more = button("Collect 1,000 more", () => collect({id:set.id}, 1000, settings.getSettingValue(civitaiKeyId) || ""), {hidden:!set.more});
        const remove = button("Delete…", async event => {
            if (!await showPrompt({title:vault ? "Delete this vault?" : "Delete this collection?", event, action:"Delete", danger:true,
                message:collectionName(set) + "\n" + count(set.prompts, "prompt") + ", your votes and the trained embedding are removed from this computer."})) return;
            run("Deleting…", async () => {
                await communityRequest(api, {action:"delete", id:set.id});
                if (inUse) useEmbedding();
                sets = sets.filter(other => other.id !== set.id);
                showNew();
                // Collections that trained with a deleted vault have changed.
                ({sets} = await communityRequest(api, {action:"list"}));
                drawList();
                status.textContent = "Deleted.";
            });
        });
        const learned = set.trained && set.changed && element("p", {}, element("b", {textContent:"Changed since training. Train again to include it."}));
        const view = element("div", {className:"pe-community-view"});
        const pages = {Analytics:() => analytics(set, view), Gallery:() => gallery(set, view, refresh), Explore:() => explore(set, view)};
        const tabs = Object.keys(pages).map(label => button(label, () => open(label), {disabled:label !== "Gallery" && !set.trained}));
        function open(label) {
            page = label;
            for (const tab of tabs) tab.ariaCurrent = tab.textContent === label ? "page" : "false";
            view.replaceChildren();
            pages[label]();
        }
        main.replaceChildren(
            element("h3", {}, collectionName(set), inUse ? badge() : ""),
            element("div", {className:"pe-community-ready"},
                bar, ready),
            learned || "",
            vault || !vaults().length ? "" : element("div", {className:"pe-community-choices", role:"group", ariaLabel:"Also train with"},
                element("b", {textContent:"Also train with"}), ...vaults().map(other => choice(other, set.vaults.includes(other.id), checked => {
                    const chosen = checked ? [...set.vaults, other.id] : set.vaults.filter(id => id !== other.id);
                    run("Saving…", async () => {
                        showSet(store(await communityRequest(api, {action:"vaults", id:set.id, vaults:chosen})), page);
                        status.textContent = checked ? "Added. Its favorites count as promoted." : "Removed from this training.";
                    });
                }))),
            element("div", {className:"pe-community-actions"}, train, use, more, remove),
            toolbar("Collection pages", {Pages:tabs}), view);
        refresh();
        open(set.trained ? page : "Gallery");
    }

    function gallery(set, view, refresh) {
        let offset = 0, found = 0, ticket = 0;
        const filter = field("select", "Show", {onchange:restart});
        const search = field("input", "Search prompts", {type:"search", placeholder:"Search prompts", onchange:restart});
        const grid = element("div", {className:"pe-community-grid"});
        const total = element("small", {role:"status"});
        const inVault = set.kind === "vault";
        const size = field("input", "Image size", {type:"range", min:140, max:480, step:20, value:localStorage.getItem(sizeKey) || 180,
            oninput:resize, onchange:() => localStorage.setItem(sizeKey, size.value)});
        // Large thumbnails need a sharper copy.
        const source = item => item.url.replace("/original=true/", Number(size.value) > 260 ? "/width=800/" : "/width=450/");
        const images = new Map();
        function resize() {
            grid.style.setProperty("--pe-thumbnail", size.value + "px");
            for (const [image, item] of images) if (image.src !== source(item)) image.src = source(item);
        }
        const target = field("select", "Save favorites to", {onchange:() => {
            if (target.value === "new") showNewVault(set);
            else { vaultId = Number(target.value); restart(); }
        }});
        function listVaults() {
            if (!vaults().some(vault => vault.id === vaultId)) vaultId = vaults()[0]?.id;
            setOptions(target, [...vaults().length ? vaults().map(vault => ["★ " + vault.name, vault.id]) : [["★ Favorites", ""]], ["New vault…", "new"]]);
            target.value = vaultId ?? "";
        }
        const next = button("Show more", load, {hidden:true});
        function names() {
            const chosen = filter.value;
            setOptions(filter, [["All prompts", ""], ["Promoted · " + set.promoted, 1], ["Used less · " + set.downvoted, -1], ["Left out · " + set.omitted, -2]]);
            filter.value = chosen;
        }
        function restart() {
            offset = 0;
            images.clear();
            grid.replaceChildren();
            load();
        }
        async function load() {
            const mine = ++ticket;
            try {
                const page = await communityRequest(api, {action:"gallery", id:set.id, offset, rating:settings.getSettingValue(ratingId) || "PG",
                    query:search.value, vault:vaultId, ...filter.value && {vote:Number(filter.value)}});
                if (mine !== ticket || !view.isConnected) return;
                grid.append(...page.items.map(card));
                showTotal(page.total);
            } catch (error) { if (mine === ticket) total.textContent = error.message; }
        }
        function showTotal(all) {
            found = all;
            offset = grid.childElementCount;
            next.hidden = offset >= found;
            total.textContent = found ? "Showing " + offset.toLocaleString() + " of " + found.toLocaleString() : inVault && !set.prompts ? "Empty. Open a collection’s Gallery and click ☆ on prompts you like." : "Nothing here.";
        }
        function card(item) {
            // Civitai redirects anything above PG to its other domain.
            const link = "https://civitai." + (item.level > 1 ? "red" : "com") + "/images/" + item.image;
            const image = element("img", {loading:"lazy", alt:"Image " + item.image, referrerPolicy:"no-referrer",
                onerror:() => { images.delete(image); image.replaceWith("Image unavailable"); }, src:source(item)});
            if (item.url) images.set(image, item);
            const votes = [["▲", 1, "Promote: counts three times in training"], ["▼", -1, "Use less: counts a quarter in training"], ["✕", -2, "Leave out of training"]]
                .map(([label, vote, hint]) => button(label, async () => {
                    const chosen = item.vote === vote ? 0 : vote;
                    try {
                        const updated = store(await communityRequest(api, {action:"vote", id:set.id, image:item.image, vote:chosen}));
                        item.vote = chosen;
                        // Keep the place in the gallery instead of redrawing it.
                        Object.assign(set, updated);
                        names();
                        refresh();
                        mark();
                        status.textContent = set.trained ? "Saved. Train again to include your votes." : "Saved.";
                    } catch (error) { status.textContent = error.message; }
                }, {title:hint, ariaLabel:hint.split(":")[0]}));
            const keep = button("", async () => {
                try {
                    if (!inVault && !vaultId) {
                        await createVault("Favorites");
                        listVaults();
                    }
                    const vault = store(await communityRequest(api, {action:"save", id:set.id, image:item.image, vault:inVault ? set.id : vaultId, saved:!inVault && !item.saved}));
                    if (inVault) {
                        Object.assign(set, vault);
                        names();
                        refresh();
                        images.delete(image);
                        box.remove();
                        showTotal(found - 1);
                        status.textContent = "Removed from this vault.";
                        return;
                    }
                    item.saved = !item.saved;
                    mark();
                    status.textContent = (item.saved ? "Saved to " : "Removed from ") + vault.name + " · " + count(vault.prompts, "prompt") + ".";
                } catch (error) { status.textContent = error.message; }
            });
            const box = element("article", {}, element("a", {href:link, target:"_blank", rel:"noopener noreferrer", ariaLabel:"Open image " + item.image + " on Civitai", draggable:true,
                    ondragstart:event => {
                        dragged = {set, item, saved:id => {
                            if (inVault || id !== vaultId) return;
                            item.saved = true;
                            mark();
                        }};
                        event.dataTransfer.effectAllowed = "copy";
                        list.classList.add("pe-dragging");
                    }, ondragend:() => {
                        dragged = undefined;
                        list.classList.remove("pe-dragging");
                    }}, item.url ? image : "No image"),
                element("div", {className:"pe-community-votes"}, ...votes, keep,
                    element("small", {textContent:"♥ " + item.likes.toLocaleString() + (item.author ? " · " + item.author : "")})),
                element("details", {}, element("summary", {textContent:item.positive}), element("p", {textContent:item.positive})));
            if (item.url) hoverZoom(box.querySelector("a"), image, {original:item.url, large:item.url.replace("/original=true/", "/width=1200/"), name:"civitai-" + item.image});
            function mark() {
                box.dataset.vote = item.vote;
                keep.textContent = inVault ? "Remove" : item.saved ? "★" : "☆";
                keep.title = inVault ? "Take this prompt out of the vault" : item.saved ? "Saved. Click to remove it from the vault" : "Save to the chosen training vault";
                keep.ariaLabel = inVault ? "Remove from vault" : "Save to vault";
                if (!inVault) keep.ariaPressed = String(Boolean(item.saved));
                votes.forEach((el, i) => { el.ariaPressed = String(item.vote === [1, -1, -2][i]); });
            }
            mark();
            return box;
        }
        names();
        listVaults();
        resize();
        view.append(element("div", {className:"pe-community-filter"}, filter, search, inVault ? "" : target, element("label", {}, "Size ", size), total), grid, next);
        load();
    }

    async function analytics(set, view) {
        view.textContent = "Loading…";
        try {
            const [embedding, personal] = await Promise.all([loadEmbedding(api, set.id), historyWording(api, "positive")]);
            if (view.isConnected && current === set.id && view.textContent === "Loading…")
                view.replaceChildren(mountInsights({set, embedding, personal, slider, inUse:activeEmbedding("positive")?.id === set.id}));
        } catch (error) { view.textContent = error.message; }
    }

    async function explore(set, view) {
        view.textContent = "Loading…";
        try {
            const embedding = await loadEmbedding(api, set.id);
            if (view.isConnected && current === set.id && view.textContent === "Loading…") view.replaceChildren(mountTagGraph(embedding));
        } catch (error) { view.textContent = error.message; }
    }

    openModal(panel, drag);
    run("Loading collections…", async () => {
        ({sets, families} = await communityRequest(api, {action:"list"}));
        const start = sets.find(set => set.id === activeEmbedding("positive")?.id) ?? sets.find(set => set.family === context.family);
        if (start) showSet(start);
        else showNew();
    });
    return panel;
}
