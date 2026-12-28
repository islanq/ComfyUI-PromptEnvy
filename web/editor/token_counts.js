import { api } from "../../../scripts/api.js";
import { app } from "../../../scripts/app.js";
import { element } from "../shared/components.js";
import { budgetId, countTokens, countWords, encoderId, filenameId, tokenLimits, tokenUse, wordCounter } from "./token_store.js";

function showWords(badge, text) {
    const parts = Object.entries(countWords(text)).map(([unit, count]) =>
        count.toLocaleString() + " " + (count === 1 ? unit.slice(0, -1) : unit));
    badge.title = parts.join(" · ");
    // Narrow columns leave out the later parts.
    badge.replaceChildren(...parts.map((part, i) => element("span", {textContent:(i ? " · " : "") + part})));
}

export function liveCounts(dialog) {
    const fields = Array.from(dialog.querySelectorAll("textarea"));
    const badges = Array.from(dialog.querySelectorAll("output"));
    let timer, controller;
    function schedule() {
        clearTimeout(timer);
        controller?.abort();
        const signal = (controller = new AbortController()).signal;
        const setting = id => app.ui.settings.getSettingValue(id);
        const family = setting(encoderId) || wordCounter;
        if (family === wordCounter) {
            badges.forEach((badge, i) => {
                badge.removeAttribute("data-limited");
                badge.dataset.level = "";
                if (fields[i].disabled) badge.textContent = "—";
                else showWords(badge, fields[i].value);
            });
            return;
        }
        const filename = (setting(filenameId) || "").trim();
        const limits = tokenLimits(family, setting(budgetId)), {label} = limits;
        const texts = fields.map(field => field.disabled ? "" : field.value);
        badges.forEach((badge, i) => {
            badge.title = family + " · Text only, excluding special tokens, padding and chat templates";
            badge.textContent = fields[i].disabled ? "—" : label + " …";
            badge.dataset.level = "";
            if (fields[i].disabled) badge.removeAttribute("data-limited");
        });
        timer = setTimeout(async () => {
            try {
                const result = await countTokens(api, {texts, family, filename}, signal);
                if (signal.aborted) return;
                badges.forEach((badge, i) => {
                    if (fields[i].disabled) return;
                    const {text, level} = tokenUse(result[i], limits);
                    badge.textContent = text;
                    badge.dataset.level = level;
                    // The share of the limit, drawn as a small bar.
                    badge.toggleAttribute("data-limited", Boolean(limits.budget));
                    badge.style.setProperty("--pe-used", Math.min(100, 100 * result[i].tokens / (limits.budget || 1)) + "%");
                });
            } catch {
                if (!signal.aborted) badges.forEach(badge => { badge.textContent = label + " unavailable";
                    badge.title = "Check the ComfyUI version and local tokenizer files. For Gemma 2 or UMT5, check the SentencePiece filename setting."; });
            }
        }, 300);
    }
    document.addEventListener("promptenvy-encoder", schedule);
    dialog.addEventListener("close", () => document.removeEventListener("promptenvy-encoder", schedule), {once: true});
    dialog.addEventListener("input", schedule);
    dialog.addEventListener("close", () => { clearTimeout(timer); controller?.abort(); }, {once: true});
    return schedule;
}
