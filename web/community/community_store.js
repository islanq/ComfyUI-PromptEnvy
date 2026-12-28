// Community collections, the embedding in use and Civitai settings. The window is in community.js.
import { app } from "../../../scripts/app.js";
import { envyWarn } from "../shared/console.js";
import { Embedding } from "./embedding.js";
import { postJSON, readReply } from "../shared/requests.js";

export const civitaiKeyId = "PromptEnvy.Community.CivitaiKey";
export const ratingId = "PromptEnvy.Community.MaximumRating";
export const balanceId = "PromptEnvy.Community.Balance";
export const ratings = ["PG", "PG-13", "R", "X", "XXX"];
// The fewest prompts to train on.
export const minimum = 50;
const activeKey = "PromptEnvy.Community.Embedding";
let active;

export function setupCommunity(settings, api) {
    settings.addSetting({
        id:civitaiKeyId, name:"Civitai API key", type:"text", defaultValue:"",
        attrs:{type:"password", autocomplete:"off", spellcheck:false},
        tooltip:"Optional read-only key stored in ComfyUI settings for Community and Civitai micro-scripts. Leave blank for panel-only use.",
    });
    settings.addSetting({
        id:balanceId, type:"slider", name:"Personal ↔ community balance", defaultValue:50, attrs:{min:0, max:100, step:5},
        tooltip:"While a community embedding is in use, 0 suggests only from your history and 100 only from the community.",
    });
    settings.addSetting({
        id: ratingId, type: "combo", name: "Maximum Civitai rating", options: ratings, defaultValue: "PG",
        tooltip: "Community collections, their gallery and Civitai micro-scripts. Includes all ratings up to the selected level.",
    });
    const saved = Number(localStorage.getItem(activeKey));
    if (saved) loadEmbedding(api, saved).then(embedding => { active = embedding; }).catch(error => {
        localStorage.removeItem(activeKey);
        envyWarn("community embedding", error);
    });
}

export async function communityRequest(api, data) {
    return readReply(await postJSON(api, "/promptenvy/community", data), "Community request failed.");
}

export async function loadEmbedding(api, id) {
    return new Embedding(await communityRequest(api, {action:"embedding", id}));
}

export function useEmbedding(embedding) {
    active = embedding;
    if (embedding) localStorage.setItem(activeKey, embedding.id);
    else localStorage.removeItem(activeKey);
}

// The embedding in use, unless the workflow's model is known to be another family.
export function activeEmbedding(side, family) {
    if (side !== "positive" || !active) return;
    if (!family || active.family === "Mixed" || family === active.family || (family === "Flux" && active.family.startsWith("Flux"))) return active;
}

// A number with its unit, such as "1 prompt" or "1,200 prompts".
export const count = (n, noun) => n.toLocaleString() + " " + noun + (n === 1 ? "" : "s");

// What to call a collection, vault or embedding.
export function collectionName({name, family, tags}) {
    return name || [family, ...tags.map(([tag]) => tag)].join(" · ");
}

export function balance() {
    return Number(app.ui.settings.getSettingValue(balanceId) ?? 50) / 100;
}

export async function saveSetting(settings, id, value) {
    if (settings.setSettingValueAsync) await settings.setSettingValueAsync(id, value);
    else await settings.setSettingValue(id, value);
}

// Browsers ignore the download attribute on another site's address, so fetch the image before saving it.
export async function downloadImage(url) {
    const response = await fetch(url, {referrerPolicy:"no-referrer"});
    const blob = await response.blob();
    if (!response.ok || !blob.type.startsWith("image/")) throw Error("Civitai sent no image (" + response.status + ")");
    return blob;
}
