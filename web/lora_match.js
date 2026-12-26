import { button, element, field, setOptions } from "./components.js";
import { createModal, openModal } from "./ui.js";

// Name, notes, thumbnail and exact match of one LoRA. request() sends a lookup and returns its data,
// changed() stores the updated model.
export function openLoraMatch(owner, item, request, changed) {
    let samples = [];
    const alias = field("input", "Display name", {maxLength:180, placeholder:"Automatic name"});
    const originalUrl = field("input", "Original URL", {type:"url", placeholder:"https://…", maxLength:4096});
    const personalNotes = field("textarea", "LoRA notes", {className:"pe-lora-personal-notes", placeholder:"My notes"});
    const form = element("form", {hidden:true, onsubmit:event => {
        event.preventDefault();
        run("edit", {alias:alias.value, original_url:originalUrl.value, personal_notes:personalNotes.value});
    }}, alias, " ", originalUrl, " ", personalNotes, element("button", {textContent:"Save"}), " ",
    button("Cancel", () => { form.hidden = true; }), element("div", {textContent:"Leave blank to restore the automatic name."}));
    const facts = element("small");
    const gallery = element("section", {className:"samples"});
    const link = element("a", {target:"_blank", rel:"noopener noreferrer"});
    const notes = element("p", {className:"pe-lora-note-text"});
    const myNotes = element("pre", {className:"pe-lora-note-text"});
    const source = field("select", "Lookup provider", {onchange:describeSource});
    setOptions(source, ["civitai.com", "civitai.red", "huggingface.co"].map(name => [name, name]));
    const repo = field("input", "Hugging Face repository", {type:"text", placeholder:"owner/repository"});
    const privacy = element("p");
    const clear = button("Clear match", () => run("clear"));
    const message = element("div", {role:"status"});

    const panel = createModal("LoRA details", "pe-match", "Close LoRA details");
    const close = panel.querySelector(".pe-button-close");
    close.before(button("Edit", () => {
        form.hidden = false;
        alias.value = item.title || "";
        originalUrl.value = item.original_url || "";
        personalNotes.value = item.personal_notes || "";
        alias.select();
    }));
    panel.append(form, facts, gallery, link, notes, myNotes, element("nav", {}, source, repo), privacy,
        element("nav", {}, button("Look up", () => run(source.value)), clear), message);

    function describeSource() {
        repo.hidden = source.value !== "huggingface.co";
        privacy.textContent = (repo.hidden ? "Sends this file’s SHA-256 to " + source.value + "." :
            "Checks the SHA-256 locally against the public repository’s file list.") +
            " Saves the matched name, notes and up to six sample thumbnails. No model or prompt is uploaded.";
    }
    function showSamples() {
        gallery.replaceChildren();
        if (!samples.length) return;
        gallery.append(element("div", {textContent:"Choose a card thumbnail"}), ...samples.map((src, index) => {
            const choice = button("", () => run("select", {index}), {ariaPressed:String(index === item.selected)});
            choice.append(element("img", {src, alt:"Sample " + (index + 1)}));
            return choice;
        }));
        if (item.selected >= 0) gallery.append(button("Use default thumbnail", () => run("select", {index:-1})));
    }
    function display() {
        panel.querySelector("strong").textContent = item.title || item.path;
        facts.textContent = [item.path, item.original, item.embedded, item.provider, item.digest].filter(Boolean).join(" · ");
        link.hidden = !item.original_url;
        link.href = item.original_url || "";
        link.textContent = "Original URL · " + item.original_url;
        notes.textContent = item.notes || (item.provider ? "No notes provided." : "");
        myNotes.hidden = !item.personal_notes;
        myNotes.textContent = "My notes\n" + item.personal_notes;
        showSamples();
        clear.hidden = !item.provider;
    }
    async function run(provider, extra = {}) {
        const messages = {clear:"Match cleared.", edit:"Name saved.", select:"Thumbnail updated.", samples:item.sampleStatus};
        const controls = () => panel.querySelectorAll("button,input,select,textarea");
        message.textContent = provider in messages ? "Loading…" : "Checking file and fetching samples…";
        controls().forEach(el => { el.disabled = el !== close; });
        try {
            const data = await request({action:"lora_lookup", name:item.path, provider, repo:repo.value.trim(), ...extra});
            samples = data.samples ?? (provider === "clear" ? [] : samples);
            if (provider !== "samples") {
                if (!data.items?.length) throw new Error("Model unavailable. Refresh the browser.");
                changed(data.items[0]);
                form.hidden = true;
            }
            display();
            message.textContent = messages[provider] ?? ("Exact match saved. " + (item.sampleStatus || ""));
        } catch (error) { message.textContent = error.message; }
        finally { controls().forEach(el => { el.disabled = false; }); }
    }
    source.value = item.provider || "civitai.com";
    describeSource();
    display();
    openModal(panel, undefined, owner);
    if (item.sampleCount) run("samples");
    else if (item.provider) message.textContent = item.sampleStatus || "Look up again to fetch samples.";
}
