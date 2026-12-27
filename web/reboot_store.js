// Restart ComfyUI. Keep the menu, confirmation and messages in main_menu.js.
const post = {method: "POST", headers: {"Content-Type": "application/json"}, body: "{}"};

// Returns what happened and, unless it went well, how serious it is.
export async function rebootServer(api, hostname) {
    return ["localhost", "127.0.0.1", "[::1]"].includes(hostname) ? rebootLocal(api) : rebootWithManager(api);
}

async function rebootLocal(api) {
    try {
        const ticket = await api.fetchApi("/promptenvy/reboot-token", post);
        if (!ticket.ok)
            return [`Reboot unavailable (HTTP ${ticket.status}). Restart ComfyUI manually once after updating PromptEnvy.`, "error"];
        const {token} = await ticket.json();
        if (!token) throw Error();
        const result = await api.fetchApi("/promptenvy/reboot", {
            ...post, headers: {...post.headers, "X-PromptEnvy-Reboot-Token": token},
        });
        if (result.status === 202) return ["Restart scheduled. Wait for ComfyUI to reconnect."];
        return [`Restart rejected (HTTP ${result.status}). Check the server console.`, "error"];
    } catch {
        return ["Could not confirm the restart. Check the ComfyUI console.", "warn"];
    }
}

async function rebootWithManager(api) {
    let response;
    try {
        response = await api.fetchApi("/manager/reboot", post);
        // Older Manager releases expose only GET.
        if (response.status === 405) response = await api.fetchApi("/manager/reboot", {cache: "no-store"});
    } catch {
        // Manager can replace the process before sending an HTTP response.
        return ["Connection closed. Wait for ComfyUI to reconnect or check its console.", "warn"];
    }
    if (response.ok) return ["Reboot requested. Wait for ComfyUI to reconnect."];
    if (response.status === 403) return ["ComfyUI-Manager denied the reboot request.", "error"];
    return [`Reboot unavailable (HTTP ${response.status}). Check that ComfyUI-Manager is enabled.`, "error"];
}
