import { button, element, field as labeled, panelSection, setLabel } from "./components.js";
import { freshLoraIndex, loraPathsFile, loraRoots } from "./lora_store.js";
import { downloadBlob } from "./save_notice.js";

// Upkeep for the LoRA library. refresh(true) reads every file's details again. signal ends a scan with the window.
export function managePanel({api, request, refresh, signal}) {
    const status = element("div", {role:"status"});
    const reload = button("Check for new files", () => update(false), {icon:"arrows-clockwise", kind:"write"});
    const reread = button("Reload all details", () => update(true), {icon:"database", kind:"write"});
    const duplicates = button("Find duplicates", findDuplicates, {icon:"copy", kind:"keep"});
    const scanStatus = element("div", {role:"status"});
    const duplicateResults = element("pre", {hidden:true});
    const input = labeled("textarea", "Additional LoRA folders", {rows:3, placeholder:"D:\\Models\\LoRAs"});
    const message = element("small", {role:"alert"});
    const section = (title, name, kind, text, ...children) => panelSection(title, name, kind, element("p", {textContent:text}), ...children);
    const panel = element("section", {className:"pe-lora-view pe-lora-manage"},
        section("Refresh", "arrows-clockwise", "write", "Check for new files after adding or removing LoRAs. Reload all details after replacing files or changing the information beside them.",
            element("div", {className:"stack"}, reload, reread)),
        section("Duplicates", "copy", "keep", "Finds LoRAs that are exact copies of each other. The first scan reads every file, so it can take a while. Nothing is deleted.",
            duplicates, scanStatus, duplicateResults),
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
    async function findDuplicates() {
        duplicates.disabled = true;
        duplicateResults.hidden = true;
        const start = Date.now();
        function showProgress() {
            setLabel(duplicates, "timer", "Scanning…");
            scanStatus.textContent = "Scanning LoRA files · " + Math.floor((Date.now() - start) / 1000) + "s elapsed";
        }
        showProgress();
        const timer = setInterval(showProgress, 1000);
        try {
            let result = await request({action:"lora_duplicates"});
            while (result.state === "running" && !signal.aborted) {
                await new Promise(resolve => setTimeout(resolve, 1000));
                if (signal.aborted) return;
                result = await request({action:"lora_duplicates_status"});
            }
            if (signal.aborted) return;
            if (result.state !== "complete") throw Error(result.error || "The scan stopped. Try again.");
            const {duplicates:groups, indexed} = result;
            scanStatus.textContent = !indexed ? "Scan finished. No LoRA files could be indexed." :
                !groups.length ? "Scan finished. No byte-for-byte duplicates among " + indexed + " indexed LoRAs." :
                "Scan finished. Found " + groups.length + " duplicate groups across " + indexed + " indexed LoRAs.";
            duplicateResults.textContent = groups.map(group => group.join("\n")).join("\n\n");
            duplicateResults.hidden = !groups.length;
        } catch (error) {
            if (signal.aborted) return;
            scanStatus.textContent = "Duplicate scan failed. " + (error.message || String(error));
        } finally {
            clearInterval(timer);
            setLabel(duplicates, "copy", "Find duplicates");
            duplicates.disabled = false;
        }
    }
    return {panel, read};
}
