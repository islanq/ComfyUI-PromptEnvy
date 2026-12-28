// A phone-style magnifier that follows the pointer while text is being selected in a PromptEnvy window.
import { element } from "./components.js";

export const magnifierSetting = "PromptEnvy.Windows.Magnifier";
const boxes = "textarea, .pe-zen-context-result, .pe-thinking div";
const zoom = 1.7;
// What decides where each letter of a text box goes.
export const textStyles = ["fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing", "wordSpacing", "tabSize", "textIndent",
    "textTransform", "whiteSpace", "overflowWrap", "wordBreak", "direction", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft"];

// Return the text, the selected range and the end being dragged.
function selected(box) {
    if (box.matches("textarea")) {
        const {value:text, selectionStart:start, selectionEnd:end, selectionDirection} = box;
        return {text, start, end, caret:selectionDirection === "backward" ? start : end};
    }
    const selection = getSelection();
    if (!box.contains(selection.anchorNode) || !box.contains(selection.focusNode)) return;
    const offset = (node, index) => {
        const range = document.createRange();
        range.setStart(box, 0);
        range.setEnd(node, index);
        return range.toString().length;
    };
    const anchor = offset(selection.anchorNode, selection.anchorOffset), caret = offset(selection.focusNode, selection.focusOffset);
    return {text:box.textContent, start:Math.min(anchor, caret), end:Math.max(anchor, caret), caret};
}

export function setupMagnifier(enabled) {
    document.addEventListener("pointerdown", down => {
        const box = down.target.closest?.(boxes), dialog = box?.closest('dialog[class*="pe-"]');
        // Phones and tablets already have their own.
        if (!dialog || down.button !== 0 || down.pointerType === "touch" || !enabled()) return;
        const copy = element("div");
        const lens = element("div", {className:"pe-magnifier", popover:"manual", ariaHidden:"true"}, copy);
        const watching = new AbortController();
        let point = down, moved = false, frame;

        function draw() {
            frame = null;
            const now = selected(box);
            if (!now || now.start === now.end) return lens.remove();
            const {text, start, end, caret} = now;
            const marker = element("i"), mark = element("mark", {textContent:text.slice(start, end)});
            copy.replaceChildren(text.slice(0, start), ...(caret === start ? [marker, mark] : [mark, marker]), text.slice(end));
            if (!lens.isConnected) {
                const style = getComputedStyle(box);
                for (const name of textStyles) copy.style[name] = style[name];
                copy.style.width = box.clientWidth + "px";
                dialog.append(lens);
                lens.showPopover();
            }
            copy.style.transform = `translate(${lens.clientWidth / 2 - marker.offsetLeft * zoom}px, ${
                lens.clientHeight / 2 - (marker.offsetTop + marker.offsetHeight / 2) * zoom}px) scale(${zoom})`;
            const above = point.clientY - lens.offsetHeight - 34;
            lens.style.left = Math.max(6, Math.min(point.clientX - lens.offsetWidth / 2, innerWidth - lens.offsetWidth - 6)) + "px";
            lens.style.top = (above < 6 ? point.clientY + 34 : above) + "px";
        }
        function update() {
            // The browser updates the selection after the pointer event.
            if (moved) frame ??= requestAnimationFrame(draw);
        }
        function stop() {
            watching.abort();
            cancelAnimationFrame(frame);
            lens.remove();
        }
        const options = {capture:true, signal:watching.signal};
        document.addEventListener("pointermove", event => {
            if (event.pointerId !== down.pointerId) return;
            if (!event.buttons) return stop();
            moved ||= Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 4;
            point = event;
            update();
        }, options);
        document.addEventListener("selectionchange", update, options);
        for (const type of ["pointerup", "pointercancel", "dragstart"]) document.addEventListener(type, stop, options);
        window.addEventListener("blur", stop, {signal:watching.signal});
    }, true);
}
