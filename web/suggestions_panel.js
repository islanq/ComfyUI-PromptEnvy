import { api } from "../../scripts/api.js";
import { app } from "../../scripts/app.js";
import { openCommunity } from "./community.js";
import { button, element } from "./components.js";
import { personalControls } from "./history.js";
import { personalIndex } from "./history_store.js";
import { insertSnippet } from "./library.js";
import { openLocalAI } from "./local_ai.js";
import { explainSuggestion } from "./recommendations.js";
import { activeCommunity, communityByNode, editorSuggestions, formatTag, installedLoras, suggestionLimit } from "./suggestions.js";
import { createModal, openModal } from "./ui.js";
import { editorLayout, enableDragging } from "./windows.js";

function emptyReason(node, side, active) {
    if (active) return "No new tag matches. Try another prompt or check influence settings.";
    if (personalIndex(node, side)) return "No new personal matches. Try another tag or check Personal training influence.";
    return Number(app.ui.settings.getSettingValue("PromptEnvy.History.Learning")) ?
        "No new tags from recent history for this prompt. Try recording and rating more runs." :
        "Set History influence above zero in PromptEnvy settings to use recorded prompts.";
}

export function showRecommendations(field, side, node, used, context, upstream) {
    const results = editorSuggestions(node, side, used, upstream, context);
    const active = activeCommunity(node, side, context);
    const panel = createModal("Suggestions · " + side, "pe-panel pe-panel-small pe-recommendations", "Close Suggestions");
    panel.dataset.layout = "PromptEnvy.pe-editor.pe-lists.pe-recommendations.layout.v1";
    const reopen = () => {
        panel.close();
        showRecommendations(field, side, node, used, context, upstream);
    };
    const community = button("Community", () => openCommunity(api, context, enableDragging, app.ui.settings,
        side === "positive" ? (page, name, rating) => {
            communityByNode.set(node, {page, name, rating, model:context.model});
            reopen();
        } : null).addEventListener("close", () => {
            if (panel.open && active && !activeCommunity(node, side, context)) reopen();
        }));
    const ai = button("Local AI", () => openLocalAI(api, field, side, results, enableDragging, value => {
        panel.close();
        field.setSelectionRange(0, field.value.length);
        insertSnippet(field, value, false);
    }, editorLayout));
    panel.querySelector(".pe-button-close").before(community, ai);

    const hint = element("p", {textContent:[context.model || (context.ambiguous ? "Multiple models" : "Model unknown"),
        context.label ? "Director · " + context.label : context.family && "Inferred · " + context.family,
        upstream.size && upstream.size + " upstream tags"].filter(Boolean).join(" · ")});
    const list = element("div", {className:"pe-panel-scroll"});
    panel.append(hint, list);
    personalControls(panel, node, side, api, reopen);

    if (!results.length) list.textContent = emptyReason(node, side, active);
    if (active) {
        hint.append(" · " + active.name + " · " + active.rating + " ",
            button("Disable community", () => { communityByNode.delete(node); reopen(); }));
        if (active.page.lab.loras.length) suggestLoras();
    }

    function insert(value) {
        panel.close();
        insertSnippet(field, value, true);
    }

    async function suggestLoras() {
        const section = element("section");
        list.append(section);
        try {
            const loras = await installedLoras(api, active, context, field.value);
            for (const {path, weight, reason} of loras) section.append(
                button("+ LoRA · " + path, () => insert("<lora:" + path + ":" + weight + ">")), element("small", {textContent:reason}));
            if (!loras.length) section.textContent = "No new local LoRA matches. Run Civitai lookup in the LoRA browser to match versions.";
        } catch {
            section.textContent = "Local LoRA matches unavailable.";
        }
    }

    for (const row of results.slice(0, suggestionLimit())) {
        const tag = formatTag(row.tag);
        list.append(button(tag, () => insert(tag)), element("small", {textContent:explainSuggestion(row)}));
    }
    openModal(panel, enableDragging);
}
