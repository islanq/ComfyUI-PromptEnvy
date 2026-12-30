import { button, element, field, panelSection, setLabel } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { downloadBlob, savedAt } from "../shared/save_notice.js";
import { exportBundle, mergeBrowser, readBundle, transferLimit, transferRequest } from "./transfer_store.js";
import { createModal, loadUIStyles, openModal } from "../shared/ui.js";

export async function openTransfer(api, settings, templates, drag) {
    await loadUIStyles();
    let bundle;
    const file = element("input", {type:"file", accept:".json", hidden:true, onchange:() => run(choose)});
    const filename = element("small", {textContent:"Up to 64 MiB. You see what is inside before anything changes."});
    const preview = field("textarea", "Transfer preview", {readOnly:true, placeholder:"The file’s contents appear here."});
    const preferences = element("input", {type:"checkbox"});
    const restorePreferences = element("label", {hidden:true}, preferences, " Restore preferences including history recording");
    const status = element("p", {role:"status"});
    const apply = button("Confirm import", () => run(restore), {icon:"check-circle", className:"pe-button-accept", disabled:true});

    const panel = createModal("Transfer", "pe-panel pe-panel-small pe-transfer", "Close Transfer");
    panel.dataset.layout = "PromptEnvy.pe-editor.pe-lists.pe-transfer.layout.v1";
    panel.querySelector("header").prepend(icon("swap", "keep"));
    panel.append(element("main", {className:"pe-panel-scroll"},
        panelSection("Share this prompt", "export", "write", element("p", {textContent:"Prompt bundles include both templates and referenced snippets and wildcard files. Review their contents before sharing."}),
            button("Export prompt bundle", () => run(() => download("prompt")), {icon:"export", kind:"write"})),
        panelSection("Back up this profile", "archive", "keep", element("p", {textContent:"Profile backups include private history, persistent memory, recipes, prompt pairs, dictionary, snippets, wildcard files, Stash, LoRA collections and notes, and AI presets."}),
            button("Download profile backup", () => run(() => download("backup")), {icon:"download-simple", kind:"keep"})),
        panelSection("Import", "folder-open", "refine",
            element("div", {className:"pe-panel-row"}, button("Choose JSON file…", () => file.click(), {icon:"folder-open", kind:"refine"}), file, filename),
            preview, restorePreferences, apply)), status);

    async function run(task) {
        panel.inert = true;
        status.textContent = "Working…";
        try { await task(); }
        catch (error) { status.textContent = error.message; }
        finally { panel.inert = false; }
    }

    async function download(action) {
        const {blob, summary} = await exportBundle(api, settings, action,
            {positive:templates.positive.value, negative:templates.negative.value});
        downloadBlob(blob, "PromptEnvy-" + action + "-" + new Date().toISOString().slice(0,10) + ".json");
        status.textContent = summary;
    }

    async function choose() {
        apply.disabled = true;
        preferences.checked = false;
        restorePreferences.hidden = true;
        preview.value = "";
        const selected = file.files[0];
        if (selected) filename.textContent = selected.name;
        if (!selected || selected.size > transferLimit) throw Error("Choose a JSON file up to 64 MiB.");
        const incoming = readBundle(settings, await selected.text());
        const backup = incoming.bundle.kind === "backup";
        restorePreferences.hidden = !backup;
        preview.value = incoming.preview;
        status.textContent = "Existing records are kept. New wildcard files are shared with all users of this server.";
        setLabel(apply, "check-circle", backup ? "Merge backup" : "Import and replace draft templates");
        bundle = incoming.bundle;
        apply.disabled = false;
    }

    async function restore() {
        const merge = bundle.kind === "backup" && mergeBrowser(settings, bundle.browser);
        const {result, response} = await transferRequest(api, {action:"restore", bundle});
        savedAt(response);
        window.dispatchEvent(new Event("promptenvy-history-changed"));
        if (merge) {
            try { await merge(preferences.checked); }
            catch { throw Error("Profile data merged. Browser storage failed. Free space and retry the same backup."); }
        } else {
            for (const key of ["positive", "negative"]) {
                templates[key].value = bundle.templates[key];
                templates[key].dispatchEvent(new Event("input", {bubbles:true}));
            }
        }
        apply.disabled = true;
        status.textContent = (merge ? "Backup merged. Pairs and recipes use browser storage. Reopen the editor to refresh recipes." : "Draft imported. Resolve or save templates.") +
            " Created " + result.created + " wildcard files.";
        if (result.skipped.length) preview.value = "Kept local versions\n" + result.skipped.join("\n");
    }

    openModal(panel, drag);
}
