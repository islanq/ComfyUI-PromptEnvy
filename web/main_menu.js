import { rebootServer } from "./reboot_store.js";
import { wildcardChanges } from "./editor/wildcard_store.js";

export function mainMenu(app, api, openEditor) {
    function notify(detail, severity = "info") {
        if (app.extensionManager?.toast?.add) {
            app.extensionManager.toast.add({severity, summary: "PromptEnvy", detail, life: 5000});
        } else window.alert(detail);
    }

    async function reboot() {
        if (!window.confirm("Reboot ComfyUI for everyone on this server? Running and queued jobs may be lost. Save your workflow first.")) return;
        notify(...await rebootServer(api, window.location.hostname));
    }

    async function refresh() {
        try {
            const panels = [...document.querySelectorAll(".pe-wildcards[open]")];
            const states = await Promise.all((panels.length ? panels : [null]).map(async panel => {
                const name = panel?.querySelector("select").value || "";
                const state = await wildcardChanges(api, {name});
                if (!Array.isArray(state.names)) throw Error();
                return {panel, name, state};
            }));
            const names = states[0].state.names;
            for (const field of document.querySelectorAll("textarea")) {
                field.dispatchEvent(new CustomEvent("pe-wildcards", {detail: names}));
            }
            for (const {panel, name, state} of states) {
                if (panel?.open) panel.syncFiles?.(state.names, name, state.revision);
            }
            notify(`Refreshed ${names.length} wildcard lists. Resolve again to update previews.`, "success");
        } catch {
            notify("Could not refresh wildcards. Check the ComfyUI console.", "error");
        }
    }

    function preview() {
        const canvas = app.canvas;
        const eligible = node => node?.comfyClass === "PromptEnvy";
        const selected = Object.values(canvas?.selected_nodes ?? {}).filter(eligible);
        const candidates = selected.length ? selected : ((canvas?.graph ?? app.graph)?._nodes ?? []).filter(eligible);
        if (candidates.length !== 1) return notify("Select one PromptEnvy node to open Resolve & Preview.");
        openEditor(candidates[0]);
    }

    const resolve = "PromptEnvy.ResolvePreview";
    const file = "PromptEnvy.Reboot";
    const edit = "PromptEnvy.RefreshWildcards";
    return {
        commands: [
            {id: resolve, label: "PromptEnvy · Resolve & Preview", function: preview},
            {id: file, label: "⟳ Reboot ComfyUI", function: reboot},
            {id: edit, label: "Refresh EnvyPrompt Wildcards", function: refresh},
        ],
        keybindings: [
            {commandId: resolve, combo: {key: "p", ctrl: true, alt: true}},
            {commandId: file, combo: {key: "r", ctrl: true, alt: true}},
        ],
        menuCommands: [
            {path: ["File"], commands: [file]},
            {path: ["Edit"], commands: [edit]},
        ],
    };
}
