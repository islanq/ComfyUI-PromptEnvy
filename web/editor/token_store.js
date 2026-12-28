// Word counts, or token counts from the server and how they compare with an encoder's limit. Keep DOM code in token_counts.js.
import { postJSON } from "../shared/requests.js";

export const encoderId = "PromptEnvy.Tokens.Encoder";
export const filenameId = "PromptEnvy.Tokens.SentencePieceFile";
export const budgetId = "PromptEnvy.Tokens.Budget";
export const wordCounter = "Words and characters";
export const families = ["CLIP-L", "LongCLIP", "Qwen 2.5 / 3 / VL / Krea 2", "Qwen 3.5",
    "T5-XXL", "UMT5-XXL", "Gemma 2"];

// Weights and LoRA tags are not words.
export function countWords(text) {
    const prose = text.replace(/<lora(?:-off)?:[^>\n]+>|\d+(?:\.\d+)?::|:[+-]?\d+(?:\.\d+)?(?=\))/gi, " ");
    return {
        words:prose.match(/[\p{L}\p{N}]+(?:['’_.-][\p{L}\p{N}]+)*/gu)?.length ?? 0,
        characters:text.length,
        sentences:prose.split(/[.!?]+(?=\s|$)|[。！？]+/).filter(part => /[\p{L}\p{N}]/u.test(part)).length,
    };
}

export async function countTokens(api, body, signal) {
    const response = await postJSON(api, "/promptenvy/tokens", body, {signal});
    if (!response.ok) throw new Error();
    return response.json();
}

// CLIP encoders have a fixed capacity. Others use the budget from settings, where 0 means no limit.
export function tokenLimits(family, budget) {
    const capacity = {"CLIP-L": 75, LongCLIP: 246}[family];
    return {label:family === families[2] ? "Qwen 2.5/3" : family, capacity,
        budget:capacity || Math.max(0, Math.floor(Number(budget) || 0))};
}

export function tokenUse({tokens, chunks}, {label, capacity, budget}) {
    const over = capacity ? chunks > 1 : budget && tokens > budget;
    return {
        text:label + " " + tokens + (budget ? " / " + budget : " tokens") + (capacity && chunks > 1 ? " · " + chunks + " chunks" : ""),
        level:over ? "over" : budget && tokens >= budget * 0.86 ? "near" : "ok",
    };
}
