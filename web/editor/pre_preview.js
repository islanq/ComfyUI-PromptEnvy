import { button, element, field, iconSelect } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { showChain } from "../library/recipe_chain.js";
import { chainProblem, chainSteps, flattenRecipe, readRecipes, recipeLabel } from "../library/recipe_store.js";
import { openRecipes } from "../library/recipes.js";
import { createModal, loadUIStyles, openModal } from "../shared/ui.js";

const sides = ["positive", "negative"];
const sideIcons = {positive:["plus-circle", "write"], negative:["minus-circle", "remove"]};
const title = side => (side === "positive" ? "Positive" : "Negative") + " template";

export async function openPrePreviewSettings(api, enableDragging, saved, sample, apply, {negative:showNegative = true, run} = {}) {
    await loadUIStyles();
    if (document.querySelector(".pe-pre-preview[open]")) return;
    // Each side keeps its chain and the steps it runs. Older workflows saved a single recipe.
    const draft = {...saved};
    for (const side of sides) if (saved[side]?.steps?.length && !saved[side].chain)
        draft[side] = {steps:saved[side].steps, chain:[{title:saved[side].title || "Workflow steps", steps:saved[side].steps}]};
    let choices = [];
    const selects = {}, strips = {};
    for (const side of sides) {
        selects[side] = field("select", "Add a recipe to the " + side + " template", {onchange:() => {
            const choice = choices[selects[side].value];
            selects[side].value = "";
            if (choice) commit(side, [...draft[side]?.chain ?? [], choice]);
        }});
        strips[side] = element("div", {className:"pe-chain"});
    }

    function commit(side, chain) {
        const steps = chainSteps(chain);
        const problem = chainProblem(chain, {...Object.fromEntries(sides.map(key => [key, draft[key]?.steps])), [side]:steps});
        status.textContent = problem;
        if (problem) return;
        draft[side] = chain.length ? {steps, chain} : null;
        render();
    }

    function render() {
        for (const side of sides) showChain(strips[side], draft[side]?.chain ?? [], chain => commit(side, chain), ["arrow-fat-up", "arrow-fat-down"]);
    }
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
        element("p", {textContent:"Clean the template text before wildcard, script and seed resolution. Recipes run in order, each on the result of the one before."}),
        ...sides.filter(side => side === "positive" || showNegative).map(side => element("section", {},
            element("header", {}, icon(...sideIcons[side]), element("strong", {textContent:title(side)}),
                iconSelect("broom", selects[side])), strips[side])), status,
        element("footer", {}, button("Manage recipes", () => openRecipes(api, enableDragging, sample, false, {prePreview:true, negative:showNegative}), {icon:"cooking-pot", kind:"refine"}), runNow, save),
    );

    function refresh(event) {
        choices = [{title:"Trim and normalize spaces", steps:[{type:"template_spacing"}]}];
        try {
            for (const [name, raw] of readRecipes()) {
                const entry = JSON.parse(raw);
                const steps = flattenRecipe(entry);
                if (steps.length) choices.push({title:recipeLabel(name, entry), steps});
            }
        } catch {
            status.textContent = "Could not read saved recipes. Built-in spacing cleanup is still available.";
        }
        for (const side of sides) selects[side].replaceChildren(new Option("Add recipe", ""),
            ...choices.map((item, i) => new Option(item.title, i)));
        const renamed = event?.detail;
        if (renamed) for (const side of sides) if (draft[side]) draft[side] = {...draft[side],
            chain:draft[side].chain.map(item => item.title === renamed.from ? {...item, title:renamed.to} : item)};
        render();
    }
    document.addEventListener("promptenvy-recipes", refresh);
    dialog.addEventListener("close", () => document.removeEventListener("promptenvy-recipes", refresh), {once:true});
    refresh();
    openModal(dialog, enableDragging);
}
