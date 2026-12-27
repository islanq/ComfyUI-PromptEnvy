import { button, element, field, iconButton, setIcon, setLabel, toolbar } from "./components.js";
import { showWarning } from "./console.js";
import { openDashboard } from "./dashboard.js";
import { restoreDirector } from "./director_snapshot.js";
import { forgetPersonal, historyImageUrl, personalIndex, recordId, recordRuns, refreshLearning, request, trackJobs, trainPersonal, weightId } from "./history_store.js";
import { icon } from "./icons.js";
import { downloadJSON, readChosenFile } from "./save_notice.js";
import { createModal, loadUIStyles, openModal, showPrompt } from "./ui.js";

export function personalControls(panel, node, side, api, reopen) {
    const lab = personalIndex(node, side);
    const status = element("p", {role:"status", textContent:lab?.fallback || ""});
    const train = button("Train personal", async () => {
        train.disabled = forget.disabled = true;
        status.textContent = "Analyzing " + side + " prompts locally…";
        try {
            await trainPersonal(api, node, side);
            if (panel.open) reopen();
        } catch (error) {
            status.textContent = error.message;
        } finally {
            train.disabled = forget.disabled = false;
        }
    });
    const forget = button("Forget personal", () => { forgetPersonal(node, side); reopen(); }, {hidden:!lab});
    panel.querySelector("header").after(element("details", {className:"pe-personal"},
        element("summary", {textContent:lab
            ? "Personal · " + lab.documents + " tag sets · " + lab.boosted + " boosted · " +
                (lab.trained ? lab.trained.dimensions + " dimensions" : "Statistics only")
            : "Personal · Train from history"}),
        element("p", {textContent:"Use up to 500 recent eligible runs across models on this server. Only this side and node, until reload. Retrain after new runs."}),
        train, " ", forget, status));
}

function snapshotPanel(node, entry, apply, dialog, status) {
    const saved = entry.context.snapshot;
    const pin = element("input", {type:"checkbox"});
    return element("details", {},
        element("summary", {textContent:"Director · " + saved.director + " · " + saved.clients.length + " clients · " +
            saved.definitions.length + " variables · " + saved.mappings.length + " mappings"}),
        element("p", {textContent:[
            ...saved.definitions.map(v => v.name + (Object.hasOwn(v,"locked") ? " (locked)" : "") + " · " + saved.values[v.name]),
            ...saved.clients.map(c => c.name + " · " + c.seed_mode + " " + c.seed + " · " +
                (c.family || saved.family || "Default") + " · " + c.resolved),
            ...saved.mappings.map(m => [m.name, m.family, m.source, m.disabled ? "Disabled" :
                (m.source ? "→ " : "") + m.path + " × " + m.weight].filter(Boolean).join(" · ")),
        ].join("\n")}),
        element("label", {hidden:!saved.definitions.length, oninput:event => event.stopPropagation()},
            pin, " Lock all recorded variable values "),
        button("Restore snapshot", () => {
            try { if (restoreDirector(node, entry, apply, pin.checked)) dialog.close(); }
            catch (error) { status.textContent = error.message; dialog.scrollTop = 0; }
        }));
}

export function setupHistory(app, api, warn, announceSetting) {
    trackJobs(app, api, warn);
    app.ui.settings.addSetting({
        onChange:enabled => announceSetting?.(recordId, "Record executed prompts", enabled),
        id: recordId, type: "boolean", defaultValue: false, name: "Record executed prompts",
        tooltip: "Save prompt pairs to SQLite on this ComfyUI server when this browser receives results.",
    });
    app.ui.settings.addSetting({
        id:"PromptEnvy.History.Personal", type:"slider", defaultValue:50, name:"Personal training influence",
        attrs:{min:0, max:100, step:5}, tooltip:"Influence of manually trained personal indexes. Zero mutes them.",
    });
    app.ui.settings.addSetting({
        id: weightId, type: "slider", defaultValue: 0, name: "History influence",
        attrs: {min: 0, max: 100, step: 5},
        tooltip: "Boost tags from the last 20 recorded prompts. Zero disables history learning.",
        onChange: () => queueMicrotask(() => refreshLearning(app, api, warn)),
    });
    refreshLearning(app, api, warn);
}

export function attachHistory(node, app, api, apply, enableDragging) {
    const warn = detail => showWarning(app, detail);
    const previous = node.onExecuted;
    node.onExecuted = function(message, ...args) {
        previous?.call(this, message, ...args);
        recordRuns(app, api, node, message, warn);
    };
    node.promptEnvyOpenHistory = () => openHistory(node, app, api, apply, enableDragging, warn);
    node.addWidget("button", "Prompt history", null, node.promptEnvyOpenHistory, {serialize: false});
}

// Show a file without its folder and ending. The full name stays in the tooltip.
const plainName = name => name.replace(/^(Embedded · )?(?:.*[\\/])?/, "$1").replace(/\.(?:safetensors|gguf|ckpt|sft|pt|pth|bin)$/i, "");

function chip(name, kind, label, title = label) {
    return element("span", {className:"pe-history-chip", title}, icon(name, kind), label);
}

// A recorded prompt, with its LoRA tags in their own color.
function promptText(text, negative) {
    return element("p", {className:"pe-history-text" + (negative ? " pe-history-negative" : "")},
        element("span", {role:"img", ariaLabel:negative ? "Negative prompt" : "Positive prompt",
            title:negative ? "Negative prompt" : "Positive prompt"}, icon(negative ? "minus-circle" : "plus-circle", negative ? "remove" : "write")),
        element("span", {}, ...text.split(/(<lora[^>\n]*>)/i).map((part, i) =>
            i % 2 ? element("span", {className:"pe-kind-direct", textContent:part}) : part)));
}

function ranAt(entry) {
    const date = new Date(entry.created.replace(" ", "T") + "Z");
    return element("time", {dateTime:date.toISOString(), title:date.toLocaleString(), textContent:date.toLocaleString(undefined, {
        month:"short", day:"numeric", hour:"numeric", minute:"2-digit",
        year:date.getFullYear() === new Date().getFullYear() ? undefined : "numeric"})});
}

async function openHistory(node, app, api, apply, enableDragging, warn) {
    await loadUIStyles();
    const pageSize = 20;
    const positions = new Map(), comparison = new Map();
    let offset = 0, version = 0, typing;

    const search = field("input", "Search history", {type:"search", placeholder:"Search prompts or tags",
        oninput:() => { clearTimeout(typing); typing = setTimeout(load, 300); }});
    const favorites = button("Favorites", () => { showFavorites(!favoritesOnly()); load(); },
        {icon:"heart", kind:"remove", title:"Show favorites only", ariaPressed:"false"});
    const favoritesOnly = () => favorites.ariaPressed === "true";
    const showFavorites = on => { favorites.ariaPressed = String(on); };
    const file = element("input", {type:"file", accept:".json,.jsonl,.csv,.txt,.md", hidden:true, onchange:importFile});
    const status = element("p", {role:"status"});
    const compared = element("aside");
    const main = element("main");
    const back = button("Previous", () => load(offset - pageSize), {icon:"arrow-left"});
    const next = button("Next", () => load(offset + pageSize), {icon:"arrow-right"});
    const pages = element("footer", {}, back, next);

    const dialog = createModal("Prompt history", "pe-history", "Close prompt history");
    dialog.querySelector("header").prepend(icon("clock-counter-clockwise", "keep"));
    dialog.append(element("div", {className:"pe-history-bar"}, dialog.querySelector("header"),
        element("form", {onsubmit:event => { event.preventDefault(); clearTimeout(typing); load(); }},
            element("span", {className:"pe-history-search"}, icon("magnifying-glass"), search), favorites,
            iconButton("download-simple", "Import file", () => file.click()),
            iconButton("export", "Export JSON", exportAll),
            button("Dashboard", () => openDashboard(api, enableDragging, app), {icon:"chart-bar", kind:"keep"}), file)),
    status, compared, main, pages);

    async function load(start = 0) {
        const ticket = ++version;
        status.textContent = "Loading…";
        try {
            const data = await request(api, "GET", {q: search.value, favorites: +favoritesOnly(), offset: start});
            if (ticket !== version) return;
            if (!data.entries.length && start) return load(start - pageSize);
            offset = start;
            main.replaceChildren(...data.entries.map(card));
            pages.hidden = !start && !data.more;
            status.textContent = !data.entries.length ? "No matching prompts." : pages.hidden ? "" : "Page " + (1 + start / pageSize);
            if (!app.ui.settings.getSettingValue(recordId))
                status.textContent += (status.textContent && " ") + "Recording is off. Enable it in Settings → PromptEnvy → History.";
            back.disabled = !offset;
            next.disabled = !data.more;
            dialog.scrollTop = 0;
        } catch (error) { status.textContent = "History unavailable. " + error.message; }
    }

    function gallery(entry) {
        const images = entry.context?.images || [];
        if (!images.length) return element("figure", {className:"pe-output", textContent:"No saved image"});
        let index = positions.get(entry.id) || 0;
        const link = element("a", {target:"_blank", rel:"noopener noreferrer"});
        const caption = element("span", {ariaLive:"polite"});
        const single = images.length === 1;
        const remove = iconButton("x", "Remove this image from history", removeImage);
        const figure = element("figure", {className:"pe-output"}, link, remove, element("figcaption", {hidden:single},
            iconButton("arrow-left", "Previous image", () => move(-1)), caption,
            iconButton("arrow-right", "Next image", () => move(1))));
        function show(i) {
            index = (i + images.length) % images.length;
            const {filename} = images[index];
            link.href = historyImageUrl(api, images[index]);
            link.title = link.ariaLabel = "Open original · " + filename;
            const img = element("img", {alt:filename, loading:"lazy", decoding:"async",
                onerror:() => img.replaceWith("Preview unavailable")});
            link.replaceChildren(img);
            img.src = link.href;
            caption.textContent = (index + 1) + "/" + images.length + " · " + filename;
        }
        function move(delta) {
            show(index + delta);
            positions.set(entry.id, index);
            for (const other of dialog.querySelectorAll(".pe-output")) {
                if (other !== figure && other.dataset.entry === String(entry.id)) other.showImage(index);
            }
        }
        async function removeImage(event) {
            const image = images[index];
            if (!await showPrompt({title:"Remove history image",
                message:"Remove " + image.filename + " from this history entry?", event,
                action:"Remove", danger:true}) || !figure.isConnected) return;
            remove.disabled = true;
            try {
                const result = await request(api, "POST", {action:"remove_image", run:entry.run, image});
                if (!result.updated) throw Error("History entry unavailable.");
                positions.delete(entry.id);
                if (comparison.has(entry.id)) compare(entry);
                await load(offset);
            } catch (error) {
                status.textContent = error.message;
            } finally {
                remove.disabled = false;
            }
        }
        figure.dataset.entry = entry.id;
        figure.showImage = show;
        show(index);
        return figure;
    }

    function ballot([a, b]) {
        const bar = element("section", {className:"controls"});
        if (a.seed !== b.seed) {
            bar.textContent = "Different seeds. Choose matching seeds to record a preference.";
            return bar;
        }
        const choices = [button("Prefer A", () => vote(a.run)), button("Prefer B", () => vote(b.run)),
            button("Clear preference", () => vote(null))];
        const result = element("span", {role:"status"});
        bar.append(...choices, result);
        async function vote(winner) {
            choices.forEach(choice => { choice.disabled = true; });
            try {
                const {winner:chosen} = await request(api, "POST", {action:"preference", pair:[a.run,b.run], winner});
                if (winner !== undefined) refreshLearning(app, api, warn);
                result.textContent = chosen ? "Preferred prompt · " + (chosen === a.run ? "A" : "B") : "No preference";
                for (const [i, item] of [a,b].entries()) {
                    choices[i].ariaPressed = String(chosen === item.run);
                    choices[i].disabled = chosen === item.run;
                }
                choices[2].disabled = !chosen;
            } catch {
                result.textContent = "Preference unavailable. Reopen history and try again.";
            }
        }
        vote();
        return bar;
    }

    function compare(entry) {
        if (comparison.has(entry.id)) comparison.delete(entry.id);
        else {
            if (comparison.size === 2) comparison.delete(comparison.keys().next().value);
            comparison.set(entry.id, entry);
        }
        const items = [...comparison.values()];
        compared.replaceChildren(...items.map((item, i) => element("div", {className:"pe-history-run"},
            element("b", {textContent:"AB"[i] + " · Seed " + item.seed}), gallery(item),
            ...promptPair(item), button("Remove from comparison", () => compare(item), {icon:"x"}))));
        if (items.length === 2) compared.append(ballot(items));
        dialog.scrollTop = 0;
    }

    function promptPair(entry) {
        return [promptText(entry.positive), ...entry.negative ? [promptText(entry.negative, true)] : []];
    }

    function card(entry) {
        // Changes save at once. What the server last kept comes back if a save fails.
        let kept = {favorite:!!entry.favorite, rating:entry.rating, tags:entry.tags}, now = {...kept}, saving = Promise.resolve();
        const saved = element("small", {role:"status"});
        const favorite = iconButton("heart", "Favorite", () => change({favorite:!now.favorite}), {className:"pe-history-heart"});
        const stars = [1,2,3,4,5].map(count => iconButton("star", count + (count === 1 ? " star" : " stars"),
            () => change({rating:now.rating === count ? 0 : count})));
        const rating = toolbar("Rating", {Rating:stars});
        const chips = element("span", {className:"pe-history-tags"});
        const tags = field("input", "Tags", {maxLength:512, placeholder:"Tags, separated by commas", hidden:true,
            onchange:() => change({tags:tags.value}), onblur:() => editTags(false), onkeydown:event => {
                if (!["Enter", "Escape"].includes(event.key)) return;
                event.preventDefault();
                if (event.key === "Escape") tags.value = now.tags;
                tags.blur();
                edit.focus();
            }});
        const edit = button("", () => editTags(true), {className:"pe-history-edit"});
        const {models = [], loras = [], clips = [], images = [], snapshot} = entry.context || {};
        const original = {...entry.templates, recipe: entry.recipe || "", seed: entry.seed, cleanup: entry.cleanup, locked: false};
        const el = element("article", {}, ...images.length ? [gallery(entry)] : [], element("div", {className:"pe-history-run"},
            element("div", {className:"pe-history-top"}, ranAt(entry), element("small", {textContent:"Seed " + entry.seed}), saved, rating, favorite),
            ...promptPair(entry),
            element("div", {className:"pe-history-chips"},
                ...models.map(name => chip("cube", "keep", plainName(name), "Model · " + name)),
                ...loras.map(name => chip("stack", "direct", plainName(name), "LoRA · " + name)),
                ...clips.map(name => chip("text-t", "keep", plainName(name), "CLIP · " + name)),
                chips, tags, edit),
            element("div", {className:"controls"},
                button("Use exact text", () => restore({...original, positive: entry.positive, negative: entry.negative, locked: true}, original),
                    {icon:"text-align-left", className:"pe-button-primary"}),
                button("Use templates", () => restore(original), {icon:"brackets-curly"}),
                button("Reroll", () => restore({...original, seed: (entry.seed + 1) % (2 ** 53)}), {icon:"dice-three"}),
                element("span", {className:"pe-history-more"},
                    iconButton("git-diff", "Compare", () => compare(entry)),
                    iconButton("text-aa", "Explore wording", () => openDashboard(api, enableDragging, app, entry)),
                    iconButton("trash", "Delete", remove, {kind:"remove"}))),
            ...snapshot ? [snapshotPanel(node, entry, apply, dialog, status)] : []));
        function show() {
            favorite.ariaPressed = String(now.favorite);
            stars.forEach((star, i) => {
                star.toggleAttribute("data-on", i < now.rating);
                star.ariaPressed = String(i + 1 === now.rating);
            });
            tags.value = now.tags;
            chips.replaceChildren(...now.tags.split(",").map(tag => tag.trim()).filter(Boolean).map(tag => chip("tag", "write", tag, "Tag")));
            edit.classList.toggle("pe-icon-button", !!now.tags);
            if (now.tags) setIcon(edit, "pencil-simple", "Edit tags");
            else {
                setLabel(edit, "tag", "Add tags");
                edit.title = edit.ariaLabel = "";
            }
        }
        function editTags(on) {
            tags.hidden = !on;
            chips.hidden = edit.hidden = on;
            if (on) tags.focus();
        }
        function change(values) {
            now = {...now, ...values};
            show();
            saved.textContent = "";
            // One save at a time, so quick clicks reach the server in order.
            saving = saving.then(() => update("PATCH"));
        }
        show();
        function restore(values, backup) {
            apply(node, values, backup);
            dialog.close();
        }
        async function remove(event) {
            if (await showPrompt({title:"Delete prompt pair", message:"Delete this prompt pair from history?",
                event, action:"Delete", danger:true}) && el.isConnected) await update("DELETE");
        }
        async function update(method) {
            const sent = {...now};
            try {
                await request(api, method, {id: entry.id, run: entry.run, ...sent});
                kept = sent;
                refreshLearning(app, api, warn);
                if (method === "DELETE" && comparison.has(entry.id)) compare(entry);
                if (method === "DELETE" || favoritesOnly() && !sent.favorite) await load(offset);
                else saved.textContent = "Saved";
            } catch {
                now = {...kept};
                show();
                warn("Could not update history.");
            }
        }
        return el;
    }

    async function importFile() {
        try {
            const chosen = await readChosenFile(file);
            if (!chosen) return;
            const result = await request(api, "POST", {action: "import", ...chosen});
            search.value = "";
            showFavorites(false);
            await load();
            refreshLearning(app, api, warn);
            status.textContent = "Imported " + result.changed + " entries. Duplicates were skipped.";
        } catch (error) { status.textContent = error.message; }
    }
    async function exportAll() {
        try { downloadJSON(await request(api, "GET", {export: "1"}), "promptenvy-history.json"); }
        catch (error) { status.textContent = error.message; }
    }
    openModal(dialog, enableDragging);
    load();
}
