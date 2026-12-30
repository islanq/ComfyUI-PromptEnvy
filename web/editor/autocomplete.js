// The suggestion menu under a prompt field: tags, next words, wildcards, wording and script calls. LoRAs use lora_search.js.
import { element, markChoice } from "../shared/components.js";
import { app } from "../../../scripts/app.js";
import { api } from "../../../scripts/api.js";
import { activeEmbedding, balance } from "../community/community_store.js";
import { envyWarn } from "../shared/console.js";
import { appear, leaveCopy } from "../shared/fade.js";
import { normalize } from "./dictionary.js";
import { loadPredictions, predictWords } from "../history/history_store.js";
import { loadWording, phraseMatches } from "./wording_store.js";
import { loraSearch } from "../lora/lora_search.js";
import { explainSuggestion, modelContext } from "../history/recommendations.js";
import { scriptCatalog, scriptContext, scriptOptions } from "./script_search.js";
import { formatTag, predict, suggestionLimit, wordsId } from "../history/suggestions.js";
import { wildcardAt, wildcardMatches } from "./wildcard_search.js";
import { wildcardNames } from "./wildcard_store.js";
import { placeByText } from "../shared/text_place.js";
import { enableDragging } from "../shared/windows.js";

// The model a prompt field is for, including the family chosen in the open editor.
export function recommendationModel(node, field) {
    const editor = field?.closest(".pe-editor");
    const active = editor?.querySelector('[data-action="broadcast"]')?.getAttribute("aria-checked") === "true";
    return modelContext(node, active ? editor.querySelector('[aria-label="Default family"]')?.value : "");
}

const connectedFields = new WeakSet();

// One choice in the menu. The field keeps focus while it is clicked.
function menuOption(props, ...content) {
    return element("button", {type:"button", onpointerdown:event => event.preventDefault(), ...props}, ...content);
}

function plainOption(label) {
    const option = menuOption({textContent:label});
    option.style.cssText = "display:block;width:100%;text-align:left;padding:6px;border:0;font:inherit;cursor:pointer";
    return option;
}

// Share the menu between matching tags and next words. Matching tags keep the first half of the list.
// The phrase comes last, where ↑ reaches it first. Shortens words and returns the tags to show.
function shareMenu(matches, words) {
    const limit = suggestionLimit();
    const tags = new Set(matches.map(normalize));
    const fresh = word => !tags.has(normalize(word.text));
    words.words = words.words.filter(fresh);
    if (words.phrase && !fresh(words.phrase)) words.phrase = undefined;
    const room = limit - Number(!!words.phrase);
    const shown = matches.slice(0, Math.max(Math.ceil(limit / 2), room - words.words.length));
    words.words.length = Math.min(words.words.length, Math.max(0, room - shown.length));
    return shown;
}

// Connect the menu to a field. beforeWording offers only better wording, and runs before a choice replaces text.
// wildcardOnly leaves out tags and next words.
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
    // Above everything, and placed from the screen even while its window is moving.
    menu.popover = "manual";
    menu.ariaLabel = "Suggestions";
    field.setAttribute("aria-autocomplete", "list");
    menu.style.cssText = "position:fixed;inset:auto;margin:0;background:var(--pe-surface);" +
        "color:var(--pe-text);padding:6px;border:1px solid var(--pe-border);border-radius:10px;" +
        "max-width:90vw;max-height:35vh;overflow:auto;font:13px var(--pe-font-code)";
    // choices holds the wildcard names: undefined before they load, null if that failed.
    // ordinary is true unless the menu shows wildcards or script calls, where Enter accepts a choice.
    let index = 0, choices, loading, ordinary, accepting = false, scriptRequest = 0;
    // left is the fading copy of a menu that just closed. Opening again takes its place, so typing doesn't blink.
    let left;
    // Where the space added after an accepted word ends, until the text or caret changes.
    let spaceEnd;
    function close() {
        scriptRequest++;
        if (menu.isConnected) left = leaveCopy(menu);
        menu.remove();
        menu.replaceChildren();
        field.removeAttribute("aria-activedescendant");
    }
    function position() {
        // Line up with the start of the word, so the menu stays still while it is typed.
        const end = field.selectionEnd, typed = field.value.slice(0, end).match(/[^\s,]*$/)[0];
        placeByText(menu, field, end - typed.length, end);
    }
    // Inside a dialog the menu must be part of it, or it would be behind and unclickable.
    function open() {
        (field.closest("dialog") || document.body).append(menu);
        menu.showPopover();
        if (left?.isConnected) left.remove();
        else appear(menu);
    }
    function settle() {
        position();
        if (menu.children.length) select(0);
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
    async function loadWildcards() {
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
            const button = plainOption(label);
            button.onclick = button.onEnter = () => {
                if (field.value !== text) return close();
                const suffix = text.slice(ctx.end);
                const insert = value.endsWith(", ") && /^\s*[,)]/.test(suffix) ? value.slice(0,-2) : value;
                field.setRangeText(insert, ctx.start, ctx.end, "end");
                announceChoice();
                if (next && insert === value) suggest();
            };
            menu.append(button);
        }
        open();
        settle();
    }
    // Words that often come next. If the list is still loading, suggest again once it is ready.
    function nextWords(end, manual) {
        if (!app.ui.settings.getSettingValue(wordsId) || /^[\p{L}\p{N}]/u.test(field.value.slice(end))) return;
        const text = field.value;
        loadPredictions(api)?.then(() => {
            if (field.value === text && field.selectionEnd === end && document.activeElement === field) suggest(manual, true);
        });
        const embedding = activeEmbedding(side, recommendationModel(node, field).family);
        return predictWords(side, field.value.slice(0, end), suggestionLimit(), manual, embedding && {embedding, balance:balance()});
    }
    // Report text inserted from the menu to the rest of the editor, without reopening the menu.
    function announceChoice() {
        close();
        accepting = true;
        try { field.dispatchEvent(new Event("input", {bubbles:true})); }
        finally { accepting = false; }
    }
    // Accepting a word adds a space and offers the one after it.
    function wordOption({text, prompts, partner, source}, start, end) {
        const option = menuOption({className:"pe-next-word"}, text,
            element("small", {textContent:partner ? "goes with " + partner : prompts + (prompts === 1 ? " prompt" : " prompts")}));
        if (source === "community" || source === "both") option.classList.add("pe-from-community");
        option.title = source === "community" ? "Community · often used with " + partner : source === "both" ? "You and the community · often used with " + partner :
            partner ? "Often in your prompts that mention " + partner : "Next in " + prompts + " of your recorded prompts";
        option.onclick = () => {
            const space = /^\s/.test(field.value.slice(end));
            field.setRangeText(text + (space ? "" : " "), start, end, "end");
            if (space) field.setSelectionRange(field.selectionEnd + 1, field.selectionEnd + 1);
            announceChoice();
            spaceEnd = space ? undefined : field.selectionEnd;
            suggest(false, true);
        };
        return option;
    }
    // Accepting with a click or Tab also adds a comma after a tag. Enter, for wildcards, doesn't.
    function matchOption(name, {hits, prediction}, prefix, end) {
        const option = plainOption(ordinary ? formatTag(name) : "__" + name + "__");
        const reason = prediction?.reasons?.get(normalize(name));
        if (reason) option.title = explainSuggestion(reason);
        function accept(comma) {
            if (hits?.length) beforeWording?.();
            let stop = prediction?.stop ?? prefix?.stop ?? end;
            let insertion = option.textContent;
            if (comma && !hits?.length && !wildcardOnly) {
                const separator = field.value.slice(stop).match(/^[ \t]*(?:,[ \t]*)?/)[0];
                stop += separator.length;
                insertion += field.value[stop] === "\n" ? "," : ", ";
            }
            field.setRangeText(insertion, prediction?.start ?? prefix.start, stop, "end");
            announceChoice();
        }
        option.onclick = () => accept(true);
        option.onEnter = () => accept(false);
        return option;
    }
    // Not while text is selected, in a comment or in a Python block.
    function canSuggest(end) {
        if (field.selectionStart !== end || field.disabled || field.readOnly) return false;
        if (/^[ \t]*#/.test(field.value.slice(field.value.lastIndexOf("\n", end - 1) + 1, end))) return false;
        // An odd number of fences means the caret is inside a Python block.
        return field.value.slice(0, end).split("```").length % 2 !== 0;
    }
    // Better wording for the phrase at the caret. Without any, matching tags and next words.
    function findText(end, manual, editing) {
        const hits = phraseMatches(field.value, side).filter(m => m.start < end && end <= m.end);
        if (hits.length) return {hits, prediction:{start:hits[0].start, stop:hits[0].end,
            terms:hits.slice(0, suggestionLimit()).map(m => m.target)}};
        if (wordingOnly) return;
        const words = editing && nextWords(end, manual);
        const prediction = predict(node, side, field.value, end, manual, () => recommendationModel(node, field));
        if (prediction || words) return {hits, words, prediction};
    }
    // editing also offers next words, which a click in the text doesn't.
    function suggest(manual = false, editing = manual) {
        close();
        const end = field.selectionEnd;
        if (!canSuggest(end)) return;
        const script = !wordingOnly && scriptContext(field.value, end);
        if (script) return void offerScript(script);
        if (suggestLora(editing)) return;
        const prefix = !wordingOnly && wildcardAt(field.value, end);
        ordinary = !prefix;
        if (wildcardOnly && ordinary) return;
        const found = prefix ? {} : findText(end, manual, editing);
        if (!found) return;
        open();
        if (prefix && !choices) {
            if (choices === undefined && !loading) loadWildcards();
            menu.textContent = loading ? "Loading wildcards…" : "Wildcard list unavailable. Restart ComfyUI and refresh.";
        } else showMatches(found, prefix, end);
        settle();
    }
    function showMatches(found, prefix, end) {
        const {words, prediction} = found;
        let matches = prediction?.terms ?? (prefix ? wildcardMatches(choices, prefix.query, suggestionLimit()) : []);
        if (words) matches = shareMenu(matches, words);
        else if (!matches.length) menu.textContent = choices.length ? "No matching wildcards" : "No wildcard files found";
        menu.append(...matches.map(name => matchOption(name, found, prefix, end)));
        for (const word of [...words?.words ?? [], words?.phrase]) {
            if (word) menu.append(wordOption(word, words.start, end));
        }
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
    field.addEventListener("click", () => {
        spaceEnd = undefined;
        suggest();
    });
    field.addEventListener("scroll", () => { if (menu.isConnected) position(); });
    // Punctuation closes up to the accepted word. Any other edit or caret move keeps the space.
    field.addEventListener("beforeinput", event => {
        if (event.inputType === "insertText" && /^[,.;:!?)\]}|]$/.test(event.data) && field.value[spaceEnd - 1] === " " &&
            field.selectionStart === spaceEnd && field.selectionEnd === spaceEnd) field.setRangeText("", spaceEnd - 1, spaceEnd, "end");
        spaceEnd = undefined;
    });
    field.addEventListener("input", event => {
        if (accepting || event.isComposing) return close();
        suggest(false, true);
    });
    field.addEventListener("keydown", event => {
        if (event.isComposing) return;
        if (/^(Arrow(Left|Right)|Home|End)$/.test(event.key)) spaceEnd = undefined;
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
