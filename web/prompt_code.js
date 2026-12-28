// The colored layer behind a prompt field, and Ctrl/⌘ + ↑ or ↓ to change emphasis.
import { autocomplete } from "./autocomplete.js";
import { phraseMatches } from "./wording_store.js";

const pattern = /(^\s*#.*)|(<lora(?:-off)?:[^>\n]+>)|(__[\w./-]+?__|\{\{\w+\}\}|\$\{\w+\})|(\d+(?:\.\d+)?::|:[+-]?\d+(?:\.\d+)?(?=\)))|("(?:\\.|[^"\\\n])*"|\\[()])|([()])|([{}|])/gim;
// What each group of the pattern is, as shown on hover. Quoted and escaped text, group 4, stays plain.
const labels = {0:"Comment (skipped during resolution)", 1:"LoRA tag", 2:"Wildcard or input", 3:"Weight", 5:"Unmatched parenthesis", 6:"Choices"};

// Draw the field's text in color, with matching parentheses and wording suggestions marked.
export function highlight(field, layer) {
    const fragment = document.createDocumentFragment();
    const phrases = phraseMatches(field.value, field.dataset.wordingSide);
    const active = activeParenthesis(field), pairs = [];
    let offset = 0;
    // Add the text up to end, marking phrases that have better wording.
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

// Where the parenthesis next to the caret is, or the caret itself. -1 while text is selected or another field has focus.
function activeParenthesis(field) {
    const caret = document.activeElement === field && field.selectionStart === field.selectionEnd
        ? field.selectionStart : -1;
    if (field.value[caret - 1] === ")") return caret - 1;
    if (field.value[caret] === "(") return caret;
    return field.value[caret - 1] === "(" ? caret - 1 : caret;
}

// Put the colored layer behind a field. side turns on suggestions too. Returns a function that redraws the layer.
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
    // The layer is behind the field, so find the hovered token by position.
    field.onmousemove = event => {
        const token = Array.from(layer.children).find(span =>
            Array.from(span.getClientRects()).some(rect =>
                event.clientX >= rect.left && event.clientX <= rect.right &&
                event.clientY >= rect.top && event.clientY <= rect.bottom));
        field.title = token?.title ?? hint;
    };
    field.onkeydown = event => changeEmphasis(field, event);
    highlight(field, layer);
    return () => highlight(field, layer);
}

// Ctrl/⌘ + ↑ or ↓ changes the weight of the selected text by 0.1.
function changeEmphasis(field, event) {
    if (event.isComposing) return;
    const arrow = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
    if (!(event.ctrlKey || event.metaKey) || !arrow || field.selectionStart === field.selectionEnd) return;
    const selected = field.value.slice(field.selectionStart, field.selectionEnd);
    const match = selected.match(/^\(([\s\S]+):([+-]?\d+(?:\.\d+)?)\)$/);
    const weight = Number(match?.[2] ?? 1) + arrow / 10;
    if (!Number.isFinite(weight)) return;
    field.setRangeText("(" + (match?.[1] ?? selected) + ":" + Number(weight.toFixed(4)) + ")",
        field.selectionStart, field.selectionEnd, "select");
    field.dispatchEvent(new Event("input", {bubbles: true}));
    event.preventDefault();
    event.stopPropagation();
}
