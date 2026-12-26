import { button, element, field, setOptions } from "./components.js";
import { imageChoices, imageFields, metadataObject } from "./image_metadata.js";
import { openImportGallery } from "./import_gallery.js";
import { savedAt } from "./save_notice.js";
import { createModal, loadUIStyles, openModal } from "./ui.js";

const keys = ["positive", "negative"];
const jsonActions = ["Insert selection at cursor", "Replace prompt with selected text", "Append prompt with selected text"];

function targetSelect(value) {
    const select = field("select", "Target template");
    setOptions(select, [["Positive", "positive"], ["Negative", "negative"]]);
    select.value = value;
    return select;
}

async function archiveImage(api, file, fields, documents, choices) {
    const upload = new FormData();
    upload.append("image", file);
    upload.append("metadata", JSON.stringify({fields:Object.fromEntries(fields), documents, choices}));
    const response = await api.fetchApi("/promptenvy/image-archive", {method:"POST", body:upload});
    const result = await response.json();
    if (!response.ok) throw Error(result.error || "Image archive unavailable.");
    return response;
}

export function attachImageImport(editor, opener, templates, drag, api) {
    let side = "positive";
    for (const [key, field] of Object.entries(templates)) field.addEventListener("focus", () => { side = key; });
    opener.onclick = () => open();
    function acceptDrop(element, receive) {
        for (const type of ["dragover","drop"]) element.addEventListener(type, event => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.stopPropagation();
            if (type === "drop" && !opener.disabled) receive(event.dataTransfer.files[0]);
        });
    }
    acceptDrop(editor, open);

    async function open(file) {
        await loadUIStyles();
        if (!editor.open) return;
        if (editor.querySelector(".pe-image-import")) return;
        const picker = element("input", {
            type:"file", hidden:true, accept:"image/png,image/jpeg,image/webp,.jpg,.jpeg,.png,.webp",
            onchange:() => read(picker.files[0]),
        });
        const image = element("img", {hidden:true, alt:"Selected image"});
        const choose = button("Choose image", () => { picker.value = ""; picker.click(); });
        const status = element("p", {role:"status", textContent:"Imported images are cataloged in your ComfyUI profile."});
        const select = field("select", "Prompt source", {hidden:true, onchange:showChoice});
        const checks = {}, areas = {};
        for (const key of keys) {
            checks[key] = element("input", {type:"checkbox", disabled:true, onchange:updateApply});
            areas[key] = field("textarea", "Imported " + key, {readOnly:true});
        }
        const apply = button("Apply to templates", () => {
            if (opener.disabled) return;
            for (const key of keys) if (checks[key].checked) commit(templates[key], areas[key].value);
            panel.close();
        }, {className:"pe-button-primary", disabled:true});
        const json = field("textarea", "Embedded workflow JSON", {readOnly:true, spellcheck:false});
        const target = targetSelect(side);
        const details = element("details", {hidden:true}, element("summary", {textContent:"Embedded workflow · JSON"}),
            button("Pop out JSON", popOut), json, ...jsonControls(json, target));
        details.dataset.workflow = "";
        let url, revision = 0, choices = [];

        const panel = createModal("Import image prompts", "pe-panel pe-panel-small pe-image-import");
        panel.dataset.layout = "PromptEnvy.pe-modal.pe-editor.pe-lists.pe-image-import.layout.v1";
        panel.querySelector(".pe-button-close").before(button("Gallery", () => openImportGallery(panel, api, drag)));
        panel.append(
            element("div", {className:"drop"}, image, choose, " ", picker, " or drop a PNG, JPEG or WebP here"),
            status, select,
            ...keys.map(key => element("details", {open:true},
                element("summary", {textContent:key === "positive" ? "Positive template" : "Negative template"}),
                element("label", {}, checks[key], " Apply " + key), areas[key])),
            element("footer", {}, apply), details,
        );
        panel.addEventListener("close", () => { revision++; if (url) URL.revokeObjectURL(url); });
        acceptDrop(panel, read);
        openModal(panel, drag, editor);

        function commit(field, value, start = 0, end = field.value.length) {
            field.closest("details").open = true;
            field.setRangeText(value, start, end, "end");
            field.dispatchEvent(new Event("input", {bubbles:true}));
        }

        function jsonControls(json, target, popup) {
            const actions = jsonActions.map((label, i) => button(label, () => {
                const selected = json.value.slice(json.selectionStart,json.selectionEnd);
                if (!selected || opener.disabled) { json.focus(); return; }
                const field = templates[target.value];
                if (i === 0) commit(field,selected,field.selectionStart,field.selectionEnd);
                if (i === 1) commit(field,selected);
                if (i === 2) commit(field, (field.value && !/\s$/.test(field.value) ? " " : "") + selected,field.value.length);
                popup?.close();
                panel.close();
                field.focus();
            }));
            return [element("nav", {}, "Target ", target, element("small", {textContent:"Select text in the JSON above."})),
                element("nav", {}, ...actions)];
        }

        function popOut() {
            const popup = createModal("Embedded workflow · JSON", "pe-panel pe-image-json");
            popup.dataset.layout = "PromptEnvy.pe-modal.pe-editor.pe-stash.pe-image-json.layout.v1";
            const text = field("textarea", "Embedded workflow JSON", {readOnly:true, spellcheck:false, value:json.value});
            popup.append(text, ...jsonControls(text, targetSelect(target.value), popup));
            openModal(popup, drag, panel);
            text.focus();
            text.setSelectionRange(json.selectionStart, json.selectionEnd);
        }

        function updateApply() {
            apply.disabled = !keys.some(key => checks[key].checked);
        }

        function showChoice() {
            for (const key of keys) {
                const value = choices[select.value][key];
                areas[key].value = value ?? "";
                checks[key].disabled = value == null;
                checks[key].checked = !!value;
            }
            updateApply();
        }

        async function read(file) {
            if (!file) return;
            const current = ++revision;
            if (url) URL.revokeObjectURL(url);
            image.hidden = select.hidden = details.hidden = apply.disabled = true;
            details.open = false;
            select.replaceChildren();
            for (const key of keys) {
                checks[key].checked = false;
                checks[key].disabled = true;
                areas[key].value = "";
            }
            json.value = "";
            status.textContent = "Reading metadata…";
            try {
                const fields = await imageFields(file);
                if (revision !== current) return;
                url = URL.createObjectURL(file);
                image.src = url;
                image.hidden = false;
                const documents = {};
                for (const key of ["workflow", "prompt"]) {
                    const data = metadataObject(fields.get(key));
                    if (data) documents[key] = data;
                }
                if (Object.keys(documents).length) {
                    json.value = JSON.stringify(documents.prompt && documents.workflow ? documents :
                        documents.workflow ?? documents.prompt,null,2);
                    details.hidden = false;
                }
                choices = imageChoices(fields);
                archive(file, fields, documents, choices, current);
                if (!choices.length) {
                    status.textContent = details.hidden ? "No supported prompt metadata found. Try the original image." :
                        "No recognized prompts. Expand Embedded workflow to select text.";
                    return;
                }
                status.textContent = file.name + " · Only checked templates will be replaced. Seeds stay unchanged.";
                setOptions(select, choices.map((item, i) => [item.label, i]));
                select.hidden = false;
                showChoice();
            } catch (error) {
                if (current === revision) status.textContent = error instanceof RangeError ? "Incomplete image metadata." : error.message;
            }
        }

        async function archive(file, fields, documents, choices, current) {
            try {
                const response = await archiveImage(api, file, fields, documents, choices);
                if (current === revision) savedAt(response);
            } catch (error) {
                if (current === revision) status.textContent += " Archive save failed. " + error.message;
            }
        }
        if (file) read(file);
    }
}
