// Sends the selection to the chosen model and collects its replies, for the selection menu and Zen.
import { button, element } from "../shared/components.js";
import { thinkingBox } from "./model_controls.js";
import { rewriteChoices, rewriteDraft, rewriteRequest, runRewrites } from "./rewrite_store.js";

// Mode is a built-in action, or "Custom" for the written instructions.
export function generate(tools, mode) {
    const {active, custom, instructions, models, status, zen} = tools;
    if (zen?.systemPromptLoading()) {
        status.textContent = "Loading the custom system prompt. Try again shortly.";
        return;
    }
    const config = models.config();
    if (!config) return tools.showModels(true);
    if (config.provider === "comfy") Object.assign(config, zen?.nativeOptions());
    let draft;
    try { draft = rewriteDraft(active); }
    catch (error) { return showProblem(tools, error, config); }
    tools.showModels(false);
    active.mode = mode;
    custom.hidden = !!zen || mode !== "Custom";
    let references;
    try { references = zen?.references(config) || {}; }
    catch (error) { return showProblem(tools, error, config); }
    const params = zen?.sampling();
    // Zen has already marked the setting that needs fixing.
    if (zen && !params) return;
    const request = rewriteRequest(draft, config, {mode, side:active.side, references, params,
        instructions:instructions.value, systemPrompt:zen?.systemPrompt(),
        template:zen?.querySelector('select[aria-label="Rewrite template"]').selectedOptions[0]?.text,
        context:zen?.querySelector("[data-context]").checked});
    send(tools, request, draft.mask.preview,
        (data, signal, seed) => addReply(tools, {draft, mode, config, ...request}, data, signal, seed));
}

function showProblem({debug, position, status}, error, config) {
    debug.reset();
    debug.add({error:error.message}, config);
    status.textContent = error.message;
    position();
}

// Run the request, replacing any other. use gets each finished reply, and preview cleans up text still being written.
async function send(tools, {body, runs}, preview, use) {
    const {active, api, debug, position, results, status} = tools;
    tools.controller?.abort();
    debug.reset();
    const current = tools.controller = new AbortController();
    active.pending = true;
    active.review = null;
    const live = element("p");
    tools.unfinished = undefined;
    results.replaceChildren(live, button("Cancel", () => stopGenerating(tools)));
    tools.zen?.render();
    status.textContent = "Waiting for local AI…";
    // Servers don't report to the model status, so turn a star here instead.
    status.classList.toggle("pe-working", !["native", "comfy"].includes(body.provider));
    position();
    let pending = body;
    const showText = ({thought, answer}) => {
        if (tools.active.review) return;
        const text = {thought, answer:preview(answer)};
        tools.unfinished = {...text, view:live};
        live.textContent = text.answer || "Thinking…";
        tools.zen?.showLive(text);
        position();
    };
    try {
        const failures = await runRewrites(api, body, runs, {
            signal:current.signal, read:debug.response, writing:showText, record:debug.add,
            use:(data, seed) => use(data, current.signal, seed),
            starting(payload, i, batch) {
                pending = payload;
                if (runs > 1) status.textContent = batch ? "Generating " + runs + " choices…" : "Generating " + (i+1) + " of " + runs + "…";
            },
        });
        if (!failures) return;
        status.textContent = failures.join(" ");
        const choices = tools.active.review?.choices;
        if (!failures.length && choices && new Set(choices).size < choices.length)
            status.textContent = "Repeated wording detected. Check Sample and try a higher temperature.";
    } catch (error) {
        if (!current.signal.aborted) {
            debug.add({error:error.message}, pending);
            status.textContent = error.message;
        }
    } finally {
        if (tools.controller === current) status.classList.remove("pe-working");
    }
    if (tools.active && !current.signal.aborted) finish(tools);
}

export function stopGenerating(tools) {
    tools.controller.abort();
    tools.status.textContent = "Generation cancelled.";
    finish(tools);
}

// Keep what the model wrote when there is no finished reply to show.
function finish({active, position, results, status, unfinished, zen}) {
    active.pending = false;
    if (!active.review) results.replaceChildren(...(unfinished?.answer ? [unfinished.view] : []));
    zen?.render();
    if (!active.review && unfinished) zen?.showLive(unfinished, (unfinished.answer ? "Unfinished" : "No result") + " · " + status.textContent);
    position();
}

// Add a finished reply to the review. It can hold several alternatives.
function addReply(tools, {draft, mode, config, body, sampling}, data, signal, seed) {
    const {active, results} = tools, {mask, text} = draft, {provider, model} = config;
    const choices = rewriteChoices(draft, body, data.text);
    const apply = (value, append) => {
        if (tools.applySelection(value, append, signal) && data.settings) tools.models.keep({provider, model, settings:data.settings});
    };
    const add = (tag, label, click) => results.appendChild(element(tag, {textContent:label, onclick:click}));
    if (!active.review) {
        results.replaceChildren();
        add("p", "Original · " + text);
    }
    if (data.reasoning) results.append(thinkingBox(data.reasoning));
    const notes = choices.map(value => {
        add("p", value);
        add("button", "Replace", () => apply(value, false));
        if (!mask.protected) add("button", "Append", () => apply(value, true));
        return add("small", seed == null ? "" : "Seed " + seed);
    });
    // Each list has one item per choice. selected is the chosen one.
    const review = active.review ??= {choices:[], sent:[], seeds:[], reasoning:[], notes:[], apply, selected:0, protected:mask.protected,
        retry:add("button", "Regenerate", () => generate(tools, mode))};
    review.choices.push(...choices);
    // What a ding records. Only counted replies have settings.
    review.sent.push(...choices.map(reply => data.settings && data.debug?.messages &&
        {provider, model, settings:data.settings, messages:data.debug.messages, sampling:{...sampling, seed}, reply}));
    review.seeds.push(...choices.map(() => seed));
    review.notes.push(...notes);
    review.reasoning.push(...choices.map(() => data.reasoning));
    results.append(review.retry);
    tools.zen?.render();
    showCounts(tools, draft, choices, notes, signal, seed);
}

// Show how each choice changes the prompt's word or token count.
function showCounts(tools, {before, after, edited}, choices, notes, signal, seed) {
    tools.count(edited, choices.map(value => ({text:before + value + after}))).then(({counts, unit}) => {
        if (signal.aborted || !counts) return;
        notes.forEach((note, i) => {
            note.textContent = (seed == null ? "" : "Seed " + seed + " · ") + counts[0] + " → " + counts[i+1] + " " + unit;
        });
        tools.zen?.refreshTokens?.();
        tools.position();
    });
}
