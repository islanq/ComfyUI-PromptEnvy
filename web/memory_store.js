// Memory entries and their rules. Keep DOM code in memory.js so this also runs in Node tests.
import { envyWarn } from "./console.js";

async function memoryRequest(api, data) {
    const response = await api.fetchApi("/promptenvy/memory", {
        method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || "Memory unavailable");
    return {items:result.items, response};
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

export function memoryStore(api, node, {enabled, snapshot}) {
    return {
        scope: "session",
        project: node.properties.promptEnvyProject || "",
        items: [],
        index: 0,
        get selected() { return this.items[this.index]; },
        get allowed() {
            const item = !!this.selected;
            return {
                use: item, remove: item, savePreview: !!snapshot,
                copyToProject: item && this.scope !== "project",
                copyToGlobal: item && this.scope !== "global",
            };
        },
        changeScope(scope) {
            this.scope = scope;
            this.items = [];
            this.index = 0;
        },
        // Why a request can't be sent yet, or an empty string.
        problem(action, target, project) {
            if (target !== "project") return "";
            if (!project) return "Enter a project name first.";
            if (action !== "list" && this.scope === "project" && project !== this.project)
                return "Click Open project before editing a different project.";
            return "";
        },
        request(action, data, target, project) {
            return memoryRequest(api, {scope:target, project:target === "project" ? project : "", action, ...data});
        },
        accept(items, target, project) {
            if (target === "project" && this.project !== project) {
                node.graph?.beforeChange?.();
                node.properties.promptEnvyProject = this.project = project;
                node.graph?.afterChange?.();
                node.setDirtyCanvas(true, true);
            }
            this.scope = target;
            this.items = items;
            this.index = 0;
        },
        // What stands between the selected entry and restoring it.
        restoreCheck() {
            const {kind} = this.selected;
            if (kind === "variables") return enabled ? {confirm:"Replace the current Director variables and locks?"} :
                {problem:"Enable Director broadcast first."};
            if (kind === "preview") return {confirm:"Replace both draft templates, preview text and prompt seed?"};
            return {};
        },
    };
}
