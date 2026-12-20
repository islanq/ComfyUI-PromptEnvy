import { savedAt } from "./save_notice.js";
import { envyWarn } from "./console.js";
async function memoryRequest(api, data) {
    const response = await api.fetchApi("/promptenvy/memory", {
        method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || "Memory unavailable");
    if (data.action === "add") savedAt(data.scope === "session" ?
        "Kept in server memory until ComfyUI restarts." : response);
    return result;
}

export function rememberPicks(api, picks) {
    if (!picks) return;
    const rows = [];
    for (const side of ["positive", "negative"]) {
        for (const [key, value] of picks[side] || []) {
            if (value.trim()) rows.push({name: ("__" + key + "__").slice(0,100), value});
        }
    }
    if (rows.length) memoryRequest(api, {scope:"session", action:"recent", picks:rows})
        .catch(error => envyWarn("recent picks", error));
}

export function openMemory(api, node, drag, actions) {
    const panel = document.createElement("dialog");
    panel.className = "pe-editor pe-memory";
    panel.innerHTML = `<header><strong>Memory</strong><button>Done</button></header>
        <div><select aria-label="Memory scope"><option value="session">Session</option>
        <option value="project">Project</option><option value="global">Global</option></select>
        <label>Project <input maxlength="80" placeholder="Project name"></label>
        <button>Open project</button></div>
        <p></p>
        <select aria-label="Memory entries"></select>
        <textarea readonly aria-label="Memory preview"></textarea>
        <div><button>Use entry</button> <button>Copy to project</button>
        <button>Copy to global</button> <button>Delete</button></div>
        <strong>Save to current scope</strong>
        <input aria-label="Memory name" maxlength="100" placeholder="Entry name">
        <textarea aria-label="Temporary snippet" placeholder="Type a snippet or use selected template text"></textarea>
        <footer><button>Save snippet</button><button>Save variables</button><button>Save preview</button></footer>
        <p role="status"></p>`;
    const [scope, list] = panel.querySelectorAll("select");
    const [project, name] = panel.querySelectorAll("input");
    const [preview, snippet] = panel.querySelectorAll("textarea");
    const [hint, status] = panel.querySelectorAll("p");
    const [done, open, use, toProject, global, remove, saveText, saveVars, savePreview] = panel.querySelectorAll("button");
    let current = node.properties.promptEnvyProject || "";
    project.value = current;
    snippet.value = actions.selection;
    let items = [];
    const selected = () => items[Number(list.value)];
    function render() {
        const item = selected();
        preview.value = !item ? "" : typeof item.value === "string" ? item.value : JSON.stringify(item.value, null, 2);
        use.textContent = item?.kind === "variables" ? "Restore variables" :
            item?.kind === "preview" ? "Restore preview" : "Insert into " + actions.side;
        use.disabled = remove.disabled = !item;
        global.disabled = !item || scope.value === "global";
        toProject.disabled = !item || scope.value === "project";
        savePreview.disabled = !actions.snapshot;
        hint.textContent = scope.value === "session" ? "Until ComfyUI restarts · Includes the last 20 distinct wildcard picks." :
            scope.value === "global" ? "Available across workflows in this ComfyUI profile." :
            current ? "Saved in project “" + current + "” in this profile." : "Enter a project name and click Open project.";
    }
    async function run(action, data = {}, target = scope.value) {
        const destination = target === "project" ? project.value.trim() : "";
        status.textContent = "";
        if (target === "project" && !destination) {
            status.textContent = "Enter a project name first.";
            project.focus();
            return;
        }
        if (target === "project" && action !== "list" && scope.value === "project" && destination !== current) {
            status.textContent = "Click Open project before editing a different project.";
            return;
        }
        panel.inert = true;
        try {
            const result = await memoryRequest(api, {scope:target, project:destination, action, ...data});
            if (!panel.open) return;
            if (target === "project" && current !== destination) {
                node.graph?.beforeChange?.();
                node.properties.promptEnvyProject = current = destination;
                node.graph?.afterChange?.();
                node.setDirtyCanvas(true, true);
            }
            scope.value = target;
            items = result.items;
            list.replaceChildren(...items.map((item,i) => new Option(item.kind + " · " + item.name, i)));
            if (!items.length) list.add(new Option("No entries yet", ""));
            if (action === "add") status.textContent = "Saved to " + target + ".";
        } catch (error) {
            status.textContent = error.message;
        } finally {
            panel.inert = false;
            render();
        }
    }
    scope.onchange = () => {
        items = [];
        list.replaceChildren();
        render();
        run("list");
    };
    open.onclick = () => run("list", {}, "project");
    list.onchange = render;
    const save = (kind, value) => run("add", {kind, value, name:name.value});
    saveText.onclick = () => save("snippet", snippet.value);
    saveVars.onclick = () => save("variables", actions.variables);
    savePreview.onclick = () => save("preview", actions.snapshot);
    const copy = target => {
        const {kind, value, name} = selected();
        run("add", {kind, value, name}, target);
    };
    toProject.onclick = () => copy("project");
    global.onclick = () => copy("global");
    remove.onclick = () => {
        if (confirm("Delete this entry from " + scope.value + "?")) run("delete", {id:selected().id});
    };
    use.onclick = () => {
        const {kind, value} = selected();
        if (kind === "variables" && !actions.enabled) {
            status.textContent = "Enable Director broadcast first.";
            return;
        }
        if (kind === "variables" && !confirm("Replace the current Director variables and locks?")) return;
        if (kind === "preview" && !confirm("Replace both draft templates, preview text and prompt seed?")) return;
        panel.close();
        actions.restore(kind, value);
    };
    done.onclick = () => panel.close();
    panel.onclose = () => panel.remove();
    document.body.append(panel);
    panel.showModal();
    drag(panel);
    run("list");
}
