import {styleClose} from "./ui.js";

// Only render text. A response may contain untrusted markup and prompt syntax.
export function openApiDebug(api, enableDragging) {
    const dialog = document.createElement("dialog");
    dialog.className = "pe-api-debug";
    dialog.innerHTML = `<style>
    .pe-api-debug[open] {display:flex;flex-direction:column;gap:12px;resize:both;overflow:auto;
        width:min(800px,92vw);height:min(660px,86vh);max-width:96vw;max-height:94vh;
        background:var(--comfy-menu-bg,#18191b);color:var(--input-text,#eee);
        border:1px solid #8886;border-radius:12px;padding:16px;box-sizing:border-box}
    .pe-api-debug header {display:flex;align-items:center;gap:8px;cursor:grab;flex-wrap:wrap}
    .pe-api-debug strong {margin-right:auto}
    .pe-api-debug :is(button,select,textarea) {background:var(--comfy-input-bg,#101112);
        border:1px solid #8886;border-radius:6px;color:inherit;padding:8px}
    .pe-api-debug textarea {flex:1;resize:none;font:13px/1.5 monospace}
    </style>
    <header><strong>Last Civitai response</strong>
    <select aria-label="Response details"><option>Selected image</option><option>Response within rating</option></select>
    <button>Refresh</button><button>Copy JSON</button><button>Close</button></header>
    <div role="status"></div><textarea readonly spellcheck="false" aria-label="API response JSON"></textarea>
    <small>Latest images search for this profile, key and rating. Records above your rating or without a recognized rating are omitted. Expires after 15 minutes. Refresh reads local debug data only.</small>`;
    const [refresh, copy, close] = dialog.querySelectorAll("button");
    styleClose(close, "Close Last Civitai response");
    const view = dialog.querySelector("select"), output = dialog.querySelector("textarea");
    const status = dialog.querySelector("[role=status]");
    let result;
    function render() {
        output.value = result ? JSON.stringify(view.selectedIndex ? result : result.selected ?? result, null, 2) : "";
        copy.disabled = !output.value;
    }
    refresh.onclick = async () => {
        refresh.disabled = true;
        status.textContent = "Reading response…";
        result = null;
        render();
        try {
            const response = await api.fetchApi("/promptenvy/api-debug", {method:"POST", cache:"no-store"});
            if (!response.ok) throw Error("Cannot read response. Check the ComfyUI server version.");
            result = await response.json();
            status.textContent = result ? [new Date(result.timestamp * 1000).toLocaleString(), result.status,
                result.cached == null ? "" : result.cached ? "Cache hit" : "Network",
                result.returned == null ? "" : result.eligible + " eligible unique prompts / " + result.returned + " returned"
            ].filter(Boolean).join(" · ") : "No recent lookup. Resolve an unlocked Civitai expression first.";
            render();
        } catch (error) { status.textContent = error.message; }
        finally { refresh.disabled = false; }
    };
    view.onchange = render;
    copy.onclick = async () => {
        try { await navigator.clipboard.writeText(output.value); copy.textContent = "Copied"; }
        catch { output.select(); status.textContent = "Press Ctrl+C to copy the selected JSON."; }
        setTimeout(() => copy.textContent = "Copy JSON", 1500);
    };
    close.onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    enableDragging(dialog);
    refresh.onclick();
}
