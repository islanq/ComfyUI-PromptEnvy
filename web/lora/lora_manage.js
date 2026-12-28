import { button, element, field as labeled, panelSection } from "../shared/components.js";
import { freshLoraIndex, loraPathsFile, loraRoots } from "./lora_store.js";
import { downloadBlob } from "../shared/save_notice.js";

// Upkeep for the LoRA library. refresh(true) reads every file's details again.
export function managePanel({api, refresh}) {
    const status = element("div", {role:"status"});
    const reload = button("Check for new files", () => update(false), {icon:"arrows-clockwise", kind:"write"});
    const reread = button("Reload all details", () => update(true), {icon:"database", kind:"write"});
    const input = labeled("textarea", "Additional LoRA folders", {rows:3, placeholder:"D:\\Models\\LoRAs"});
    const message = element("small", {role:"alert"});
    const section = (title, name, kind, text, ...children) => panelSection(title, name, kind, element("p", {textContent:text}), ...children);
    const panel = element("section", {className:"pe-lora-view pe-lora-manage"},
        section("Refresh", "arrows-clockwise", "write", "Check for new files after adding or removing LoRAs. Reload all details after replacing files or changing the information beside them.",
            element("div", {className:"stack"}, reload, reread)),
        section("LoRA folders", "folder", "refine", "When two folders hold the same relative path, the first one listed wins.", status),
        section("Add folders", "folder-open", "direct", "Enter one absolute server path per line. Save the file as user/lora_paths.txt inside PromptEnvy and restart ComfyUI.",
            input, button("Download lora_paths.txt", download, {icon:"download-simple", kind:"direct"}), message));
    async function update(everything) {
        reload.disabled = reread.disabled = true;
        freshLoraIndex(api).catch(() => { /* refresh() reports it. */ });
        await Promise.all([read(), refresh(everything)]);
        reload.disabled = reread.disabled = false;
    }
    async function read() {
        status.textContent = "Checking registered folders…";
        try {
            const roots = await loraRoots(api);
            status.textContent = roots.length ? "" : "No registered LoRA folders.";
            status.append(...roots.map(({path, state}, i) => element("div", {textContent:(i+1) + ". " + path + " · " + state})));
        } catch { status.textContent = "Could not read LoRA folders. Restart ComfyUI and refresh."; }
    }
    function download() {
        const text = loraPathsFile(input.value);
        if (!text) {
            message.textContent = " Enter absolute paths without quotes.";
            return;
        }
        downloadBlob(new Blob([text], {type:"text/plain"}), "lora_paths.txt");
        message.textContent = " If the file already exists, append the new lines to it.";
    }
    return {panel, read};
}
