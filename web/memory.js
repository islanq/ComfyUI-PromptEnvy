import { button, element, field, setOptions } from "./components.js";
import { memoryStore } from "./memory_store.js";
import { savedAt } from "./save_notice.js";
import { createModal, loadUIStyles, openModal } from "./ui.js";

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
    const project = element("input", {maxLength:80, placeholder:"Project name", value:store.project});
    const hint = element("p");
    const list = field("select", "Memory entries", {onchange:() => {
        store.index = Number(list.value);
        render();
    }});
    const preview = field("textarea", "Memory preview", {readOnly:true});
    const use = button("Use entry", restore);
    const toProject = button("Copy to project", () => copy("project"));
    const toGlobal = button("Copy to global", () => copy("global"));
    const remove = button("Delete", () => {
        if (confirm("Delete this entry from " + store.scope + "?")) run("delete", {id:store.selected.id});
    });
    const name = field("input", "Memory name", {maxLength:100, placeholder:"Entry name"});
    const snippet = field("textarea", "Temporary snippet", {
        placeholder:"Type a snippet or use selected template text", value:actions.selection,
    });
    const savePreview = button("Save preview", () => save("preview", actions.snapshot));
    const status = element("p", {role:"status"});

    const panel = createModal("Memory", "pe-panel pe-memory", "Close Memory");
    // Windows saved before this panel had its own class keep their size and position.
    panel.dataset.layout = "PromptEnvy.pe-editor.pe-memory.layout.v1";
    panel.append(
        element("div", {}, scope, element("label", {}, "Project ", project),
            button("Open project", () => run("list", {}, "project"))),
        hint, list, preview,
        element("div", {}, use, " ", toProject, " ", toGlobal, " ", remove),
        element("strong", {textContent:"Save to current scope"}), name, snippet,
        element("footer", {}, button("Save snippet", () => save("snippet", snippet.value)),
            button("Save variables", () => save("variables", actions.variables)), savePreview),
        status,
    );

    function render() {
        const item = store.selected, allowed = store.allowed;
        preview.value = !item ? "" : typeof item.value === "string" ? item.value : JSON.stringify(item.value, null, 2);
        use.textContent = item?.kind === "variables" ? "Restore variables" :
            item?.kind === "preview" ? "Restore preview" : "Insert into " + actions.side;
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
        panel.inert = true;
        try {
            const {items, response} = await store.request(action, data, target, destination);
            if (action === "add") savedAt(target === "session" ? "Kept in server memory until ComfyUI restarts." : response);
            if (!panel.open) return;
            store.accept(items, target, destination);
            scope.value = target;
            setOptions(list, items.length ? items.map((item, i) => [item.kind + " · " + item.name, i]) : [["No entries yet", ""]]);
            if (action === "add") status.textContent = "Saved to " + target + ".";
        } catch (error) {
            status.textContent = error.message;
        } finally {
            panel.inert = false;
            render();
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
