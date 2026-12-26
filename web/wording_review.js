import { api } from "../../scripts/api.js";
import { app } from "../../scripts/app.js";
import { autocomplete, highlight } from "./autocomplete.js";
import { wordingCounts, wordingOptions } from "./history_store.js";
import { openVocabulary, preferenceButtons } from "./vocabulary.js";
import { loadWording, phraseMatches } from "./wording_store.js";
import { attachRewrite } from "./local_ai.js";
import { editorLayout, enableDragging } from "./windows.js";

export function editorWording(dialog, templates, fields, checkpoint) {
    attachRewrite(dialog, templates, fields, api, checkpoint,
        (text, options) => wordingCounts(api, app, text, options), editorLayout, app.ui.settings);
    loadWording(api);
    const popup = document.createElement("div");
    popup.popover = "auto";
    popup.className = "pe-wording-review";
    popup.setAttribute("role", "region");
    popup.setAttribute("aria-label", "Wording suggestions");
    dialog.append(popup);
    let active;
    function clear() {
        if (active) highlight(active.field, active.layer);
        active = null;
        popup.hidePopover();
    }
    popup.addEventListener("beforetoggle", event => {
        if (event.newState === "closed" && active) {
            highlight(active.field, active.layer);
            active = null;
        }
    });
    dialog.addEventListener("close", clear, {once:true});
    const controls = [];
    for (const [side, template] of Object.entries(templates)) {
        for (const field of [template, fields[side]]) {
            const layer = field.previousElementSibling;
            field.dataset.wordingSide = side;
            if (field !== template) autocomplete(field, null, side, checkpoint);
            const paint = () => highlight(field, layer);
            document.addEventListener("promptenvy-wording", paint);
            dialog.addEventListener("close", () => document.removeEventListener("promptenvy-wording", paint), {once:true});
            paint();
            const trigger = document.createElement("button");
            trigger.type = "button";
            trigger.className = "pe-check";
            trigger.textContent = "Wording";
            trigger.setAttribute("aria-label", "Check " + side + " wording in " + (field === template ? "template" : "preview"));
            field.closest("label").querySelector("output").before(trigger);
            controls.push({field, trigger});
            field.addEventListener("input", () => { if (active?.field === field) clear(); });
            trigger.onclick = async event => {
                event.preventDefault();
                const text = field.value;
                const token = active = {field, layer};
                const current = () => active === token && field.value === text && !field.disabled && dialog.open;
                popup.innerHTML = '<button type="button">Dismiss</button><button data-vocab type="button">Vocabulary</button><p aria-live="polite"></p>';
                popup.querySelector("button").onclick = clear;
                popup.querySelector("[data-vocab]").onclick = () => {
                    clear();
                    openVocabulary(api, enableDragging, side, () => trigger.click());
                };
                const note = popup.querySelector("p");
                note.textContent = "Checking saved prompts…";
                popup.showPopover();
                const box = trigger.getBoundingClientRect();
                popup.style.left = Math.max(6, Math.min(box.left, innerWidth - popup.offsetWidth - 8)) + "px";
                const top = Math.min(box.bottom + 32, innerHeight * .55);
                popup.style.top = top + "px";
                popup.style.maxHeight = (innerHeight - top - 10) + "px";
                try {
                    await loadWording(api);
                    const matches = phraseMatches(text, side);
                    const options = matches.length ? matches.slice(0,3).map(m => ({
                        ...m, label:text.slice(m.start,m.end) + " → " + m.target,
                        evidence:m.kind === "prefer" ? "Preferred wording" : "Personal synonym",
                        text:text.slice(0,m.start) + m.target + text.slice(m.end)
                    })) : await wordingOptions(api, text, side);
                    if (!current()) return;
                    if (!options.length) {
                        note.textContent = "No repeated tags or similar phrases found in history.";
                        return;
                    }
                    if (!matches.length) {
                        const marked = new Set(options.flatMap(option => option.indices));
                        layer.replaceChildren();
                        text.split(",").forEach((part, index) => {
                            if (index) layer.append(",");
                            if (!marked.has(index)) return layer.append(part);
                            const mark = document.createElement("span");
                            mark.className = "pe-wording-mark";
                            mark.textContent = part;
                            layer.append(mark);
                        });
                        layer.append("\n");
                        layer.scrollTop = field.scrollTop;
                    }
                    const {counts, family} = await wordingCounts(api, app, text, options);
                    if (!current()) return;
                    note.textContent = family + (counts ? " · Full prompt tokens" : " · Token counts unavailable");
                    options.forEach((option, i) => {
                        const choice = document.createElement("button");
                        choice.type = "button";
                        choice.textContent = option.label;
                        if (counts) choice.append(" · " + counts[0].tokens + " → " + counts[i+1].tokens);
                        const detail = document.createElement("small");
                        detail.textContent = option.evidence;
                        choice.append(detail);
                        choice.onclick = () => {
                            if (!current()) return;
                            if (field !== template) checkpoint();
                            clear();
                            field.focus();
                            field.setRangeText(option.text, 0, text.length, "end");
                            field.dispatchEvent(new Event("input", {bubbles:true}));
                        };
                        popup.append(choice);
                        preferenceButtons(api, popup, option, side, () => {
                            if (current()) { clear(); trigger.click(); }
                        });
                    });
                } catch (error) {
                    if (current()) note.textContent = error.message;
                }
            };
        }
    }
    return () => {
        for (const {field, trigger} of controls) trigger.disabled = field.disabled;
        if (active && active.field.disabled) clear();
    };
}
