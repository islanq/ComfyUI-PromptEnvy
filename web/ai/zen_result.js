// Zen's right side: text as the model writes it, then the finished choices.
import { button, setLabel } from "../shared/components.js";
import { thinkingBox } from "./model_controls.js";
import { readRewrite, saveRewrite } from "./rewrite_store.js";
import { contextPreview, dingControls } from "./zen_controls.js";

export function resultView(tools, zen) {
    const {models, quick, status, surrounding} = tools;
    const caption = zen.querySelector(".pe-zen-output > .pe-zen-caption"), tokens = caption.querySelector("small");
    const output = zen.querySelector(".pe-zen-output > textarea");
    const list = zen.querySelector(".pe-zen-options");
    const [, append, replace] = zen.querySelectorAll(".pe-zen-actions button");
    const context = contextPreview(output, quick ? "quickContextualView" : "contextualView", surrounding,
        () => context.render(output.value || null, tools.active));
    context.render(null);
    if (!quick) context.row.dataset.launchHidden = "";
    setLabel(append, "text-indent", "Append");
    setLabel(replace, "swap", "Replace");
    append.before(status);
    const thinking = thinkingView();
    caption.after(thinking.view);
    const dings = dingControls(models, status);
    zen.querySelector(".pe-zen-ding").append(...dings.controls);

    // Show a choice without selecting it.
    function show(review, index) {
        const {choices, notes, reasoning, selected, sent} = review;
        review.displayed = index;
        dings.show(sent[selected]);
        output.value = choices[index];
        context.render(choices[index], tools.active);
        output.scrollTop = 0;
        for (const [i, card] of [...list.children].entries()) {
            card.dataset.preview = String(i === index);
            card.setAttribute("aria-pressed", String(i === selected));
        }
        thinking.show(reasoning[index]);
        zen.refreshTokens = () => {
            tokens.textContent = (index === selected ? "Selected " : "Preview ") +
                (index + 1) + " / " + choices.length + " · " + notes[index].textContent;
            tokens.title = tokens.textContent;
        };
        zen.refreshTokens();
    }

    function render(review) {
        if (!review) list.replaceChildren();
        list.parentElement.hidden = !review || (review.choices.length < 2 && !tools.panel.classList.contains("pe-launch"));
        replace.disabled = append.disabled = !review;
        output.value = tokens.textContent = "";
        context.render(null);
        thinking.show();
        dings.show(review?.sent[review.selected]);
        if (!review) return;
        const {choices, apply} = review;
        append.hidden = review.protected;
        replace.onclick = () => apply(choices[review.selected], false);
        append.onclick = () => apply(choices[review.selected], true);
        list.onmouseleave = () => show(review, review.selected);
        // Replies can arrive one at a time, so keep the cards already there.
        for (let i = list.children.length; i < choices.length; i++) list.append(choiceCard(review, i, show));
        show(review, review.displayed ?? review.selected);
    }

    // Text from a reply that isn't finished. A note says why, once it won't be.
    zen.showLive = ({thought, answer}, note = "") => {
        output.value = answer;
        thinking.show(thought, !answer && !note);
        if (tokens.textContent !== note) tokens.textContent = tokens.title = note;
        context.render(answer || null, tools.active);
        for (const box of [output, context.view]) box.scrollTop = box.scrollHeight;
    };
    return {render, boxes:[output, context.view], showSurroundings() { context.enabled.checked = true; }};
}

// A card that shows its choice on hover or focus, and selects it when pressed.
function choiceCard(review, i, show) {
    const {choices, seeds} = review, first = choices.indexOf(choices[i]);
    const card = button(choices[i]);
    card.dataset.choice = "Choice " + (i+1) + (seeds[i] == null ? "" : " · Seed " + seeds[i]) +
        (first === i ? "" : " · Same as " + (first+1));
    const preview = () => { if (review.displayed !== i) show(review, i); };
    const choose = () => {
        review.selected = i;
        show(review, i);
    };
    card.addEventListener("mouseenter", preview);
    card.addEventListener("pointerover", preview);
    card.addEventListener("focus", preview);
    card.addEventListener("pointerdown", e => { if (e.button === 0 && e.pointerType === "mouse") choose(); });
    card.addEventListener("click", choose);
    return card;
}

// The model's thoughts, in a box that stays open or closed as it was left.
function thinkingView() {
    const view = thinkingBox("");
    view.open = readRewrite("thinkingOpen") === true;
    view.ontoggle = () => saveRewrite("thinkingOpen", view.open);
    return {view, show(text = "", working = false) {
        const [summary, box] = view.children;
        view.hidden = !text;
        const words = text.trim().split(/\s+/).length;
        summary.textContent = working ? "Thinking… " + words + (words === 1 ? " word" : " words") : "Model thinking";
        box.textContent = text;
        if (working) box.scrollTop = box.scrollHeight;
    }};
}
