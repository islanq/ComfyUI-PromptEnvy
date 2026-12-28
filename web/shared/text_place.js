// Where text is on screen inside a text box, and menus that open beside it.
import { element } from "./components.js";

// What decides where each letter of a text box goes.
export const textStyles = ["fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing", "wordSpacing", "tabSize", "textIndent",
    "textTransform", "whiteSpace", "overflowWrap", "wordBreak", "direction", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft"];

// Measure an invisible copy of the text, since a text box can't say where its letters are.
function textBox(field, start, end) {
    const box = field.getBoundingClientRect(), style = getComputedStyle(field);
    // The canvas zoom scales a node's text box.
    const scale = box.width / field.offsetWidth || 1;
    const mark = element("mark", {textContent:field.value.slice(start, end) || "\u200b"});
    const copy = element("div", {}, field.value.slice(0, start), mark, field.value.slice(end));
    copy.style.cssText = "position:fixed;left:0;top:0;visibility:hidden;box-sizing:border-box;";
    for (const name of textStyles) copy.style[name] = style[name];
    copy.style.width = field.clientWidth + "px";
    document.body.append(copy);
    const text = mark.getBoundingClientRect(), from = copy.getBoundingClientRect();
    copy.remove();
    const inside = y => Math.max(box.top, Math.min(box.bottom, box.top + (field.clientTop - field.scrollTop + y - from.top) * scale));
    return {left:box.left + (field.clientLeft + text.left - from.left) * scale, top:inside(text.top), bottom:inside(text.bottom)};
}

// Open a menu under the text from start to end, or above it when there is no room below.
export function placeByText(menu, field, start, end) {
    const {left, top, bottom} = textBox(field, start, end);
    const fits = bottom + 6 + menu.offsetHeight <= innerHeight - 8;
    const above = top - 6 - menu.offsetHeight;
    menu.style.left = Math.max(4, Math.min(left, innerWidth - menu.offsetWidth - 6)) + "px";
    menu.style.top = (fits ? bottom + 6 : above >= 4 ? above : Math.max(4, innerHeight - menu.offsetHeight - 8)) + "px";
}
