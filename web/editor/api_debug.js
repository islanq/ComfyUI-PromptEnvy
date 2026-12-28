import { button, element, field, iconSelect, setLabel, setOptions } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { lastResponse } from "./script_search.js";
import { createModal, loadUIStyles, openModal } from "../shared/ui.js";

function describe(result) {
    if (!result) return "No recent lookup. Resolve an unlocked Civitai expression first.";
    return [new Date(result.timestamp * 1000).toLocaleString(), result.status,
        result.cached == null ? "" : result.cached ? "Cache hit" : "Network",
        result.returned == null ? "" : result.eligible + " eligible unique prompts / " + result.returned + " returned",
    ].filter(Boolean).join(" · ");
}

// Only render text. A response may contain untrusted markup and prompt syntax.
export async function openApiDebug(api, enableDragging) {
    await loadUIStyles();
    let result;
    const view = field("select", "Response details", {onchange:render});
    setOptions(view, [["Selected image", ""], ["Response within rating", "all"]]);
    const refresh = button("Refresh", load, {icon:"arrows-clockwise", kind:"keep"});
    const copy = button("Copy JSON", async () => {
        try { await navigator.clipboard.writeText(output.value); setLabel(copy, "check-circle", "Copied"); }
        catch { output.select(); status.textContent = "Press Ctrl+C to copy the selected JSON."; }
        setTimeout(() => setLabel(copy, "copy", "Copy JSON"), 1500);
    }, {icon:"copy"});
    const status = element("div", {role:"status"});
    const output = field("textarea", "API response JSON", {readOnly:true, spellcheck:false});

    const dialog = createModal("Last Civitai response", "pe-api-debug", "Close Last Civitai response");
    dialog.dataset.layout = "PromptEnvy.pe-api-debug.layout.v1";
    dialog.querySelector("header").prepend(icon("bug", "refine"));
    dialog.append(element("div", {className:"pe-panel-row"}, iconSelect("eye", view), refresh, copy), status, output, element("small", {textContent:"Latest images search for this profile, key and rating. Records above your rating or without a recognized rating are omitted. Expires after 15 minutes. Refresh reads local debug data only."}));

    function render() {
        output.value = result ? JSON.stringify(view.value ? result : result.selected ?? result, null, 2) : "";
        copy.disabled = !output.value;
    }
    async function load() {
        refresh.disabled = true;
        status.textContent = "Reading response…";
        result = null;
        render();
        try {
            result = await lastResponse(api);
            status.textContent = describe(result);
            render();
        } catch (error) { status.textContent = error.message; }
        finally { refresh.disabled = false; }
    }
    openModal(dialog, enableDragging);
    load();
}
