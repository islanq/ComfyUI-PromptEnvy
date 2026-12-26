// Community settings and Civitai lookups. Keep DOM code in community.js.
export const civitaiKeyId = "PromptEnvy.Community.CivitaiKey";
export const ratingId = "PromptEnvy.Community.MaximumRating";
export const ratings = ["PG", "PG-13", "R", "X", "XXX"];

export function setupCommunity(settings) {
    settings.addSetting({
        id:civitaiKeyId, name:"Civitai API key", type:"text", defaultValue:"",
        attrs:{type:"password", autocomplete:"off", spellcheck:false},
        tooltip:"Optional read-only key stored in ComfyUI settings for Community and Civitai micro-scripts. Leave blank for panel-only use.",
    });
    for (const source of ["Overlap", "Learned"]) settings.addSetting({
        id: "PromptEnvy.Community." + source, type:"slider", name:source + " influence",
        defaultValue:50, attrs:{min:0, max:100, step:5},
        tooltip:"Weight in positive suggestions after activating a Community collection. Zero disables this source.",
    });
    settings.addSetting({
        id: ratingId, type: "combo", name: "Maximum Civitai rating", options: ratings, defaultValue: "PG",
        tooltip: "Community metadata and Civitai micro-scripts. Includes all ratings up to the selected level.",
    });
}

const modelKey = name => name.replaceAll("\\", "/").toLowerCase();

export async function installedModels(api) {
    const response = await api.fetchApi("/promptenvy/community", {cache:"no-store"});
    if (!response.ok) throw Error("Could not list installed models.");
    const models = await response.json();
    return Object.entries(models).flatMap(([kind, names]) => names.map(name => ({kind, name})));
}

export function matchesModel(choice, model) {
    return modelKey(choice.name) === model;
}

export async function communityRequest(api, choice, action, {version, rating, token}) {
    const response = await api.fetchApi("/promptenvy/community", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({...choice, action, version, rating, token:token || undefined}),
    });
    const page = await response.json();
    if (!response.ok) throw Error(page.error || "Community lookup failed.");
    return {page, response};
}

export async function saveRating(settings, rating) {
    if (settings.setSettingValueAsync) await settings.setSettingValueAsync(ratingId, rating);
    else await settings.setSettingValue(ratingId, rating);
}

export function describePage(page, rating, account, activates) {
    return [
        (page.cached ? "Cached" : "Fetched") + " · " + new Date(page.fetched * 1000).toLocaleString(),
        "Most Collected · " + page.pages + " of up to " + page.maxPages + " pages",
        page.matched + " distinct matching images from " + page.received + " results",
        "Up to " + rating + " · " + (account ? "Account" : "Public"),
        Object.entries(page.counts || {}).filter(([,n]) => n).map(([label,n]) => label + " " + n).join(" · "),
        page.prompts + " with positive prompts",
        page.weighted + " with recorded LoRA weights",
        activates ? "Enable this snapshot for this node until reload or removal." : "Open positive Suggestions to use these tags.",
    ].join("\n");
}
