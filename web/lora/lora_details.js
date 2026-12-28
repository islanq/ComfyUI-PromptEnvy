import { button, element, field, iconSelect, panelSection, setOptions } from "../shared/components.js";
import { familyCheck } from "../history/recommendations.js";
import { confirmDelete } from "./lora_copies.js";
import { loraStats } from "./lora_stats.js";
import { openLoraFolder, readLora } from "./lora_store.js";
import { size } from "../ai/model_badges.js";
import { styleClose } from "../shared/ui.js";

// Everything about one LoRA, shown beside the grid. prompt reads and edits the template, request() asks the server,
// changed() stores the updated LoRA and returns it, and deleted() follows the deletion of its file.
export function loraDetails({api, item, context, prompt, request, changed, deleted, close}) {
    const heading = element("strong");
    const facts = element("small");
    const dismiss = element("button", {onclick:close});
    styleClose(dismiss, "Close LoRA details");
    const status = element("div", {role:"status", textContent:"Reading metadata…"});
    const body = element("div");
    const panel = element("aside", {className:"pe-lora-details", ariaLabel:"LoRA details"},
        element("header", {}, heading, dismiss, status), facts, body);
    // Kept while other parts are redrawn, so unsaved notes survive a lookup.
    const url = field("input", "Original URL", {type:"url", placeholder:"https://…", maxLength:4096, value:item.original_url || ""});
    let data, form, samples = [], update = () => {};

    function title() {
        heading.textContent = item.label;
        facts.textContent = [item.path, item.base, item.author, item.original, item.embedded].filter(Boolean).join(" · ");
    }
    // Run a request with the panel paused and report the outcome.
    async function run(waiting, task) {
        status.textContent = waiting;
        body.inert = true;
        try { status.textContent = await task(); }
        catch (error) { status.textContent = error.message; }
        finally { body.inert = false; }
    }
    const labeled = (label, control) => element("label", {}, label, control);

    function triggerWords(words) {
        const chips = words.map(word => ({word, chip:button("", () => prompt.addWord(item.path, word), {className:"pe-check"})}));
        const show = () => chips.forEach(({word, chip}) => {
            chip.disabled = prompt.hasWord(word);
            chip.textContent = (chip.disabled ? "✓ " : "+ ") + word;
            chip.title = chip.disabled ? "Already in the prompt" : "Add to the prompt";
        });
        return {show, box:element("div", {className:"pe-lora-chips"}, ...chips.map(({chip}) => chip))};
    }

    function weightSection() {
        const usual = data.current.weight;
        const apply = button("", () => prompt.setWeight(item.path, usual), {className:"pe-button-primary", hidden:usual == null});
        const toggle = button("", () => prompt.toggle(item));
        const now = element("small");
        function show() {
            const weight = prompt.weight(item.path);
            apply.disabled = weight === usual;
            apply.textContent = (weight === usual ? "✓ Using " : weight === undefined ? "Add at " : "Use ") + usual;
            toggle.textContent = weight === undefined ? "Add at 1.0" : "Remove";
            toggle.hidden = weight === undefined && usual === 1;
            now.textContent = weight !== undefined ? "Now at " + weight + "." : usual == null ? "No recorded weight yet." : "Not in the prompt.";
        }
        return {show, box:panelSection("Usual weight", "barbell", "refine", element("div", {className:"pe-lora-chips"}, apply, toggle), now)};
    }

    function partners() {
        const chips = data.partners.map(({name, weight, uses}) => {
            const check = familyCheck(data.base, data.bases?.[name], context.family);
            const mismatch = check === "Potential mismatch";
            const strength = weight ?? 1;
            const label = name.split(/[\\/]/).pop().replace(/\.[^.]+$/, "") + " · " + strength;
            const chip = button("", () => prompt.setWeight(name, strength), {className:"pe-check",
                title:[name, check, uses + " of " + data.stats.runs + " runs together", context.label && "Director " + context.label].filter(Boolean).join("\n")});
            return {chip, show() {
                const used = prompt.weight(name) !== undefined;
                chip.disabled = used || mismatch;
                chip.textContent = mismatch ? label + " · Potential mismatch" : (used ? "✓ " : "+ ") + label;
            }};
        });
        return {show:() => chips.forEach(chip => chip.show()),
            box:panelSection("Often used with", "users-three", "direct", element("div", {className:"pe-lora-chips"}, ...chips.map(({chip}) => chip)),
                element("small", {textContent:"Family checks use metadata and cannot guarantee compatibility."}))};
    }

    function editForm() {
        const alias = field("input", "Display name", {maxLength:180, placeholder:"Automatic name", value:item.original ? item.title : ""});
        const words = field("input", "Personal triggers", {placeholder:"Comma-separated phrases", value:data.words.join(", ")});
        const notes = field("textarea", "LoRA notes", {placeholder:"Recommended weights, reminders…", value:item.personal_notes || ""});
        return element("form", {onsubmit:event => {
            event.preventDefault();
            run("Saving…", async () => {
                const saved = await readLora(api, item.path, {words:words.value.split(",").map(word => word.trim()).filter(Boolean)});
                data.words = saved.words;
                await store("edit", {alias:alias.value, original_url:url.value, personal_notes:notes.value});
                return "Saved.";
            });
        }}, panelSection("My notes", "note-pencil", "write", notes, labeled("My triggers", words), labeled("Display name", alias),
            labeled("Web page", url),
            button("Save", null, {type:"submit", icon:"floppy-disk", className:"pe-button-accept"})));
    }

    async function store(provider, extra = {}) {
        const result = await request({action:"lora_lookup", name:item.path, provider, ...extra});
        samples = result.samples ?? (provider === "clear" ? [] : samples);
        if (!result.items?.length) throw new Error("Model unavailable. Refresh the browser.");
        const untouched = url.value === (item.original_url || "");
        item = changed(result.items[0]);
        if (untouched) url.value = item.original_url || "";
        data.triggers = item.triggers ?? data.triggers;
        draw();
    }

    function gallery() {
        const pick = (index, message = "Thumbnail updated.") => run("Loading…", async () => { await store("select", {index}); return message; });
        const box = element("div", {className:"samples"}, ...samples.map((src, index) => {
            const choice = button("", () => pick(index), {ariaPressed:String(index === item.selected), title:"Use as the card picture"});
            choice.append(element("img", {src, alt:"Sample " + (index + 1)}));
            return choice;
        }));
        if (item.selected >= 0) box.append(button("Use default thumbnail", () => pick(-1)));
        return box;
    }

    function online() {
        const source = field("select", "Lookup provider", {onchange:describe});
        setOptions(source, ["civitai.com", "civitai.red", "huggingface.co"].map(name => [name, name]));
        source.value = item.provider || "civitai.com";
        const repo = field("input", "Hugging Face repository", {placeholder:"owner/repository"});
        const privacy = element("small");
        function describe() {
            repo.hidden = source.value !== "huggingface.co";
            privacy.textContent = (repo.hidden ? "Sends this file’s SHA-256 to " + source.value + "." :
                "Checks the SHA-256 locally against the public repository’s file list.") +
                " Saves the matched name, notes and up to six sample thumbnails. No model or prompt is uploaded.";
        }
        describe();
        const box = panelSection("Online details", "globe-simple", "keep");
        if (/^https?:\/\//i.test(item.original_url)) box.append(element("a", {href:item.original_url, textContent:item.original_url,
            target:"_blank", rel:"noopener noreferrer"}));
        if (item.notes) box.append(element("p", {textContent:item.notes}));
        box.append(gallery(), iconSelect("globe-simple", source), repo, privacy, element("div", {className:"pe-lora-chips"},
            button("Look up", () => run("Checking file and fetching samples…", async () => {
                await store(source.value, {repo:repo.value.trim()});
                return "Exact match saved. " + (item.sampleStatus || "");
            }), {icon:"magnifying-glass", kind:"keep"}),
            button("Clear match", () => run("Loading…", async () => { await store("clear"); return "Match cleared."; }), {icon:"trash", kind:"remove", hidden:!item.provider})));
        return box;
    }

    function fileSection() {
        return panelSection("File", "trash", "remove", element("small", {textContent:item.path + (size(data.bytes) && " · " + size(data.bytes))}),
            element("div", {className:"pe-lora-chips"}, button("Open folder", () => run("Opening…", async () => {
                await openLoraFolder(api, item.path);
                return "";
            }), {icon:"folder-open"}), button("Delete file…", async event => {
                let found;
                await run("Checking for links…", async () => {
                    found = await request({action:"lora_links", name:item.path});
                    return "";
                });
                if (!found || !await confirmDelete({files:[{name:item.path, ...found}], bytes:data.bytes, recycles:data.recycles, event,
                    note:(prompt.weight(item.path) === undefined ? "" : "This prompt uses it, and its tag will stay until you remove it. ") +
                        "Workflows that use this LoRA will stop working."})) return;
                await run("Deleting…", async () => {
                    await request({action:"lora_delete", name:item.path});
                    await deleted(data.recycles);
                    return "";
                });
            }, {icon:"trash", kind:"remove"})));
    }

    function draw() {
        title();
        const triggers = triggerWords([...new Set([...data.words, ...data.triggers])]);
        const weight = weightSection();
        const parts = [triggers, weight];
        const first = panelSection("Trigger words", "lightning", "write", triggers.box);
        if (!data.words.length && !data.triggers.length) first.append(element("small", {textContent:"None found. Add your own under My notes."}));
        body.replaceChildren(first, weight.box, loraStats(data));
        if (data.partners.length) {
            parts.push(partners());
            body.append(parts.at(-1).box);
        }
        form ??= editForm();
        body.append(form, online());
        if (data.training.length) {
            const training = triggerWords(data.training.map(([word]) => word));
            parts.push(training);
            body.append(element("details", {}, element("summary", {textContent:"Frequent training tags"}),
                element("small", {textContent:"Training counts only. These may not activate the LoRA."}), training.box));
        }
        body.append(fileSection());
        update = () => parts.forEach(part => part.show());
        update();
    }

    title();
    readLora(api, item.path).then(async result => {
        data = result;
        status.textContent = "";
        draw();
        if (!item.sampleCount) return;
        samples = (await request({action:"lora_lookup", name:item.path, provider:"samples"})).samples;
        body.querySelector(".samples").replaceWith(gallery());
    }).catch(error => { status.textContent = error.message; });
    return {panel, dismiss, update:() => update()};
}
