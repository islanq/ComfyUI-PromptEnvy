import { removeFaded } from "./fade.js";

// A manual popover stays visible above modal editors, even when a save closes one.
let notice, timer;
export function saveLocation(response) {
    return decodeURIComponent(response.headers?.get?.("X-PromptEnvy-Location") || "your ComfyUI user profile");
}

export function savedAt(destination) {
    if (typeof document === "undefined") return;
    if (!notice) {
        notice = document.createElement("div");
        notice.className = "pe-save-notice";
        notice.popover = "manual";
        notice.setAttribute("role", "status");
        notice.style.cssText = "position:fixed;inset:auto 16px 16px auto;margin:0;max-width:min(560px,85vw);padding:12px 16px;background:var(--pe-primary);color:var(--pe-primary-text);border:1px solid var(--pe-primary-border);border-radius:10px;overflow-wrap:anywhere;white-space:pre-line;pointer-events:none;font:14px/1.5 var(--pe-font);z-index:2147483647";
    }
    document.body.append(notice);
    notice.showPopover?.();
    // Screen readers announce text that changes while the notice is on the page.
    notice.textContent = typeof destination === "string" ? destination :
        "Saved to " + saveLocation(destination);
    clearTimeout(timer);
    timer = setTimeout(() => {
        notice.hidePopover?.();
        removeFaded(notice);
    }, 7000);
}

export function downloadFile(link) {
    link.click();
    savedAt("Check your browser’s downloads for " + link.download);
}

export function downloadBlob(blob, filename) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    downloadFile(link);
    // The browser reads the blob after the click, so free it only once a large download has had time to start.
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function downloadJSON(data, filename, indent) {
    downloadBlob(new Blob([JSON.stringify(data, null, indent)], {type:"application/json"}), filename);
}

// The name and text of the file just chosen in a file input, or undefined if there is none.
// Clears the input so the same file can be chosen again.
export async function readChosenFile(input) {
    const source = input.files[0];
    if (!source) return;
    input.value = "";
    if (source.size > 8 * 1024 * 1024) throw Error("Choose a file up to 8 MiB.");
    return {filename:source.name, content:new TextDecoder("utf-8", {fatal:true}).decode(await source.arrayBuffer())};
}
