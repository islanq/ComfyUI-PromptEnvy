import { button, element, iconSelect } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { flattenRecipe, readRecipes, recipeLabel } from "../library/recipe_store.js";
import { openRecipes } from "../library/recipes.js";
import { createModal, loadUIStyles, openModal } from "../shared/ui.js";

const sides = ["positive", "negative"];

export async function openPrePreviewSettings(api, enableDragging, saved, sample, apply, {negative:showNegative = true, run} = {}) {
    await loadUIStyles();
    if (document.querySelector(".pe-pre-preview[open]")) return;
    const selects = {};
    for (const side of sides) selects[side] = element("select", {onchange:() => {
        draft[side] = choices[side][selects[side].value];
    }});
    const status = element("p", {role:"status"});
    const runNow = button("Run now", async () => {
        runNow.disabled = true;
        try {
            await run(draft);
            status.textContent = "Cleanup applied.";
        } catch (error) { status.textContent = error.message; }
        finally { runNow.disabled = false; }
    }, {icon:"play", kind:"write", hidden:!run});
    const save = button("Save settings", () => {
        if (apply(draft) === false) {
            status.textContent = "This node is no longer in the workflow.";
            return;
        }
        dialog.close();
    }, {icon:"floppy-disk", className:"pe-button-accept"});

    const dialog = createModal("Pre-preview cleanup", "pe-pre-preview");
    dialog.querySelector("header").prepend(icon("broom", "refine"));
    dialog.append(
        element("p", {textContent:"Clean the template text before wildcard, script and seed resolution. Assign a recipe or bundle to either prompt."}),
        element("label", {}, "Positive template", iconSelect("plus-circle", selects.positive)),
        element("label", {hidden:!showNegative}, "Negative template", iconSelect("minus-circle", selects.negative)), status,
        element("footer", {}, button("Manage recipes", () => openRecipes(api, enableDragging, sample, false, {prePreview:true}), {icon:"cooking-pot", kind:"refine"}), runNow, save),
    );
    const choices = {};
    let draft = {...saved};

    function refresh() {
        const options = [null, {title:"Trim and normalize spaces", steps:[{type:"template_spacing"}]}];
        try {
            for (const [name, raw] of readRecipes()) {
                const entry = JSON.parse(raw);
                const steps = flattenRecipe(entry);
                if (steps.length) options.push({title:recipeLabel(name, entry), steps});
            }
        } catch {
            status.textContent = "Could not read saved recipes. Built-in spacing cleanup is still available.";
        }
        for (const side of sides) {
            choices[side] = options.slice();
            const current = draft[side];
            let selected = current?.steps?.length ? options.findIndex(item =>
                item?.title === current.title && JSON.stringify(item.steps) === JSON.stringify(current.steps)) : 0;
            if (selected < 0) {
                selected = choices[side].length;
                choices[side].push(current);
            }
            selects[side].replaceChildren(...choices[side].map((item, i) =>
                new Option(item ? item.title + (i >= options.length ? " · Workflow copy" : "") : "Off", i)));
            selects[side].value = String(selected);
        }
    }
    document.addEventListener("promptenvy-recipes", refresh);
    dialog.addEventListener("close", () => document.removeEventListener("promptenvy-recipes", refresh), {once:true});
    refresh();
    openModal(dialog, enableDragging);
}
