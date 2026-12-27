import { element, markChoice } from "./components.js";
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { activeEmbedding, balance } from "./community_store.js";
import { envyWarn } from "./console.js";
import { normalize } from "./dictionary.js";
import { loadPredictions, predictWords } from "./history_store.js";
import { loadWording, phraseMatches } from "./wording_store.js";
import { loraSearch } from "./lora_search.js";
import { explainSuggestion, modelContext } from "./recommendations.js";
import { scriptCatalog, scriptContext, scriptOptions } from "./script_search.js";
import { formatTag, predict, suggestionLimit, wordsId } from "./suggestions.js";
import { wildcardAt, wildcardMatches } from "./wildcard_search.js";
import { wildcardNames } from "./wildcard_store.js";
import { enableDragging } from "./windows.js";

// The model a prompt field is for, including the family chosen in the open editor.
export function recommendationModel(node, field) {
    const editor = field?.closest(".pe-editor");
    const active = editor?.querySelector('[data-action="broadcast"]')?.getAttribute("aria-checked") === "true";
    return modelContext(node, active ? editor.querySelector('[aria-label="Default family"]')?.value : "");
}

export function highlight(field, layer) {
    const pattern = /(^\s*#.*)|(<lora(?:-off)?:[^>\n]+>)|(__[\w./-]+?__|\{\{\w+\}\}|\$\{\w+\})|(\d+(?:\.\d+)?::|:[+-]?\d+(?:\.\d+)?(?=\)))|("(?:\\.|[^"\\\n])*"|\\[()])|([()])|([{}|])/gim;
    const labels = {0:"Comment (skipped during resolution)", 1:"LoRA tag", 2:"Wildcard or input", 3:"Weight", 5:"Unmatched parenthesis", 6:"Choices"};
    const fragment = document.createDocumentFragment();
    let offset = 0;
    const pairs = [];
    const caret = document.activeElement === field && field.selectionStart === field.selectionEnd
        ? field.selectionStart : -1;
    const active = field.value[caret - 1] === ")" ? caret - 1 :
        field.value[caret] === "(" ? caret : field.value[caret - 1] === "(" ? caret - 1 : caret;
    const phrases = phraseMatches(field.value, field.dataset.wordingSide);
    function plain(end) {
        for (const item of phrases) {
            if (item.start < offset || item.end > end) continue;
            fragment.append(field.value.slice(offset, item.start));
            const mark = document.createElement("span");
            mark.className = "pe-wording-mark";
            mark.textContent = field.value.slice(item.start, item.end);
            mark.title = "Click for “" + item.target + "”";
            fragment.append(mark);
            offset = item.end;
        }
        fragment.append(field.value.slice(offset,end));
    }
    for (const match of field.value.matchAll(pattern)) {
        if (match[5]) continue;
        plain(match.index);
        const token = document.createElement("span");
        const kind = match.slice(1).findIndex(part => part !== undefined);
        token.title = labels[kind];
        token.className = "pe-token-" + kind;
        if (match[6]) {
            if (match[0] === "(") pairs.push({token, index:match.index});
            else if (pairs.length) {
                const opening = pairs.pop();
                for (const mark of [opening.token, token]) {
                    mark.className = "pe-pair pe-depth-" + (pairs.length % 3);
                    mark.title = "Matching parentheses";
                    if (active === opening.index || active === match.index) mark.classList.add("pe-pair-active");
                }
            }
        }
        token.textContent = match[0];
        fragment.append(token);
        offset = match.index + match[0].length;
    }
    plain(field.value.length);
    fragment.append("\n");
    layer.replaceChildren(fragment);
    layer.scrollTop = field.scrollTop;
}

const connectedFields = new WeakSet();

export function autocomplete(field, node, side, beforeWording, wildcardOnly = false) {
    const wordingOnly = !!beforeWording;
    if (!(field instanceof HTMLTextAreaElement) || connectedFields.has(field)) return;
    connectedFields.add(field);
    const trigger = field.closest("label")?.querySelector(".pe-lora-add");
    const showLoras = !wordingOnly && (!wildcardOnly || node?.comfyClass === "EnvyousClient");
    const suggestLora = showLoras ? loraSearch(field, api, suggestionLimit, trigger, enableDragging, () => recommendationModel(node, field)) : () => false;
    const menu = document.createElement("div");
    menu.className = "pe-suggestions";
    menu.role = "listbox";
    menu.ariaLabel = "Suggestions";
    field.setAttribute("aria-autocomplete", "list");
    menu.style.cssText = "position:fixed;z-index:2147483647;background:var(--pe-surface);" +
        "color:var(--pe-text);padding:6px;border:1px solid var(--pe-border);border-radius:8px;" +
        "max-width:90vw;max-height:35vh;overflow:auto;font:13px var(--pe-font-code)";
    let index = 0, choices, loading, ordinary, accepting = false;
    function close() {
        scriptRequest++;
        menu.remove();
        menu.replaceChildren();
        field.removeAttribute("aria-activedescendant");
    }
    function position() {
        const rect = field.getBoundingClientRect();
        menu.style.left = Math.max(0, Math.min(rect.left, innerWidth - menu.offsetWidth)) + "px";
        const y = rect.bottom + menu.offsetHeight <= innerHeight ? rect.bottom : rect.top - menu.offsetHeight;
        menu.style.top = Math.max(0, y) + "px";
    }
    function select(i) {
        const options = menu.children;
        index = (i + options.length) % options.length;
        Array.from(options).forEach((button, n) => {
            button.style.background = n === index ? "var(--pe-primary)" : "transparent";
            button.style.color = n === index ? "var(--pe-primary-text)" : "inherit";
        });
        markChoice(field, options, index);
        options[index].scrollIntoView({block: "nearest"});
    }
    async function load() {
        loading = true;
        try {
            const list = await wildcardNames(api, {cache: "no-store"});
            if (!Array.isArray(list) || !list.every(n => typeof n === "string")) throw new Error();
            choices = list;
        } catch {
            choices = null;
        } finally {
            loading = false;
            if (!ordinary && menu.isConnected && document.activeElement === field) suggest();
        }
    }
    let scriptRequest = 0;
    async function offerScript(ctx) {
        const request = ++scriptRequest;
        const text = field.value;
        let result;
        try {
            result = scriptOptions(ctx, await scriptCatalog(api), suggestionLimit());
        } catch {
            if (request === scriptRequest) envyWarn("Could not load script suggestions");
            return;
        }
        if (!result || request !== scriptRequest || field.value !== text ||
            field.selectionEnd !== ctx.end || document.activeElement !== field) return;
        ordinary = false;
        menu.append(document.createTextNode(result.hint));
        for (const {label, value, next} of result.options) {
            const button = document.createElement("button");
            button.type = "button";
            button.style.cssText = "display:block;width:100%;text-align:left;padding:6px;border:0;font:inherit;cursor:pointer";
            button.textContent = label;
            button.onpointerdown = event => event.preventDefault();
            button.onclick = button.onEnter = () => {
                if (field.value !== text) return close();
                const suffix = text.slice(ctx.end);
                const insert = value.endsWith(", ") && /^\s*[,)]/.test(suffix) ? value.slice(0,-2) : value;
                field.setRangeText(insert, ctx.start, ctx.end, "end");
                close();
                accepting = true;
                try { field.dispatchEvent(new Event("input", {bubbles:true})); }
                finally { accepting = false; }
                if (next && insert === value) suggest();
            };
            menu.append(button);
        }
        (field.closest("dialog") || document.body).append(menu);
        position();
        if (menu.children.length) select(0);
    }
    function nextWords(end, manual) {
        if (!app.ui.settings.getSettingValue(wordsId) || /^[\p{L}\p{N}]/u.test(field.value.slice(end))) return;
        const text = field.value;
        loadPredictions(api)?.then(() => {
            if (field.value === text && field.selectionEnd === end && document.activeElement === field) suggest(manual, true);
        });
        const embedding = activeEmbedding(side, recommendationModel(node, field).family);
        return predictWords(side, field.value.slice(0, end), suggestionLimit(), manual, embedding && {embedding, balance:balance()});
    }
    // Accepting a word adds a space and offers the one after it.
    function wordOption({text, prompts, partner, source}, start, end) {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "pe-next-word";
        option.append(text, element("small", {textContent:partner ? "goes with " + partner : prompts + (prompts === 1 ? " prompt" : " prompts")}));
        if (source === "community" || source === "both") option.classList.add("pe-from-community");
        option.title = source === "community" ? "Community · often used with " + partner : source === "both" ? "You and the community · often used with " + partner :
            partner ? "Often in your prompts that mention " + partner : "Next in " + prompts + " of your recorded prompts";
        option.onpointerdown = event => event.preventDefault();
        option.onclick = () => {
            const space = /^\s/.test(field.value.slice(end));
            field.setRangeText(text + (space ? "" : " "), start, end, "end");
            if (space) field.setSelectionRange(field.selectionEnd + 1, field.selectionEnd + 1);
            close();
            accepting = true;
            try { field.dispatchEvent(new Event("input", {bubbles:true})); }
            finally { accepting = false; }
            suggest(false, true);
        };
        return option;
    }
    function suggest(manual = false, editing = manual) {
        close();
        const end = field.selectionEnd;
        if (field.selectionStart !== end || field.disabled || field.readOnly) return;
        if (/^[ \t]*#/.test(field.value.slice(field.value.lastIndexOf("\n", end - 1) + 1, end))) return;
        // An odd number of fences means the caret is inside a Python block.
        if (field.value.slice(0, end).split("```").length % 2 === 0) return;
        const script = !wordingOnly && scriptContext(field.value, end);
        if (script) return void offerScript(script);
        if (suggestLora(editing)) return;
        const prefix = !wordingOnly && wildcardAt(field.value, end);
        ordinary = !prefix;
        if (wildcardOnly && ordinary) return;
        const hits = prefix ? [] : phraseMatches(field.value, side).filter(m => m.start < end && end <= m.end);
        const words = editing && ordinary && !hits.length && !wordingOnly && nextWords(end, manual);
        const prediction = hits.length ? {start:hits[0].start, stop:hits[0].end, terms:hits.slice(0,suggestionLimit()).map(m=>m.target)} :
            ordinary && !wordingOnly && predict(node, side, field.value, end, manual, () => recommendationModel(node, field));
        if (wordingOnly && !hits.length) return;
        if (ordinary && !prediction && !words) return;
        (field.closest("dialog") || document.body).append(menu);
        if (!ordinary && !choices) {
            if (choices === undefined && !loading) load();
            menu.textContent = loading ? "Loading wildcards…" : "Wildcard list unavailable. Restart ComfyUI and refresh.";
        } else {
            let matches = prediction?.terms ?? (prefix ? wildcardMatches(choices, prefix.query, suggestionLimit()) : []);
            if (words) {
                // Matching tags keep the first half of the list. The phrase comes last, where ↑ reaches it first.
                const limit = suggestionLimit();
                const tags = new Set(matches.map(normalize));
                const fresh = word => !tags.has(normalize(word.text));
                words.words = words.words.filter(fresh);
                if (words.phrase && !fresh(words.phrase)) words.phrase = undefined;
                const room = limit - Number(!!words.phrase);
                matches = matches.slice(0, Math.max(Math.ceil(limit / 2), room - words.words.length));
                words.words.length = Math.min(words.words.length, Math.max(0, room - matches.length));
            }
            if (!matches.length && !words) menu.textContent = choices.length ? "No matching wildcards" : "No wildcard files found";
            for (const name of matches) {
                const option = document.createElement("button");
                option.type = "button";
                option.textContent = ordinary ? formatTag(name) : "__" + name + "__";
                option.style.cssText = "display:block;width:100%;text-align:left;padding:6px;border:0;font:inherit;cursor:pointer";
                const reason = prediction?.reasons?.get(normalize(name));
                if (reason) option.title = explainSuggestion(reason);
                option.onpointerdown = event => event.preventDefault();
                function accept(comma) {
                    if (hits.length) beforeWording?.();
                    let stop = prediction?.stop ?? prefix?.stop ?? end;
                    let insertion = option.textContent;
                    if (comma && !hits.length && !wildcardOnly) {
                        const separator = field.value.slice(stop).match(/^[ \t]*(?:,[ \t]*)?/)[0];
                        stop += separator.length;
                        insertion += field.value[stop] === "\n" ? "," : ", ";
                    }
                    field.setRangeText(insertion, prediction?.start ?? prefix.start, stop, "end");
                    close();
                    accepting = true;
                    try {
                        field.dispatchEvent(new Event("input", {bubbles: true}));
                    } finally {
                        accepting = false;
                    }
                };
                option.onclick = () => accept(true);
                option.onEnter = () => accept(false);
                menu.append(option);
            }
            for (const word of [...words?.words ?? [], words?.phrase]) {
                if (word) menu.append(wordOption(word, words.start, end));
            }
        }
        position();
        if (menu.children.length) select(0);
    }
    field.addEventListener("pe-wildcards", event => {
        choices = event.detail;
        if (!ordinary && menu.isConnected && document.activeElement === field) suggest();
    });
    field.addEventListener("focus", () => {
        if (!loading) choices = undefined;
        loadWording(api);
        if (!wildcardOnly && !wordingOnly && app.ui.settings.getSettingValue(wordsId)) loadPredictions(api);
    });
    function dictionaryReady() {
        if (document.activeElement === field && !field.closest("[inert]")) suggest();
    }
    field.addEventListener("focus", () => {
        document.addEventListener("promptenvy-dictionary", dictionaryReady);
        document.addEventListener("promptenvy-wording", dictionaryReady);
    });
    field.addEventListener("blur", () => {
        document.removeEventListener("promptenvy-dictionary", dictionaryReady);
        document.removeEventListener("promptenvy-wording", dictionaryReady);
        close();
    });
    field.addEventListener("click", () => suggest());
    field.addEventListener("input", event => {
        if (accepting || event.isComposing) return close();
        suggest(false, true);
    });
    field.addEventListener("keydown", event => {
        if (event.isComposing) return;
        if (event.ctrlKey && event.code === "Space") {
            suggest(true);
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }
        if (!menu.isConnected) return;
        if (ordinary && (event.key === "Enter" || event.shiftKey || event.ctrlKey || event.metaKey)) {
            close();
            return;
        }
        const count = menu.children.length;
        if (event.key === "Escape") close();
        else if (count && event.key === "ArrowDown") select(index + 1);
        else if (count && event.key === "ArrowUp") select(index - 1);
        else if (count && event.key === "Tab") menu.children[index].click();
        else if (count && event.key === "Enter") menu.children[index].onEnter();
        else {
            if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) close();
            return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);
}

export function editTools(field, node, side) {
    const wrap = document.createElement("div");
    wrap.className = "pe-code";
    field.before(wrap);
    const layer = document.createElement("div");
    layer.setAttribute("aria-hidden", "true");
    wrap.append(layer, field);
    field.spellcheck = false;
    field.title = (side ? "Ctrl+Space for tags or type __ for wildcards. " : "") + "Select text and press Ctrl/⌘ + ↑ or ↓ to change emphasis";
    const hint = field.title;
    if (side) autocomplete(field, node, side);
    field.addEventListener("input", () => highlight(field, layer));
    for (const event of ["selectionchange", "focus", "blur"]) {
        field.addEventListener(event, () => {
            if (/[()]/.test(field.value)) highlight(field, layer);
        });
    }
    field.onscroll = () => { layer.scrollTop = field.scrollTop; };
    field.onmousemove = event => {
        const token = Array.from(layer.children).find(span =>
            Array.from(span.getClientRects()).some(rect =>
                event.clientX >= rect.left && event.clientX <= rect.right &&
                event.clientY >= rect.top && event.clientY <= rect.bottom));
        field.title = token?.title ?? hint;
    };
    field.onkeydown = e => {
        if (e.isComposing) return;
        const arrow = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
        if ((e.ctrlKey || e.metaKey) && arrow && field.selectionStart !== field.selectionEnd) {
            const selected = field.value.slice(field.selectionStart, field.selectionEnd);
            const match = selected.match(/^\(([\s\S]+):([+-]?\d+(?:\.\d+)?)\)$/);
            const weight = Number(match?.[2] ?? 1) + arrow / 10;
            if (!Number.isFinite(weight)) return;
            field.setRangeText("(" + (match?.[1] ?? selected) + ":" + Number(weight.toFixed(4)) + ")",
                field.selectionStart, field.selectionEnd, "select");
            field.dispatchEvent(new Event("input", {bubbles: true}));
        } else return;
        e.preventDefault();
        e.stopPropagation();
    };
    highlight(field, layer);
    return () => highlight(field, layer);
}
