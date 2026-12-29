// Opens the selection menu from a prompt field: by selecting text, by shortcut or with the button that opens Zen.
import { button } from "../shared/components.js";
import { generate } from "./rewrite_generate.js";

export function watchField(tools, field, side, preview) {
    addZenLauncher(tools, field, side, preview);
    // Zen that is fading away no longer counts as open.
    const show = () => { if (!tools.zen || !tools.panel.matches(":popover-open")) tools.select(field, side, preview); };
    const isActive = () => tools.active?.field === field;
    const isDragging = watchDrag(tools.dialog, field, show);
    field.addEventListener("select", () => {
        const closed = tools.dismissed;
        tools.dismissed = null;
        // The same words are still selected after the menu closes.
        if (closed?.field === field && closed.original === field.value && closed.start >= field.selectionStart && closed.end <= field.selectionEnd &&
            field.value.slice(field.selectionStart, field.selectionEnd).trim() === closed.original.slice(closed.start, closed.end)) return;
        if (!isDragging()) show();
    });
    field.addEventListener("input", () => { if (isActive()) tools.close(); });
    field.addEventListener("keydown", e => {
        if (e.ctrlKey && e.shiftKey && e.code === "KeyR" && field.selectionStart !== field.selectionEnd) {
            e.preventDefault();
            e.stopPropagation();
            show();
            if (isActive()) generate(tools, "Rewrite");
        } else if (isActive()) {
            // Escape closes this menu, not the window behind it too.
            if (e.key === "Escape") e.preventDefault();
            tools.close();
            tools.dismissed = null;
        }
    });
}

// Wait for the pointer to lift before showing the menu, even outside the field. Returns whether a drag is under way.
function watchDrag(dialog, field, show) {
    let dragging = false;
    field.addEventListener("pointerdown", event => {
        if (event.button !== 0) return;
        dragging = true;
        const finish = up => {
            if (up.pointerId !== event.pointerId) return;
            dragging = false;
            window.removeEventListener("pointerup", finish, true);
            window.removeEventListener("pointercancel", finish, true);
            if (up.type === "pointerup") requestAnimationFrame(() => {
                if (!dialog.open || !field.isConnected) return;
                if (field.selectionStart !== field.selectionEnd) field.focus({preventScroll:true});
                show();
            });
        };
        window.addEventListener("pointerup", finish, true);
        window.addEventListener("pointercancel", finish, true);
    });
    return () => dragging;
}

// Add the button that opens Zen at the cursor or with the selected text. A quick prompt uses all of its text instead of the cursor.
function addZenLauncher(tools, field, side, preview) {
    const {quick, zenButton} = tools;
    const launch = quick ?
        button("Local AI", open, {className:"pe-check", icon:"robot", kind:"direct", title:"Open Zen with the selected text or the full prompt"}) :
        button("Vision", open, {icon:"eye", kind:"direct", title:"Vision · Open Zen at the cursor or with the selected text"});
    const selectionRange = () => [field.selectionStart, field.selectionEnd];
    // Pressing the button can clear the selection, so remember it.
    let pressedSelection;
    launch.onpointerdown = event => {
        if (event.button === 0) pressedSelection = {value:field.value, range:selectionRange()};
    };
    launch.onpointercancel = () => { pressedSelection = null; };
    launch.onmousedown = event => {
        if (event.button === 0) event.preventDefault();
    };
    function open(e) {
        e.preventDefault();
        let range = e.detail && pressedSelection?.value === field.value ? pressedSelection.range : selectionRange();
        pressedSelection = null;
        if (quick && range[0] === range[1]) range = [0, field.value.length];
        field.focus();
        tools.select(field, side, preview, {allowEmpty:true, range});
        if (tools.active?.field === field && !tools.zen) zenButton.click();
        if (!quick) {
            const refs = tools.zen?.querySelector("details:has([data-strip])");
            if (refs) refs.open = true;
        }
    }
    if (quick) field.previousElementSibling.append(launch);
    else field.closest("label")?.querySelector("output")?.before(launch);
}
