import { button, element, field } from "./components.js";
import { savedAt, downloadFile } from "./save_notice.js";
import { exportBundle, mergeBrowser, readBundle, transferLimit, transferRequest } from "./transfer_store.js";
import { createModal, loadUIStyles, openModal } from "./ui.js";

export async function openTransfer(api, settings, templates, drag) {
    await loadUIStyles();
    let bundle;
    const file = element("input", {type:"file", accept:".json", onchange:() => run(choose)});
    const preview = field("textarea", "Transfer preview", {readOnly:true});
    const preferences = element("input", {type:"checkbox"});
    const restorePreferences = element("label", {hidden:true}, preferences, " Restore preferences including history recording");
    const status = element("p", {role:"status"});
    const apply = button("Confirm import", () => run(restore), {disabled:true});

    const panel = createModal("Transfer", "pe-panel pe-panel-small pe-transfer", "Close Transfer");
    panel.dataset.layout = "PromptEnvy.pe-editor.pe-lists.pe-transfer.layout.v1";
    panel.append(
        element("p", {textContent:"Prompt bundles include both templates and referenced snippets and wildcard files. Review their contents before sharing."}),
        button("Export prompt bundle", () => run(() => download("prompt"))),
        element("p", {textContent:"Profile backups include private history, persistent memory, recipes, prompt pairs, dictionary, snippets, wildcard files and LoRA collections."}),
        button("Download profile backup", () => run(() => download("backup"))),
        element("label", {}, "Import JSON bundle ", file),
        preview, restorePreferences, status, apply,
    );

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
        const link = element("a", {
            href:URL.createObjectURL(blob),
            download:"PromptEnvy-" + action + "-" + new Date().toISOString().slice(0,10) + ".json",
        });
        downloadFile(link);
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        status.textContent = summary;
    }

    async function choose() {
        apply.disabled = true;
        preferences.checked = false;
        restorePreferences.hidden = true;
        preview.value = "";
        const selected = file.files[0];
        if (!selected || selected.size > transferLimit) throw Error("Choose a JSON file up to 64 MiB.");
        const incoming = readBundle(settings, await selected.text());
        const backup = incoming.bundle.kind === "backup";
        restorePreferences.hidden = !backup;
        preview.value = incoming.preview;
        status.textContent = "Existing records are kept. New wildcard files are shared with all users of this server.";
        apply.textContent = backup ? "Merge backup" : "Import and replace draft templates";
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
