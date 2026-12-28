// Slides boxes to a new size, for sections that open and close beside each other.
const motion = {duration:260, easing:"cubic-bezier(.4, 0, .2, 1)", fill:"both"};
let settle;

// change() gives the boxes their new size. When it hides something, undo() shows it again until the slide ends.
export function slide(boxes, change, undo) {
    const heights = () => boxes.map(box => box.getBoundingClientRect().height + "px");
    const from = heights();
    settle?.();
    change();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const to = heights();
    if (undo) undo();
    const frame = height => ({height, minHeight:height, maxHeight:height, flex:"none", overflow:"clip"});
    const slides = boxes.map((box, i) => box.animate([frame(from[i]), frame(to[i])], motion));
    settle = () => {
        settle = undefined;
        if (undo) change();
        for (const item of slides) item.cancel();
    };
    slides[0].onfinish = () => settle();
}

const sections = main => [...main.querySelectorAll(":scope > details:not([hidden])")];

// Slide the sections of a window when they are clicked open or closed.
export function slideSections(dialog) {
    dialog.addEventListener("click", event => {
        const section = event.target.closest("summary")?.parentElement;
        if (!section || event.defaultPrevented || event.target.closest("button, select, input, a")) return;
        event.preventDefault();
        const closing = section.open && !("closing" in section.dataset);
        // The editor's main sections share its height, so they move together.
        const boxes = section.matches(".pe-editor > main > details") ? sections(section.parentElement) : [section];
        slide(boxes, () => {
            section.open = !closing;
            delete section.dataset.closing;
        }, closing && (() => {
            section.open = true;
            section.dataset.closing = "";
        }));
        if (!closing) keepInView(section);
    });
}

// Scroll along with a section as it opens, so what it shows isn't below the edge.
function keepInView(section) {
    section.scrollIntoView({block:"nearest"});
    if (section.getAnimations().length) requestAnimationFrame(() => keepInView(section));
}

// Slide a panel inside a section. The sections make room for it.
export function slidePanel(panel, change, undo) {
    const main = panel.closest("main");
    slide([panel, ...main ? sections(main) : []], change, undo);
}
