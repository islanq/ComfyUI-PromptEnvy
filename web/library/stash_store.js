// Stashed text lives in this browser's local storage.
import { savedAt } from "../shared/save_notice.js";

const key = "PromptEnvy.Stash";
export const stashConfirmSetting = "PromptEnvy.Stash.ConfirmDelete";

export function loadStash() {
    return JSON.parse(localStorage.getItem(key) || "[]");
}

export function saveStash(entries) {
    localStorage.setItem(key, JSON.stringify(entries));
}

export function stashSelection(text) {
    saveStash([text, ...loadStash()]);
    savedAt("Stash saved in browser local storage · " + key);
}
