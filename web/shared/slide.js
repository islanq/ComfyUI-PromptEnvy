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

// Slide the sections of main when one is clicked open or closed.
export function slideSections(main) {
    main.addEventListener("click", event => {
        const section = event.target.closest("summary")?.parentElement;
        if (section?.parentElement !== main || event.defaultPrevented || event.target.closest("button, select, input, a")) return;
        event.preventDefault();
        const closing = section.open && !("closing" in section.dataset);
        slide(sections(main), () => {
            section.open = !closing;
            delete section.dataset.closing;
        }, closing && (() => {
            section.open = true;
            section.dataset.closing = "";
        }));
    });
}

// Slide a panel inside a section. The sections make room for it.
export function slidePanel(panel, change, undo) {
    const main = panel.closest("main");
    slide([panel, ...main ? sections(main) : []], change, undo);
}
