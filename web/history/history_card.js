// One recorded run in Prompt history: its images, prompts, rating, tags and buttons.
// view is the shared object from history.js.
import { button, element, field, iconButton, setIcon, setLabel, toolbar } from "../shared/components.js";
import { openDashboard } from "./dashboard.js";
import { restoreDirector } from "../director/director_snapshot.js";
import { historyImageUrl, request } from "./history_store.js";
import { icon } from "../shared/icons.js";
import { showPrompt } from "../shared/ui.js";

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

export function promptPair(entry) {
    return [promptText(entry.positive), ...entry.negative ? [promptText(entry.negative, true)] : []];
}

export function historyCard(view, entry) {
    const {api, app, enableDragging} = view;
    const {models = [], loras = [], clips = [], images = [], snapshot} = entry.context || {};
    const original = {...entry.templates, recipe: entry.recipe || "", seed: entry.seed, cleanup: entry.cleanup, locked: false};
    const notes = notesEditor(view, entry);
    function restore(values, backup) {
        view.apply(view.node, values, backup);
        view.dialog.close();
    }
    async function remove(event) {
        if (await showPrompt({title:"Delete prompt pair", message:"Delete this prompt pair from history?",
            event, action:"Delete", danger:true}) && card.isConnected) await notes.remove();
    }
    const card = element("article", {}, ...images.length ? [gallery(view, entry)] : [], element("div", {className:"pe-history-run"},
        element("div", {className:"pe-history-top"}, ranAt(entry), element("small", {textContent:"Seed " + entry.seed}),
            notes.status, notes.rating, notes.favorite),
        ...promptPair(entry),
        element("div", {className:"pe-history-chips"},
            ...models.map(name => chip("cube", "keep", plainName(name), "Model · " + name)),
            ...loras.map(name => chip("stack", "direct", plainName(name), "LoRA · " + name)),
            ...clips.map(name => chip("text-t", "keep", plainName(name), "CLIP · " + name)),
            ...notes.tags),
        element("div", {className:"controls"},
            button("Use exact text", () => restore({...original, positive: entry.positive, negative: entry.negative, locked: true}, original),
                {icon:"text-align-left", className:"pe-button-primary"}),
            button("Use templates", () => restore(original), {icon:"brackets-curly"}),
            button("Reroll", () => restore({...original, seed: (entry.seed + 1) % (2 ** 53)}), {icon:"dice-three"}),
            element("span", {className:"pe-history-more"},
                iconButton("git-diff", "Compare", () => view.comparison.toggle(entry)),
                iconButton("text-aa", "Explore wording", () => openDashboard(api, enableDragging, app, entry)),
                iconButton("trash", "Delete", remove, {kind:"remove"}))),
        ...snapshot ? [snapshotPanel(view, entry)] : []));
    return card;
}

// The favorite, rating and tags. Changes save at once. What the server last kept comes back if a save fails.
function notesEditor(view, entry) {
    let kept = {favorite:!!entry.favorite, rating:entry.rating, tags:entry.tags}, now = {...kept}, saving = Promise.resolve();
    const status = element("small", {role:"status"});
    const favorite = iconButton("heart", "Favorite", () => change({favorite:!now.favorite}), {className:"pe-history-heart"});
    const stars = [1,2,3,4,5].map(count => iconButton("star", count + (count === 1 ? " star" : " stars"),
        () => change({rating:now.rating === count ? 0 : count})));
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
        status.textContent = "";
        // One save at a time, so quick clicks reach the server in order.
        saving = saving.then(() => update("PATCH"));
    }
    async function update(method) {
        const sent = {...now}, removing = method === "DELETE";
        try {
            await request(view.api, method, {id: entry.id, run: entry.run, ...sent});
            kept = sent;
            view.learn();
            if (removing) view.comparison.drop(entry);
            if (removing || view.favoritesOnly() && !sent.favorite) await view.reload();
            else status.textContent = "Saved";
        } catch {
            now = {...kept};
            show();
            view.warn("Could not update history.");
        }
    }
    show();
    return {favorite, rating:toolbar("Rating", {Rating:stars}), status, tags:[chips, tags, edit], remove:() => update("DELETE")};
}

// An entry's images. Copies of the same entry in the comparison and the list show the same image.
export function gallery(view, entry) {
    const {api, dialog, positions, status} = view;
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
            view.comparison.drop(entry);
            await view.reload();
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

// The Director settings a run used, which can be put back on the node.
function snapshotPanel({node, apply, dialog, status}, entry) {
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
