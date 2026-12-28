import { button, element, field, searchBox } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { importedImages, importedImageUrl } from "./image_archive_store.js";
import { createModal, openModal } from "../shared/ui.js";

export function openImportGallery(parent, api, drag) {
    let page = 0, revision = 0, query = "";
    const search = field("input", "Search imported images", {type:"search", maxLength:256, placeholder:"Filename, hash, or metadata"});
    const form = element("form", {onsubmit:event => {
        event.preventDefault();
        query = search.value.trim();
        page = 0;
        load();
    }}, searchBox(search), button("Search", null, {type:"submit"}));
    const status = element("p", {role:"status"});
    const grid = element("section", {className:"pe-import-gallery-grid pe-panel-scroll"});
    const previous = button("Previous", () => { page--; load(); }, {icon:"arrow-left"});
    const next = button("Next", () => { page++; load(); }, {icon:"arrow-right"});

    const panel = createModal("Imported images", "pe-panel pe-panel-small pe-image-import pe-import-gallery");
    panel.dataset.layout = "PromptEnvy.pe-modal.pe-editor.pe-lists.pe-image-import.layout.v1";
    panel.querySelector("header").prepend(icon("images", "keep"));
    panel.append(form, status, grid, element("footer", {}, previous, next));
    panel.addEventListener("close", () => { revision++; });

    function card(item) {
        const href = importedImageUrl(api, item.digest);
        return element("a", {
            href, target:"_blank", rel:"noopener noreferrer",
            title:item.width + " × " + item.height + " · " + item.created + " · " + item.digest,
        }, element("img", {src:href, alt:item.name, loading:"lazy"}), element("span", {textContent:item.name}));
    }

    async function load() {
        const current = ++revision;
        previous.disabled = next.disabled = true;
        status.textContent = "Loading images…";
        try {
            const data = await importedImages(api, query, page);
            if (current !== revision) return;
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
