import { button, element, field } from "./components.js";
import { createModal, openModal } from "./ui.js";

export function openImportGallery(parent, api, drag) {
    let page = 0, revision = 0, query = "";
    const search = field("input", "Search imported images", {type:"search", maxLength:256, placeholder:"Filename, hash, or metadata"});
    const form = element("form", {onsubmit:event => {
        event.preventDefault();
        query = search.value.trim();
        page = 0;
        load();
    }}, search, " ", element("button", {textContent:"Search"}));
    const status = element("p", {role:"status"});
    const grid = element("section", {className:"pe-import-gallery-grid"});
    const previous = button("Previous", () => { page--; load(); });
    const next = button("Next", () => { page++; load(); });

    const panel = createModal("Imported images", "pe-panel pe-panel-small pe-image-import");
    panel.dataset.layout = "PromptEnvy.pe-modal.pe-editor.pe-lists.pe-image-import.layout.v1";
    panel.append(form, status, grid, element("nav", {}, previous, next));
    panel.addEventListener("close", () => { revision++; });

    function card(item) {
        const href = api.apiURL("/promptenvy/image-archive?" + new URLSearchParams({digest:item.digest}));
        return element("a", {
            href, target:"_blank", rel:"noopener noreferrer",
            title:item.width + " × " + item.height + " · " + item.created + " · " + item.digest,
        }, element("img", {src:href, alt:item.name, loading:"lazy"}), item.name);
    }

    async function load() {
        const current = ++revision;
        previous.disabled = next.disabled = true;
        status.textContent = "Loading images…";
        try {
            const response = await api.fetchApi("/promptenvy/image-archive?" + new URLSearchParams({q:query,page}));
            const data = await response.json();
            if (current !== revision) return;
            if (!response.ok) throw Error(data.error || "Could not load images.");
            grid.replaceChildren(...data.items.map(card));
            status.textContent = data.items.length ? "Page " + (page + 1) : "No matching imported images.";
            previous.disabled = !page;
            next.disabled = !data.more;
        } catch (error) {
            if (current === revision) {
                status.textContent = error.message;
                previous.disabled = !page;
            }
        }
    }
    openModal(panel, drag, parent);
    load();
}
