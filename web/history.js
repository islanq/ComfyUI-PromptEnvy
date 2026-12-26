import { button, element, field, setOptions } from "./components.js";
import { envyWarn } from "./console.js";
import { openDashboard } from "./dashboard.js";
import { restoreDirector } from "./director_snapshot.js";
import { forgetPersonal, historyImageUrl, personalIndex, recordId, recordRuns, refreshLearning, request, trackJobs, trainPersonal, weightId } from "./history_store.js";
import { downloadJSON } from "./save_notice.js";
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
    const warn = detail => {
        envyWarn(detail);
        app.extensionManager?.toast?.add({severity: "warn", summary: "PromptEnvy", detail, life: 7000});
    };
    const previous = node.onExecuted;
    node.onExecuted = function(message, ...args) {
        previous?.call(this, message, ...args);
        recordRuns(app, api, node, message, warn);
    };
    node.promptEnvyOpenHistory = () => openHistory(node, app, api, apply, enableDragging, warn);
    node.addWidget("button", "Prompt history", null, node.promptEnvyOpenHistory, {serialize: false});
}

async function openHistory(node, app, api, apply, enableDragging, warn) {
    await loadUIStyles();
    const pageSize = 20;
    const positions = new Map(), comparison = new Map();
    let offset = 0, version = 0;

    const search = field("input", "Search history", {type:"search", placeholder:"Search prompts or tags"});
    const favorites = element("input", {type:"checkbox", onchange:() => load()});
    const file = element("input", {type:"file", accept:".json,.jsonl,.csv,.txt,.md", hidden:true, onchange:importFile});
    const status = element("p", {role:"status"});
    const compared = element("aside");
    const main = element("main");
    const back = button("Previous", () => load(offset - pageSize));
    const next = button("Next", () => load(offset + pageSize));

    const dialog = createModal("Prompt history", "pe-history", "Close prompt history");
    dialog.append(element("div", {className:"pe-history-bar"}, dialog.querySelector("header"),
        element("form", {onsubmit:event => { event.preventDefault(); load(); }}, search,
            element("label", {}, favorites, " Favorites only"), element("button", {textContent:"Search"})),
        element("div", {className:"controls"}, button("Import file", () => file.click()),
            button("Export JSON", exportAll), button("Dashboard", () => openDashboard(api, enableDragging, app)), file)),
    status, compared, main, element("footer", {}, back, next));

    async function load(start = 0) {
        const ticket = ++version;
        status.textContent = "Loading…";
        try {
            const data = await request(api, "GET", {q: search.value, favorites: +favorites.checked, offset: start});
            if (ticket !== version) return;
            if (!data.entries.length && start) return load(start - pageSize);
            offset = start;
            main.replaceChildren(...data.entries.map(card));
            status.textContent = data.entries.length ? "Page " + (1 + start / pageSize) : "No matching prompts.";
            if (!app.ui.settings.getSettingValue(recordId))
                status.textContent += " Recording is off. Enable it in Settings → PromptEnvy → History.";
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
        const remove = button("×", removeImage, {title:"Remove this image from history", ariaLabel:"Remove this image from history"});
        const figure = element("figure", {className:"pe-output"}, link, element("figcaption", {},
            button("‹", () => move(-1), {ariaLabel:"Previous image", hidden:single}), caption,
            button("›", () => move(1), {ariaLabel:"Next image", hidden:single}), remove));
        function show(i) {
            index = (i + images.length) % images.length;
            const {filename} = images[index];
            link.href = historyImageUrl(api, images[index]);
            link.title = link.ariaLabel = "Open original · " + filename;
            const img = element("img", {alt:filename, loading:"lazy", decoding:"async",
                onerror:() => img.replaceWith("Preview unavailable")});
            link.replaceChildren(img);
            img.src = link.href;
            caption.textContent = (single ? "" : (index + 1) + "/" + images.length + " · ") + filename;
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
        compared.replaceChildren(...items.map((item, i) => element("div", {},
            element("b", {textContent:"AB"[i] + " · Seed " + item.seed}), gallery(item),
            element("p", {textContent:"Positive · " + item.positive}),
            element("p", {textContent:"Negative · " + item.negative}),
            button("Remove from comparison", () => compare(item)))));
        if (items.length === 2) compared.append(ballot(items));
        dialog.scrollTop = 0;
    }

    function contextDetails({models, loras, clips = []}) {
        const details = element("div", {className:"pe-run-context"});
        for (const [label, names] of [["CLIP", clips], ["Models", models], ["LoRAs", loras]])
            if (names.length) details.append(label + " · " + names.join(", "), element("br"));
        return details;
    }

    function card(entry) {
        const favorite = element("input", {type:"checkbox", checked:!!entry.favorite});
        const rating = field("select", "Rating");
        setOptions(rating, [["Unrated", 0], ...[1,2,3,4,5].map(stars => ["★".repeat(stars), stars])]);
        rating.value = entry.rating;
        const tags = field("input", "Tags", {maxLength:512, placeholder:"Tags", value:entry.tags});
        const save = button("Save", () => update("PATCH"), {className:"pe-button-primary"});
        const original = {...entry.templates, recipe: entry.recipe || "", seed: entry.seed, cleanup: entry.cleanup, locked: false};
        const el = element("article", {oninput:() => { save.textContent = "Save"; }},
            element("small", {textContent:new Date(entry.created.replace(" ", "T") + "Z").toLocaleString() + " · Seed " + entry.seed}),
            ...entry.context?.images.length ? [gallery(entry)] : [],
            element("p", {textContent:"Positive · " + entry.positive}),
            element("p", {textContent:"Negative · " + entry.negative}),
            ...entry.context ? [contextDetails(entry.context)] : [],
            element("div", {className:"controls"}, element("label", {}, favorite, " Favorite"), rating, tags, save),
            element("div", {className:"controls"},
                button("Use exact text", () => restore({...original, positive: entry.positive, negative: entry.negative, locked: true}, original)),
                button("Use templates", () => restore(original)),
                button("Reroll", () => restore({...original, seed: (entry.seed + 1) % (2 ** 53)})),
                button("Compare", () => compare(entry)),
                button("Explore wording", () => openDashboard(api, enableDragging, app, entry)),
                button("Delete", remove, {className:"pe-button-danger"})),
            ...entry.context?.snapshot ? [snapshotPanel(node, entry, apply, dialog, status)] : []);
        function restore(values, backup) {
            apply(node, values, backup);
            dialog.close();
        }
        async function remove(event) {
            if (await showPrompt({title:"Delete prompt pair", message:"Delete this prompt pair from history?",
                event, action:"Delete", danger:true}) && el.isConnected) await update("DELETE");
        }
        async function update(method) {
            try {
                await request(api, method, {id: entry.id, run: entry.run, favorite: favorite.checked, rating: +rating.value, tags: tags.value});
                refreshLearning(app, api, warn);
                if (method === "DELETE" && comparison.has(entry.id)) compare(entry);
                if (method === "DELETE" || favorites.checked && !favorite.checked) await load(offset);
                else save.textContent = "Saved";
            } catch { warn("Could not update history."); }
        }
        return el;
    }

    async function importFile() {
        const source = file.files[0];
        if (!source) return;
        file.value = "";
        try {
            if (source.size > 8388608) throw new Error("Choose a file up to 8 MiB.");
            const content = new TextDecoder("utf-8", {fatal: true}).decode(await source.arrayBuffer());
            const result = await request(api, "POST", {action: "import", filename: source.name, content});
            search.value = "";
            favorites.checked = false;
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
