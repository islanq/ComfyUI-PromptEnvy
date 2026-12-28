// What is known about the chosen model, and what can be done with it. picker is the shared object from model_picker.js.
import { button, element, field, iconSelect, setLabel, setOptions } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { abilitiesOf, abilityBadge, count, defaultBadge, seconds, size } from "./model_badges.js";
import { gpuPicker } from "./model_controls.js";
import { pathMode } from "./model_paths.js";
import { averageLengths, chosenModel, compliance, encoderTypeFor, saveEncoderType } from "./model_store.js";
import { readRewrite } from "./rewrite_store.js";

const heading = (text, name, kind) => element("strong", {}, icon(name, kind), text);
const paragraph = textContent => element("p", {textContent});
const small = textContent => element("small", {textContent});

export function modelDetails(picker) {
    const {jobs} = picker;
    const layers = element("input", {type:"number", max:256, onchange:saveDevice});
    const gpu = element("label", {}, "Run on ", layers);
    const device = gpuPicker(layers, readRewrite("model")?.layers ?? 0);
    const encoderType = field("select", "Encoder type", {onchange:saveEncoder,
        title:"How ComfyUI loads this encoder. Keep krea2 for Qwen3-VL."});
    const encoder = element("label", {}, "Encoder type ", iconSelect("text-aa", encoderType));
    const test = button("Test speed", () => jobs.testSpeed(picker.selected()), {icon:"lightning", kind:"refine", title:"Load this model, warm it up, then time a reply of up to 128 tokens"});
    const lock = button("", () => jobs.toggleLock(picker.selected()).then(() => lock.focus()), {title:"Protect this model from being deleted here"});
    const remove = button("Delete…", () => askDelete(picker, picker.selected(), remove), {icon:"trash", kind:"remove"});
    const actions = element("div", {className:"pe-model-options"}, gpu, encoder, test, lock, remove);
    const about = element("div", {className:"pe-model-about"});

    function saveDevice() {
        const current = chosenModel();
        if (current?.provider === "native") picker.save("model", {...current, layers:device.value()});
    }
    function saveEncoder() {
        const current = chosenModel();
        saveEncoderType(current.model, encoderType.value);
        picker.save("comfyModel", {...current, encoder_type:encoderType.value});
    }

    // Show where the chosen model runs, or how ComfyUI loads it.
    function sync() {
        const current = chosenModel();
        gpu.hidden = current?.provider !== "native";
        encoder.hidden = current?.provider !== "comfy";
        if (current?.provider === "comfy") encoderType.value = encoderTypeFor(current.model, picker.comfy.encoder_types);
        device.reset(readRewrite("model")?.layers ?? 0);
    }

    // The row is missing when the chosen model isn't in the list.
    function draw(row) {
        const current = chosenModel(), busy = !!picker.busy, locked = !!row?.locked;
        actions.hidden = !current;
        test.hidden = !row || row.writes === false;
        test.disabled = lock.disabled = busy;
        lock.hidden = remove.hidden = !isLocal(row);
        setLabel(lock, locked ? "lock-simple" : "lock-simple-open", locked ? "Locked" : "Unlocked");
        lock.setAttribute("aria-pressed", String(locked));
        remove.disabled = busy || locked;
        remove.title = locked ? "Unlock this model to delete it" : "";
        about.replaceChildren(...row ? describe(picker, row) : [paragraph(current ? current.model : "Choose a model to see what it’s good at.")]);
    }
    return {
        actions, draw, sync,
        listEncoderTypes:types => setOptions(encoderType, types.map(name => [name, name])),
        view:element("div", {className:"pe-model-details", role:"region", ariaLabel:"Model details"}, about, actions),
    };
}

const isLocal = row => ["native", "comfy"].includes(row?.provider);

function describe(picker, row) {
    const parts = [element("strong", {textContent:row.name})];
    if (row.path && pathMode() === "Always") parts.push(small(row.path));
    if (row.note) parts.push(paragraph(row.note));
    const calls = picker.defaultFor(row);
    const chips = [...calls.length ? [defaultBadge(calls)] : [], ...abilitiesOf(row).map(ability => abilityBadge(ability, true)),
        ...(row.strengths ?? []).map(text => element("span", {textContent:text}))];
    if (chips.length) parts.push(element("div", {className:"pe-model-chips"}, ...chips));
    const facts = [row.parameters && row.parameters + " parameters", row.quant, size(row.bytes),
        row.context && count(row.context) + " token context",
        row.vision_tensors != null && row.vision_tensors + " vision tensors" + (row.projector ? " in " + row.projector : "")].filter(Boolean);
    if (facts.length) parts.push(small(facts.join(" · ")));
    if (isLocal(row)) parts.push(heading("Speed on this computer", "lightning", "refine"), speedTable(row));
    parts.push(...replyFacts(row).map(paragraph));
    if (isLocal(row)) parts.push(heading("Hugging Face", "globe-simple", "keep"), ...cardParts(picker, row));
    return parts;
}

function speedTable({speeds = []}) {
    if (!speeds.length) return paragraph("Not measured yet. Times are averaged as you use it, or click Test speed.");
    const line = (tag, texts) => element("tr", {}, ...texts.map(textContent => element(tag, {textContent})));
    return element("table", {}, line("th", ["Task", "Runs on", "Average", "Tokens/s", "Loads in", "Runs"]),
        ...speeds.map(({kind, device, seconds:time, rate, load, runs}) => line("td", [kind, device, seconds(time), rate ?? "–", seconds(load) || "–", runs])));
}

// How long its replies and thinking are, and how often it ignored instructions.
function replyFacts(row) {
    const facts = [];
    if (row.lengths?.length) {
        const {runs, words, characters} = averageLengths(row.lengths);
        facts.push("Average reply · " + words.toLocaleString() + " words · " + characters.toLocaleString() + " characters (" + runs + (runs === 1 ? " reply)" : " replies)"));
    }
    if (row.thoughts?.length) facts.push("Average think time · " + row.thoughts.map(({kind, device, think, runs, stopped}) =>
        kind + " " + seconds(think) + (device === row.thoughts[0].device ? "" : " on " + device) + (stopped ? " (stopped at the limit in " + stopped + " of " + runs + ")" : "")).join(" · "));
    const {total, missed} = compliance(row);
    if (total) facts.push(missed + " of " + total + (total === 1 ? " reply" : " replies") + " marked for not following instructions");
    return facts;
}

// What Hugging Face says about this file, or a button to look it up.
function cardParts(picker, row) {
    const {card} = row;
    const again = button(card ? "Check again" : "Look up", () => picker.jobs.lookup(row), {disabled:!!picker.busy, icon:"magnifying-glass", kind:"keep",
        title:"Searches huggingface.co by file name, then accepts only a repository that lists this file’s exact SHA-256."});
    if (!card) return [paragraph("See its published description, licence and popularity."), again];
    if (card.missing) return [paragraph("No repository found with this exact file. Checked " + card.checked + "."), again];
    const facts = [card.license && "Licence " + card.license, card.downloads != null && count(card.downloads) + " downloads a month",
        card.likes != null && count(card.likes) + " likes", card.updated && "Updated " + card.updated].filter(Boolean);
    const link = repo => element("a", {href:"https://huggingface.co/" + repo, target:"_blank", rel:"noopener noreferrer", textContent:repo});
    const parts = [element("p", {}, link(card.repo), " · exact match")];
    if (card.base) parts.push(element("p", {}, "Based on ", link(card.base)));
    parts.push(small(facts.join(" · ")));
    if (card.text) parts.push(element("blockquote", {textContent:card.text, title:"From the model card, written by its publisher"}));
    parts.push(element("small", {className:"pe-model-hash", textContent:"SHA-256 " + card.digest}), again);
    return parts;
}

// Ask before deleting a model's files, then return to the button that asked.
function askDelete(picker, row, opener) {
    const {files, bytes} = row.contents;
    const what = (files > 1 ? files + " files, " : "") + size(bytes);
    const view = element("dialog", {className:"pe-model-confirm", ariaLabel:"Delete model", onclose:() => { view.remove(); opener.focus(); }},
        element("strong", {}, icon("trash", "remove"), "Delete " + row.name + "?"),
        ...(row.path && pathMode() !== "Never" ? [small(row.path)] : []),
        paragraph(row.recycles ? what + " will move to the Recycle Bin. You can restore it from there until the bin is emptied." :
            what + " will be deleted permanently. This can’t be undone."),
        paragraph("Workflows and other apps that use this model will stop working."),
        element("div", {}, button("Cancel", () => view.close(), {autofocus:true}),
            button("Delete", () => { view.close(); picker.jobs.remove(row); }, {icon:"trash", className:"pe-button-danger"})));
    // Escape closes only this question, not the dashboard behind it.
    view.addEventListener("keydown", event => event.stopPropagation());
    picker.box.append(view);
    view.showModal();
}
