import { addElement, button, element, field, setOptions } from "./components.js";
import { editCatalog } from "./lora_cache.js";
import { loraRequest, readLora } from "./lora_store.js";
import { familyCheck } from "./recommendations.js";
import { createModal, loadUIStyles, openModal } from "./ui.js";

export async function loraDetails(api, path, info, insert, update, context, openBrowser) {
    await loadUIStyles();
    const summary = element("small");
    const status = element("div", {role:"status", textContent:"Reading metadata…"});
    const main = element("main");
    const dialog = createModal("LoRA info", "pe-lora-info", "Close LoRA info");
    dialog.querySelector(".pe-button-close").before(
        button("LoRA", () => { dialog.close(); openBrowser(); }, {title:"Open LoRA Browser"}));
    dialog.append(element("b", {textContent:path}), summary, status, main);
    openModal(dialog);

    const add = (tag, text) => addElement(main, tag, text);
    function action(label, callback) {
        main.append(button(label, () => {
            if (callback() === false) status.textContent = "Already in this prompt.";
            else dialog.close();
        }));
    }
    // Run a request with its controls disabled and report the outcome.
    async function save(controls, task) {
        controls.forEach(control => { control.disabled = true; });
        try { status.textContent = await task(); }
        catch (error) { status.textContent = error.message; }
        finally { controls.forEach(control => { control.disabled = false; }); }
    }

    function originalUrl(data) {
        const link = field("a", "Open original URL", {target:"_blank", rel:"noopener noreferrer"});
        const url = field("input", "Original URL", {type:"url", placeholder:"https://…", value:data.original_url || ""});
        const saveUrl = button("Save original URL", () => save([saveUrl], async () => {
            const result = await readLora(api, path, {original_url:url.value});
            data.original_url = url.value = result.original_url;
            show();
            editCatalog(api, path, {original_url:result.original_url});
            return "Original URL saved.";
        }));
        const provider = field("select", "Original URL lookup provider", {onchange:() => {
            repo.hidden = provider.value !== "huggingface.co";
        }});
        setOptions(provider, ["civitai.com", "civitai.red", "huggingface.co"].map(name => [name, name]));
        const repo = field("input", "Original URL Hugging Face repository", {placeholder:"owner/repository", hidden:true});
        const lookup = button("Lookup URL", () => {
            status.textContent = "Looking up this file's SHA-256…";
            save([lookup, saveUrl, provider, repo], async () => {
                const result = await loraRequest(api, {action:"lora_lookup", name:path, provider:provider.value, repo:repo.value.trim()},
                    AbortSignal.timeout(90000));
                const item = result.items?.[0];
                if (!item?.original_url) throw new Error("The provider returned no original URL.");
                editCatalog(api, path, item);
                render({...data, original_url:item.original_url, triggers:item.triggers || data.triggers});
                return "Original URL and available trigger words saved.";
            });
        }, {title:"Find an exact SHA-256 match and save its original URL and available trigger words"});
        function show() {
            const valid = /^https?:\/\//i.test(data.original_url || "");
            link.hidden = !valid;
            if (valid) link.href = link.textContent = data.original_url;
            else link.removeAttribute("href");
            url.hidden = saveUrl.hidden = valid;
        }
        show();
        main.append(link, button("Edit URL", () => { url.hidden = saveUrl.hidden = false; url.focus(); }), url, saveUrl,
            element("div", {className:"pe-original-lookup"}, provider, repo, lookup));
    }

    function personalNotes(data) {
        const notes = field("textarea", "LoRA notes", {className:"pe-lora-personal-notes",
            placeholder:"Usage notes, recommended weights, reminders…", value:data.personal_notes || ""});
        const saveNotes = button("Save notes", () => save([saveNotes], async () => {
            const result = await readLora(api, path, {personal_notes:notes.value});
            data.personal_notes = result.personal_notes;
            editCatalog(api, path, {personal_notes:result.personal_notes});
            return "Notes saved.";
        }));
        main.append(notes, saveNotes);
    }

    function personalTriggers(data) {
        const words = field("input", "Personal triggers", {placeholder:"Comma-separated phrases", value:data.words.join(", ")});
        const saveWords = button("Save triggers", () => save([saveWords], async () => {
            const result = await readLora(api, path, {words:words.value.split(",").map(s => s.trim()).filter(Boolean)});
            data.words = result.words;
            render(data);
            return "Personal triggers saved.";
        }));
        main.append(words, saveWords);
    }

    function partners(data) {
        add("small", data.partners.length ? "Recorded together. Family checks use metadata and cannot guarantee compatibility." :
            "No other installed LoRAs found in matching runs.");
        for (const partner of data.partners) {
            const base = data.bases?.[partner.name];
            const check = familyCheck(data.base, base, context.family);
            add("small", [check, data.base || "Unknown", base || "Unknown",
                context.label ? "Director " + context.label : context.family ? "Inferred " + context.family : "Target unknown"].join(" · "));
            if (check === "Potential mismatch") {
                add("small", partner.name + " · excluded from suggestions");
                continue;
            }
            const weight = partner.weight ?? 1;
            action("+ " + partner.name + " · " + weight + (partner.weight == null ? " (default)" : "") +
                " · " + partner.liked + " liked / " + partner.uses + " runs",
                () => insert("<lora:" + partner.name + ":" + weight + ">", partner.name));
        }
    }

    function render(data) {
        main.replaceChildren();
        summary.textContent = [data.title,data.base,data.author].filter(Boolean).join(" · ");
        add("strong", "Original URL");
        originalUrl(data);
        add("strong", "My notes");
        personalNotes(data);
        add("strong", "Trigger words");
        if (!data.triggers.length) add("small", "No declared trigger words found.");
        for (const word of data.triggers) action(word, () => insert(word));
        add("strong", "My triggers");
        for (const word of data.words) action(word, () => insert(word));
        personalTriggers(data);
        if (data.training.length) {
            add("strong", "Frequent training tags");
            add("small", "Training counts only. These may not activate the LoRA.");
            for (const [word, count] of data.training) action(word + " · " + count, () => insert(word));
        }
        add("strong", "From your history");
        if (data.current.weight != null)
            action("Use weight " + data.current.weight, () => update(data.current.weight));
        partners(data);
    }
    info.then(data => { status.textContent = ""; render(data); })
        .catch(error => { status.textContent = error.message; });
}
