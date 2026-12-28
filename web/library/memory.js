import { button, element, field, iconButton, iconSelect, panelSection, setLabel, setOptions } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { memoryStore } from "./memory_store.js";
import { savedAt } from "../shared/save_notice.js";
import { createModal, loadUIStyles, openModal, showPrompt } from "../shared/ui.js";

export async function openMemory(api, node, drag, actions) {
    await loadUIStyles();
    const store = memoryStore(api, node, actions);

    const scope = field("select", "Memory scope", {onchange:() => {
        store.changeScope(scope.value);
        list.replaceChildren();
        render();
        run("list");
    }});
    setOptions(scope, [["Session", "session"], ["Project", "project"], ["Global", "global"]]);
    const project = field("input", "Project name", {maxLength:80, placeholder:"Project name", value:store.project});
    const hint = element("p");
    const list = field("select", "Memory entries", {size:5, onchange:() => {
        store.index = Number(list.value);
        render();
    }});
    const preview = field("textarea", "Memory preview", {readOnly:true});
    const use = button("Use entry", restore, {className:"pe-button-accept"});
    const toProject = button("Copy to project", () => copy("project"), {icon:"folder", kind:"refine"});
    const toGlobal = button("Copy to global", () => copy("global"), {icon:"globe-simple", kind:"keep"});
    const remove = iconButton("trash", "Delete", async event => {
        if (await showPrompt({title:"Delete memory entry", message:"Delete this entry from " + store.scope + "?",
            event, action:"Delete", danger:true})) run("delete", {id:store.selected.id});
    }, {kind:"remove"});
    const name = field("input", "Memory name", {maxLength:100, placeholder:"Entry name"});
    const snippet = field("textarea", "Temporary snippet", {
        placeholder:"Type a snippet or use selected template text", value:actions.selection,
    });
    const savePreview = button("Save preview", () => save("preview", actions.snapshot), {icon:"eye", kind:"write"});
    const status = element("p", {role:"status"});

    const panel = createModal("Memory", "pe-panel pe-memory", "Close Memory");
    // Windows saved before this panel had its own class keep their size and position.
    panel.dataset.layout = "PromptEnvy.pe-editor.pe-memory.layout.v1";
    panel.querySelector("header").prepend(icon("brain", "keep"));
    const row = (...controls) => element("div", {className:"pe-panel-row"}, ...controls);
    panel.append(
        row(iconSelect("archive", scope), project,
            button("Open project", () => run("list", {}, "project"), {icon:"folder-open", kind:"refine"})),
        hint,
        element("main", {className:"pe-panel-scroll"},
            panelSection("Saved entries", "archive", "keep", list, preview, row(use, toProject, toGlobal, remove)),
            panelSection("Save to current scope", "floppy-disk", "write", name, snippet,
                row(button("Save snippet", () => save("snippet", snippet.value), {icon:"text-t", kind:"write"}),
                    button("Save variables", () => save("variables", actions.variables), {icon:"brackets-curly", kind:"direct"}), savePreview))),
        status,
    );

    function render() {
        const item = store.selected, allowed = store.allowed;
        preview.value = !item ? "" : typeof item.value === "string" ? item.value : JSON.stringify(item.value, null, 2);
        setLabel(use, ...item?.kind === "variables" ? ["brackets-curly", "Restore variables"] :
            item?.kind === "preview" ? ["eye", "Restore preview"] : ["text-t", "Insert into " + actions.side]);
        use.disabled = !allowed.use;
        remove.disabled = !allowed.remove;
        toGlobal.disabled = !allowed.copyToGlobal;
        toProject.disabled = !allowed.copyToProject;
        savePreview.disabled = !allowed.savePreview;
        hint.textContent = store.scope === "session" ? "Until ComfyUI restarts · Includes the last 20 distinct wildcard picks." :
            store.scope === "global" ? "Available across workflows in this ComfyUI profile." :
            store.project ? "Saved in project “" + store.project + "” in this profile." : "Enter a project name and click Open project.";
    }

    async function run(action, data = {}, target = store.scope) {
        const destination = project.value.trim();
        status.textContent = store.problem(action, target, destination);
        if (status.textContent) {
            if (!destination) project.focus();
            return;
        }
        const focused = document.activeElement;
        panel.inert = true;
        try {
            const {items, response} = await store.request(action, data, target, destination);
            if (action === "add") savedAt(target === "session" ? "Kept in server memory until ComfyUI restarts." : response);
            if (!panel.open) return;
            store.accept(items, target, destination);
            scope.value = target;
            setOptions(list, items.length ? items.map((item, i) => [item.kind + " · " + item.name, i]) : [["No entries yet", ""]]);
            list.selectedIndex = 0;
            if (action === "add") status.textContent = "Saved to " + target + ".";
        } catch (error) {
            status.textContent = error.message;
        } finally {
            panel.inert = false;
            render();
            if (document.activeElement === document.body) focused.focus();
        }
    }

    function save(kind, value) {
        run("add", {kind, value, name:name.value});
    }

    function copy(target) {
        const {kind, value, name} = store.selected;
        run("add", {kind, value, name}, target);
    }

    function restore() {
        const {kind, value} = store.selected;
        const check = store.restoreCheck();
        if (check.problem) {
            status.textContent = check.problem;
            return;
        }
        if (check.confirm && !confirm(check.confirm)) return;
        panel.close();
        actions.restore(kind, value);
    }

    openModal(panel, drag);
    run("list");
}
