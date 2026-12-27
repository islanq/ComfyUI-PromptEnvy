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
        notice.style.cssText = "position:fixed;inset:auto 16px 16px auto;margin:0;max-width:min(560px,85vw);padding:12px 16px;background:var(--pe-primary);color:var(--pe-primary-text);border:1px solid var(--pe-primary-border);border-radius:8px;overflow-wrap:anywhere;white-space:pre-line;pointer-events:none;font:14px/1.5 var(--pe-font);z-index:2147483647";
    }
    document.body.append(notice);
    notice.showPopover?.();
    // Screen readers announce text that changes while the notice is on the page.
    notice.textContent = typeof destination === "string" ? destination :
        "Saved to " + saveLocation(destination);
    clearTimeout(timer);
    timer = setTimeout(() => notice.remove(), 7000);
}

export function downloadFile(link) {
    link.click();
    savedAt("Check your browser’s downloads for " + link.download);
}

export function downloadJSON(data, filename, indent) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, indent)], {type:"application/json"}));
    link.download = filename;
    downloadFile(link);
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
