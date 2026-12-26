import { api } from "../../scripts/api.js";
import { app } from "../../scripts/app.js";

export const encoderId = "PromptEnvy.Tokens.Encoder";
export const filenameId = "PromptEnvy.Tokens.SentencePieceFile";
export const budgetId = "PromptEnvy.Tokens.Budget";
export const families = ["CLIP-L", "LongCLIP", "Qwen 2.5 / 3 / VL / Krea 2", "Qwen 3.5",
    "T5-XXL", "UMT5-XXL", "Gemma 2"];

export function liveCounts(dialog) {
    const fields = Array.from(dialog.querySelectorAll("textarea"));
    const badges = Array.from(dialog.querySelectorAll("output"));
    let timer, controller;
    function schedule() {
        clearTimeout(timer);
        controller?.abort();
        const signal = (controller = new AbortController()).signal;
        const setting = id => app.ui.settings.getSettingValue(id);
        const family = setting(encoderId) || "CLIP-L";
        const filename = (setting(filenameId) || "").trim();
        const label = family === families[2] ? "Qwen 2.5/3" : family;
        const capacity = {"CLIP-L": 75, LongCLIP: 246}[family];
        const budget = capacity || Math.max(0, Math.floor(Number(setting(budgetId)) || 0));
        const texts = fields.map(field => field.disabled ? "" : field.value);
        badges.forEach((badge, i) => {
            badge.title = family + " · Text only, excluding special tokens, padding and chat templates";
            badge.textContent = fields[i].disabled ? "—" : label + " …";
            badge.dataset.level = "";
        });
        timer = setTimeout(async () => {
            try {
                const response = await api.fetchApi("/promptenvy/tokens", {
                    method: "POST", headers: {"Content-Type": "application/json"},
                    body: JSON.stringify({texts, family, filename}), signal,
                });
                if (!response.ok) throw new Error();
                const result = await response.json();
                if (signal.aborted) return;
                badges.forEach((badge, i) => {
                    if (fields[i].disabled) return;
                    const {tokens, chunks} = result[i];
                    const over = capacity ? chunks > 1 : budget && tokens > budget;
                    badge.textContent = label + " " + tokens + (budget ? " / " + budget : " tokens")
                        + (capacity && chunks > 1 ? " · " + chunks + " chunks" : "");
                    badge.dataset.level = over ? "over" : budget && tokens >= budget * 0.86 ? "near" : "ok";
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
