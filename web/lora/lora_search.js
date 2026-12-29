import { button, element, markChoice } from "../shared/components.js";
import { browseLoras } from "./lora_browser.js";
import { freshLoraIndex, loraIndex } from "./lora_store.js";
import { removeFaded } from "../shared/fade.js";
import { placeByText } from "../shared/text_place.js";
import { loadUIStyles } from "../shared/ui.js";

// Offer LoRA names while one is typed inside a tag. The trigger button opens the browser instead.
export function loraSearch(field, api, limit, trigger, enableDragging, getContext) {
    const list = element("div", {className:"pe-suggestions", role:"listbox", ariaLabel:"Matching LoRAs"});
    const menu = element("div", {className:"pe-lora-search", popover:"auto"}, list);
    let session, selected = 0;
    // On the node, the list can open before any PromptEnvy window has loaded the styles.
    loadUIStyles();
    function close() {
        session = null;
        if (!menu.matches(":popover-open")) return;
        menu.hidePopover();
        removeFaded(menu);
    }
    menu.onbeforetoggle = e => {
        if (e.newState === "closed") {
            session = null;
            field.removeAttribute("aria-activedescendant");
        }
    };
    menu.ontoggle = e => { if (e.newState === "closed") removeFaded(menu); };
    function position() {
        if (session) placeByText(menu, field, session.start, field.selectionEnd);
    }
    function select(i) {
        const rows = list.children;
        selected = (i + rows.length) % rows.length;
        Array.from(rows).forEach((row, n) => {
            row.classList.toggle("pe-selected", n === selected);
        });
        markChoice(field, rows, selected);
        rows[selected].scrollIntoView({block:"nearest"});
    }
    function insert(path, comma) {
        if (!session || field.disabled || field.value !== session.text) return close();
        const {start, end, text, opening, weight, finished} = session;
        const suffix = text.slice(end);
        const separator = comma && !finished ? suffix.match(/^[ \t]*(?:,[ \t]*)?/)[0] : "";
        const tag = opening + path + weight + (comma && !finished ? ", " : "");
        close();
        field.focus();
        field.setRangeText(tag, start, end + separator.length, "end");
        field.dispatchEvent(new Event("input", {bubbles:true}));
    }
    async function render(query) {
        const current = session;
        list.textContent = "Loading LoRAs…";
        try {
            const items = await loraIndex(api);
            if (!session || session !== current || query !== session.query) return;
            const terms = query.toLowerCase().trim().split(/[\s/\\]+/).filter(Boolean);
            list.replaceChildren();
            const max = limit();
            for (const {key,path} of items) {
                if (!terms.every(term => key.includes(term))) continue;
                list.append(button(path, () => insert(path, true), {
                    onpointerdown:event => event.preventDefault(), onEnter:() => insert(path, false),
                }));
                if (list.childElementCount >= max) break;
            }
            if (list.childElementCount) select(0);
            else list.textContent = items.length ? "No matching LoRAs" : "No LoRAs in ComfyUI’s configured folders";
        } catch {
            if (session === current) list.textContent = "Could not read ComfyUI’s LoRA index. Reopen to retry.";
        }
    }
    function open(match, rest, finished) {
        const caret = field.selectionEnd;
        session = {text:field.value, start:caret - match[0].length, end:caret + (rest?.[0].length ?? 0), query:match[2], finished,
            opening:match[1], weight:/\d/.test(rest?.[2]) ? rest[2].replace(/>?$/, ">") : ":1.0>"};
        if (!menu.isConnected) (field.closest("dialog") || document.body).append(menu);
        menu.scrollTop = 0;
        if (!menu.matches(":popover-open")) menu.showPopover();
        position();
        render(session.query).then(position);
    }
    function keys(event) {
        if (!session || event.isComposing) return;
        const n = list.childElementCount;
        if (event.key === "Escape") { close(); field.focus(); }
        else if (n && event.key === "ArrowDown") select(selected + 1);
        else if (n && event.key === "ArrowUp") select(selected - 1);
        else if (n && event.key === "Enter") list.children[selected].onEnter();
        else if (n && event.key === "Tab" && !event.shiftKey) list.children[selected].click();
        else {
            if (["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) close();
            return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
    }
    if (trigger) trigger.onclick = event => {
        event.preventDefault();
        browseLoras(field, api, () => freshLoraIndex(api), enableDragging, {context:getContext()});
    };
    field.addEventListener("keydown", keys, true);
    field.addEventListener("blur", close);
    field.addEventListener("scroll", position);
    // Replace the name up to its colon and keep the weight. A finished tag only searches while it is being edited.
    return editing => {
        const match = field.value.slice(0, field.selectionEnd).match(/(<lora(?:-off)?:)([^:<>\r\n]*)$/i);
        const after = field.value.slice(field.selectionEnd);
        const finished = /^[^<>\n]*>/.test(after);
        const rest = after.match(finished ? /^([^:<>,\r\n]*)((?::[+-]?[\d.]*){0,2}>)/ : /^([^:<>,\s]*)((?::[+-]?[\d.]+){1,2})/);
        if (!match || (finished && !(editing && rest))) {
            close();
            return false;
        }
        open(match, rest, finished);
        return true;
    };
}
