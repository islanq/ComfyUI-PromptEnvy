// Import image prompts: read the prompts saved in an image and copy them into the templates.
import { button, element, field, iconSelect, setOptions } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { archiveImage, imageDocuments } from "./image_archive_store.js";
import { imageChoices, imageFields } from "./image_metadata.js";
import { openImportGallery } from "./import_gallery.js";
import { savedAt } from "../shared/save_notice.js";
import { createModal, loadUIStyles, openModal } from "../shared/ui.js";

const keys = ["positive", "negative"];
const sideIcons = {positive:["plus-circle", "write"], negative:["minus-circle", "remove"]};
const jsonActions = [["Insert selection at cursor", "text-t", "write"], ["Replace prompt with selected text", "swap", "refine"], ["Append prompt with selected text", "text-indent", "keep"]];
const accepted = "image/png,image/jpeg,image/webp,.jpg,.jpeg,.png,.webp";

// The opener is disabled while the templates can't be changed.
export function attachImageImport(editor, opener, templates, drag, api) {
    let side = "positive";
    for (const [key, field] of Object.entries(templates)) field.addEventListener("focus", () => { side = key; });
    const open = async file => {
        await loadUIStyles();
        if (!editor.open || editor.querySelector(".pe-image-import")) return;
        const read = openImport({editor, opener, templates, drag, api}, side);
        if (file) read(file);
    };
    opener.onclick = () => open();
    acceptDrop(editor, opener, open);
}

// Receive an image file dropped anywhere on an element.
function acceptDrop(target, opener, receive) {
    for (const type of ["dragover","drop"]) target.addEventListener(type, event => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.stopPropagation();
        if (type === "drop" && !opener.disabled) receive(event.dataTransfer.files[0]);
    });
}

// Put text into a template, as if it had been typed.
function commit(field, value, start = 0, end = field.value.length) {
    field.closest("details").open = true;
    field.setRangeText(value, start, end, "end");
    field.dispatchEvent(new Event("input", {bubbles:true}));
}

// Open the window. Returns a function that reads a file into it.
function openImport(context, side) {
    const {api, drag, editor, opener} = context;
    const panel = createModal("Import image prompts", "pe-panel pe-panel-small pe-image-import");
    panel.dataset.layout = "PromptEnvy.pe-modal.pe-editor.pe-lists.pe-image-import.layout.v1";
    panel.querySelector(".pe-button-close").before(button("Gallery", () => openImportGallery(panel, api, drag), {icon:"images", kind:"keep"}));
    panel.querySelector("header").prepend(icon("image", "keep"));

    const picker = element("input", {type:"file", hidden:true, accept:accepted, onchange:() => read(picker.files[0])});
    const image = element("img", {hidden:true, alt:"Selected image"});
    const choose = button("Choose image", () => { picker.value = ""; picker.click(); }, {icon:"image", kind:"keep"});
    const status = element("p", {role:"status", textContent:"Imported images are cataloged in your ComfyUI profile."});
    const prompts = promptCards(context, panel);
    const workflow = workflowDetails(context, panel, side);
    panel.append(
        element("main", {className:"pe-panel-scroll"},
            element("div", {className:"drop"}, image, choose, picker, "or drop a PNG, JPEG or WebP here"),
            status, prompts.source, prompts.cards, workflow.view),
        element("footer", {}, prompts.apply),
    );

    // The revision tells whether another image was opened, or the window closed, while one was being read.
    let url, revision = 0;
    panel.addEventListener("close", () => { revision++; if (url) URL.revokeObjectURL(url); });
    acceptDrop(panel, opener, read);
    openModal(panel, drag, editor);

    async function read(file) {
        if (!file) return;
        const current = ++revision;
        if (url) URL.revokeObjectURL(url);
        image.hidden = true;
        prompts.show([]);
        workflow.show({});
        status.textContent = "Reading metadata…";
        try {
            const fields = await imageFields(file);
            if (revision !== current) return;
            url = URL.createObjectURL(file);
            image.src = url;
            image.hidden = false;
            const documents = imageDocuments(fields);
            workflow.show(documents);
            const choices = imageChoices(fields);
            archive(file, fields, documents, choices, current);
            prompts.show(choices);
            status.textContent = choices.length ? file.name + " · Only checked templates will be replaced. Seeds stay unchanged." :
                workflow.view.hidden ? "No supported prompt metadata found. Try the original image." :
                "No recognized prompts. Expand Embedded workflow to select text.";
        } catch (error) {
            if (current === revision) status.textContent = error instanceof RangeError ? "Incomplete image metadata." : error.message;
        }
    }

    // Keep a copy in the gallery. The prompts can be used even if this fails.
    async function archive(file, fields, documents, choices, current) {
        try {
            const response = await archiveImage(api, file, fields, documents, choices);
            if (current === revision) savedAt(response);
        } catch (error) {
            if (current === revision) status.textContent += " Archive save failed. " + error.message;
        }
    }
    return read;
}

// The prompts found in the image, with a checkbox for each side and a list when there are several versions.
function promptCards({opener, templates}, panel) {
    let choices = [];
    const select = field("select", "Prompt source", {onchange:() => fill(choices[select.value])});
    const source = iconSelect("stack", select);
    const checks = {}, areas = {};
    for (const key of keys) {
        checks[key] = element("input", {type:"checkbox", onchange:updateApply});
        areas[key] = field("textarea", "Imported " + key, {readOnly:true});
    }
    const cards = element("div", {className:"pe-panel-cards"}, ...keys.map(key => element("section", {},
        element("label", {}, checks[key], icon(...sideIcons[key]), "Apply " + key), areas[key])));
    const apply = button("Apply to templates", () => {
        if (opener.disabled) return;
        for (const key of keys) if (checks[key].checked) commit(templates[key], areas[key].value);
        panel.close();
    }, {icon:"check-circle", className:"pe-button-accept"});

    function updateApply() {
        apply.disabled = !keys.some(key => checks[key].checked);
    }
    function fill(choice) {
        for (const key of keys) {
            const value = choice?.[key];
            areas[key].value = value ?? "";
            checks[key].disabled = value == null;
            checks[key].checked = !!value;
        }
        updateApply();
    }
    function show(found) {
        choices = found;
        setOptions(select, choices.map((item, i) => [item.label, i]));
        source.hidden = !choices.length;
        fill(choices[0]);
    }
    show([]);
    return {apply, cards, show, source};
}

// The image's workflow as text, to copy prompts that weren't recognized.
function workflowDetails(context, panel, side) {
    const json = field("textarea", "Embedded workflow JSON", {readOnly:true, spellcheck:false});
    const target = targetSelect(side);
    const view = element("details", {hidden:true}, element("summary", {}, icon("brackets-curly", "direct"), "Embedded workflow · JSON"),
        button("Pop out JSON", popOut, {icon:"corners-out", kind:"direct"}), json, ...jsonControls(context, json, target, [panel]));
    view.dataset.workflow = "";

    function popOut() {
        const popup = createModal("Embedded workflow · JSON", "pe-panel pe-image-json");
        popup.dataset.layout = "PromptEnvy.pe-modal.pe-editor.pe-stash.pe-image-json.layout.v1";
        popup.querySelector("header").prepend(icon("brackets-curly", "direct"));
        const text = field("textarea", "Embedded workflow JSON", {readOnly:true, spellcheck:false, value:json.value});
        popup.append(text, ...jsonControls(context, text, targetSelect(target.value), [popup, panel]));
        openModal(popup, context.drag, panel);
        text.focus();
        text.setSelectionRange(json.selectionStart, json.selectionEnd);
    }
    return {view, show({prompt, workflow}) {
        const found = prompt && workflow ? {workflow, prompt} : workflow ?? prompt;
        json.value = found ? JSON.stringify(found, null, 2) : "";
        view.hidden = !found;
        view.open = false;
    }};
}

// Buttons that copy the selected JSON text into a template, then close these windows.
function jsonControls({opener, templates}, json, target, windows) {
    const actions = jsonActions.map(([label, name, kind], i) => button(label, () => {
        const selected = json.value.slice(json.selectionStart, json.selectionEnd);
        if (!selected || opener.disabled) { json.focus(); return; }
        const field = templates[target.value];
        if (i === 0) commit(field, selected, field.selectionStart, field.selectionEnd);
        if (i === 1) commit(field, selected);
        if (i === 2) commit(field, (field.value && !/\s$/.test(field.value) ? " " : "") + selected, field.value.length);
        for (const dialog of windows) dialog.close();
        field.focus();
    }, {icon:name, kind}));
    return [element("nav", {}, "Target ", iconSelect("text-align-left", target), element("small", {textContent:"Select text in the JSON above."})),
        element("nav", {}, ...actions)];
}

function targetSelect(value) {
    const select = field("select", "Target template");
    setOptions(select, [["Positive", "positive"], ["Negative", "negative"]]);
    select.value = value;
    return select;
}
