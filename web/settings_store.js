// Tell the server console when a PromptEnvy switch changes.
import { api } from "../../scripts/api.js";
import { envyLog, envyWarn } from "./console.js";

const toggleStates = new Map();

export function trackSetting(id, enabled) { toggleStates.set(id, enabled); }

// Announce a switch once its earlier state is known. Returns whether it changed.
export function toggleChanged(id, name, enabled) {
    const previous = toggleStates.get(id);
    toggleStates.set(id, enabled);
    if (typeof previous !== "boolean" || previous === enabled) return false;
    announceSetting(id, name, enabled);
    return true;
}

export function announceSetting(id, name, enabled, silent = false) {
    if (typeof enabled !== "boolean") return;
    if (!silent) envyLog(name + ": " + (enabled ? "ACTIVATED" : "DEACTIVATED"));
    api.fetchApi("/promptenvy/setting", {method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({key:id.split(".").at(-1), enabled, silent, client_id:api.clientId})})
        .then(response => { if (!response.ok) throw Error("Restart ComfyUI to enable console updates."); })
        .catch(error => envyWarn("setting", error));
}
