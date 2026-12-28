import { api } from "../../../scripts/api.js";
import { app } from "../../../scripts/app.js";
import { openCommunity } from "../community/community.js";
import { activeEmbedding, collectionName, saveSetting } from "../community/community_store.js";
import { button, element, emptyState } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { noRuns } from "./dashboard.js";
import { personalControls } from "./history.js";
import { personalIndex, recordId, weightId } from "./history_store.js";
import { insertSnippet } from "../library/library.js";
import { openLocalAI } from "../ai/local_ai.js";
import { explainSuggestion } from "./recommendations.js";
import { editorSuggestions, formatTag, installedLoras, suggestionLimit } from "./suggestions.js";
import { createModal, openModal } from "../shared/ui.js";
import { editorLayout, enableDragging } from "../shared/windows.js";

// Why there are no suggestions, and the setting that would bring some.
function nothingSuggested(node, side, active, reopen) {
    const {settings} = app.ui;
    const say = (message, ...actions) => emptyState("sparkle", "write", "No suggestions yet", message, ...actions);
    if (active) return say("Nothing goes with this prompt yet. Write a little more, or train on other tags.");
    if (personalIndex(node, side)) return say("No new personal matches. Try another tag or check Personal training influence.");
    if (!settings.getSettingValue(recordId)) return noRuns(app, reopen);
    if (Number(settings.getSettingValue(weightId))) return say("No new tags from recent history for this prompt. Try recording and rating more runs.");
    return say("Suggestions can learn from your last 20 recorded prompts. History influence is at zero.",
        button("Use my history", async () => {
            await saveSetting(settings, weightId, 50);
            reopen();
        }, {icon:"clock-counter-clockwise", className:"pe-button-accept"}));
}

export function showRecommendations(field, side, node, used, context, upstream) {
    const results = editorSuggestions(node, side, used, upstream, context);
    const active = activeEmbedding(side, context.family);
    const panel = createModal("Suggestions · " + side, "pe-panel pe-panel-small pe-recommendations", "Close Suggestions");
    panel.dataset.layout = "PromptEnvy.pe-editor.pe-lists.pe-recommendations.layout.v1";
    const reopen = () => {
        panel.close();
        showRecommendations(field, side, node, used, context, upstream);
    };
    const community = button("Community", () => openCommunity(api, context, enableDragging, app.ui.settings)
        .addEventListener("close", () => { if (panel.open) reopen(); }), {icon:"users-three", kind:"keep"});
    const ai = button("Local AI", () => openLocalAI(api, field, side, results, enableDragging, value => {
        panel.close();
        field.setSelectionRange(0, field.value.length);
        insertSnippet(field, value, false);
    }, editorLayout), {icon:"robot", kind:"direct"});
    const header = panel.querySelector("header");
    header.prepend(icon("sparkle", "write"));

    const hint = element("p", {textContent:[context.model || (context.ambiguous ? "Multiple models" : "Model unknown"),
        context.label ? "Director · " + context.label : context.family && "Inferred · " + context.family,
        upstream.size && upstream.size + " upstream tags"].filter(Boolean).join(" · ")});
    const list = element("div", {className:"pe-panel-scroll"});
    panel.append(hint, list);
    personalControls(panel, node, side, api, reopen);
    header.after(element("div", {className:"pe-suggestion-tools"}, community, ai));

    if (!results.length) list.append(nothingSuggested(node, side, active, reopen));
    if (active) {
        hint.append(" · Community embedding · " + collectionName(active));
        if (active.loras.length) suggestLoras();
    }

    function insert(value) {
        panel.close();
        insertSnippet(field, value, true);
    }

    // A suggestion with the evidence for it.
    function suggestion(text, reason, value, name, kind) {
        const row = button("", () => insert(value), {icon:name, kind, className:"pe-suggestion"});
        row.append(element("span", {}, text, element("small", {textContent:reason})));
        return row;
    }

    async function suggestLoras() {
        const section = element("section");
        list.append(section);
        try {
            const loras = await installedLoras(api, active, context, field.value);
            for (const {path, weight, reason} of loras)
                section.append(suggestion(path, reason, "<lora:" + path + ":" + weight + ">", "stack", "direct"));
            if (!loras.length) section.textContent = "No new local LoRA matches. Run Civitai lookup in the LoRA browser to match versions.";
        } catch {
            section.textContent = "Local LoRA matches unavailable.";
        }
    }

    for (const row of results.slice(0, suggestionLimit())) {
        const tag = formatTag(row.tag);
        list.append(suggestion(tag, explainSuggestion(row), tag, "plus-circle", "write"));
    }
    openModal(panel, enableDragging);
}
