// Requests to the ComfyUI server that several PromptEnvy features make the same way.

// Send data as JSON. Resolves to the response, for callers that need its status or headers.
export function postJSON(api, path, data, options = {}) {
    return api.fetchApi(path, {
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(data), ...options,
    });
}

// The JSON in a response. Throws the server's explanation if the request failed, or fallback if it gave none.
export async function readReply(response, fallback) {
    const result = await response.json();
    if (!response.ok) throw Error(result.error || fallback);
    return result;
}

// A queued prompt's record in ComfyUI's own history, or undefined while it isn't available.
export async function queuedJob(api, id, options) {
    const response = await api.fetchApi("/history/" + encodeURIComponent(id), options);
    if (response.ok) return (await response.json())[id];
}
