// Windows and menus fade in and out. tokens.css holds the motion, and these wait for it or add it to boxes it can't reach.

// Wait until a closed window or menu has faded away.
export const faded = box => Promise.allSettled(box.getAnimations().map(item => item.finished));

// Take a closed window or menu off the page once it has faded, unless it opened again.
export async function removeFaded(box) {
    if (box.getAnimations().length) await faded(box);
    if (!box.open && !box.matches(":popover-open")) box.remove();
}

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// Bring in a box that is already on the page but shows something new.
export function appear(box) {
    if (!still()) box.animate([{opacity:0, translate:"0 6px"}, {}], {duration:180, easing:"cubic-bezier(.2, 0, 0, 1)"});
}

// Leave a fading copy of an open menu, for one that is refilled at once or changes into something else.
export function leaveCopy(box) {
    if (still()) return;
    const copy = box.cloneNode(true);
    copy.inert = true;
    copy.ariaHidden = "true";
    copy.popover = "manual";
    box.after(copy);
    copy.showPopover();
    copy.scrollTop = box.scrollTop;
    copy.animate([{}, {opacity:0}], 160).finished.finally(() => copy.remove());
    return copy;
}
