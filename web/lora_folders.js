import { button, element, field as labeled } from "./components.js";
import { freshLoraIndex } from "./lora_store.js";
import { downloadFile } from "./save_notice.js";

export function folderPanel(api, refresh) {
    let loaded = false;
    const status = element("div", {role:"status"});
    const reload = button("Refresh folders and search", () => { freshLoraIndex(api).catch(() => {}); read(); refresh(); });
    const input = labeled("textarea", "Additional LoRA folders", {rows:3, placeholder:"D:\\Models\\LoRAs"});
    const message = element("small", {role:"alert"});
    const panel = element("details", {className:"pe-lora-folders"},
        element("summary", {textContent:"LoRA folders"}), status, reload,
        element("p", {textContent:"First matching relative path wins. To add folders, enter one absolute server path per line. Save the file as user/lora_paths.txt inside PromptEnvy and restart ComfyUI."}),
        input, button("Download lora_paths.txt", download), message);
    panel.addEventListener("toggle", () => { if (panel.open && !loaded) read(); });
    async function read() {
        status.textContent = "Checking registered folders…";
        reload.disabled = true;
        try {
            const response = await api.fetchApi("/promptenvy/lora-roots", {cache:"no-store"});
            if (!response.ok) throw new Error();
            const roots = await response.json();
            status.textContent = roots.length ? "" : "No registered LoRA folders.";
            status.append(...roots.map(({path, state}, i) => element("div", {textContent:(i+1) + ". " + path + " · " + state})));
            loaded = true;
        } catch { status.textContent = "Could not read LoRA folders. Restart ComfyUI and refresh."; }
        finally { reload.disabled = false; }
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
    return panel;
}
