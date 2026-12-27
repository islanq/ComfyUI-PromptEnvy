import { button, element, field as labeled } from "./components.js";
import { freshLoraIndex } from "./lora_store.js";
import { downloadFile } from "./save_notice.js";

// Upkeep for the LoRA library. refresh(true) reads every file's details again. signal ends a scan with the window.
export function managePanel({api, request, refresh, signal}) {
    const status = element("div", {role:"status"});
    const reload = button("Check for new files", () => update(false));
    const reread = button("Reload all details", () => update(true));
    const duplicates = button("Find duplicates", findDuplicates);
    const scanStatus = element("div", {role:"status"});
    const duplicateResults = element("pre", {hidden:true});
    const input = labeled("textarea", "Additional LoRA folders", {rows:3, placeholder:"D:\\Models\\LoRAs"});
    const message = element("small", {role:"alert"});
    const section = (title, text, ...children) => element("section", {}, element("b", {textContent:title}), element("p", {textContent:text}), ...children);
    const panel = element("section", {className:"pe-lora-view pe-lora-manage"},
        section("Refresh", "Check for new files after adding or removing LoRAs. Reload all details after replacing files or changing the information beside them.",
            element("div", {className:"stack"}, reload, reread)),
        section("Duplicates", "Finds LoRAs that are exact copies of each other. The first scan reads every file, so it can take a while. Nothing is deleted.",
            duplicates, scanStatus, duplicateResults),
        section("LoRA folders", "When two folders hold the same relative path, the first one listed wins.", status),
        section("Add folders", "Enter one absolute server path per line. Save the file as user/lora_paths.txt inside PromptEnvy and restart ComfyUI.",
            input, button("Download lora_paths.txt", download), message));
    async function update(everything) {
        reload.disabled = reread.disabled = true;
        freshLoraIndex(api).catch(() => { /* refresh() reports it. */ });
        await Promise.all([read(), refresh(everything)]);
        reload.disabled = reread.disabled = false;
    }
    async function read() {
        status.textContent = "Checking registered folders…";
        try {
            const response = await api.fetchApi("/promptenvy/lora-roots", {cache:"no-store"});
            if (!response.ok) throw new Error();
            const roots = await response.json();
            status.textContent = roots.length ? "" : "No registered LoRA folders.";
            status.append(...roots.map(({path, state}, i) => element("div", {textContent:(i+1) + ". " + path + " · " + state})));
        } catch { status.textContent = "Could not read LoRA folders. Restart ComfyUI and refresh."; }
    }
    function download() {
        const lines = [...new Set(input.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean))];
        if (!lines.length || lines.some(line => !/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(line))) {
            message.textContent = " Enter absolute paths without quotes.";
            return;
        }
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], {type:"text/plain"}));
        link.download = "lora_paths.txt";
        downloadFile(link);
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        message.textContent = " If the file already exists, append the new lines to it.";
    }
    async function findDuplicates() {
        duplicates.disabled = true;
        duplicateResults.hidden = true;
        const start = Date.now();
        function showProgress() {
            duplicates.textContent = "Scanning…";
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
            duplicates.textContent = "Find duplicates";
            duplicates.disabled = false;
        }
    }
    return {panel, read};
}
