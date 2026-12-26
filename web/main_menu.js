export function mainMenu(app, api, openEditor) {
    function notify(detail, severity = "info") {
        if (app.extensionManager?.toast?.add) {
            app.extensionManager.toast.add({severity, summary: "PromptEnvy", detail, life: 5000});
        } else window.alert(detail);
    }

    async function reboot() {
        if (!window.confirm("Reboot ComfyUI for everyone on this server? Running and queued jobs may be lost. Save your workflow first.")) return;
        const post = {method: "POST", headers: {"Content-Type": "application/json"}, body: "{}"};
        if (["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)) {
            try {
                const ticket = await api.fetchApi("/promptenvy/reboot-token", post);
                if (!ticket.ok) {
                    notify(`Reboot unavailable (HTTP ${ticket.status}). Restart ComfyUI manually once after updating PromptEnvy.`, "error");
                    return;
                }
                const {token} = await ticket.json();
                if (!token) throw Error();
                const result = await api.fetchApi("/promptenvy/reboot", {
                    ...post, headers: {...post.headers, "X-PromptEnvy-Reboot-Token": token},
                });
                if (result.status === 202) notify("Restart scheduled. Wait for ComfyUI to reconnect.");
                else notify(`Restart rejected (HTTP ${result.status}). Check the server console.`, "error");
            } catch {
                notify("Could not confirm the restart. Check the ComfyUI console.", "warn");
            }
            return;
        }
        let response;
        try {
            response = await api.fetchApi("/manager/reboot", post);
            // Older Manager releases expose only GET.
            if (response.status === 405) response = await api.fetchApi("/manager/reboot", {cache: "no-store"});
        } catch {
            // Manager can replace the process before sending an HTTP response.
            notify("Connection closed. Wait for ComfyUI to reconnect or check its console.", "warn");
            return;
        }
        if (response.ok) notify("Reboot requested. Wait for ComfyUI to reconnect.");
        else if (response.status === 403) notify("ComfyUI-Manager denied the reboot request.", "error");
        else notify(`Reboot unavailable (HTTP ${response.status}). Check that ComfyUI-Manager is enabled.`, "error");
    }

    async function refresh() {
        try {
            const panels = [...document.querySelectorAll(".pe-wildcards[open]")];
            const states = await Promise.all((panels.length ? panels : [null]).map(async panel => {
                const name = panel?.querySelector("select").value || "";
                const query = new URLSearchParams({name, version: ""});
                const response = await api.fetchApi("/promptenvy/wildcards/watch?" + query, {cache: "no-store"});
                if (!response.ok) throw Error();
                const state = await response.json();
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
