// Zen's title bar and generation settings. Each engine keeps its own values and limits.
import { element, setOptions } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { readRewrite, saveRewrite } from "./rewrite_store.js";
import { movableGrip } from "../shared/ui.js";

// Every setting in the order it is saved. Those with "on" are checkboxes.
const settings = {
    runs: {label:"Runs", row:"quick"},
    seed: {label:"AI seed", row:"basic"},
    random: {label:"Random", row:"basic", on:true},
    do_sample: {label:"Sample", row:"basic", on:true},
    thinking: {label:"Thinking", row:"quick", on:false},
    variation: {label:"Seeded wording variation", row:"basic", on:true},
    min_length: {label:"Min length", row:"advanced"},
    max_length: {label:"Max length", row:"advanced"},
    temperature: {label:"Temperature", row:"advanced", step:0.01},
    top_k: {label:"Top K", row:"advanced"},
    top_p: {label:"Top P", row:"advanced", step:0.001},
    min_p: {label:"Min P", row:"advanced", step:0.001},
    repetition_penalty: {label:"Repetition penalty", row:"advanced", step:0.01},
    presence_penalty: {label:"Presence penalty", row:"advanced", step:0.01},
};

// Default, lowest and highest value of each number. ComfyUI's model list can replace its own.
const sharedRanges = {runs:[1,1,8], seed:[-1,-1,2147483647], min_length:[0,0,4095]};
const localRanges = {...sharedRanges, max_length:[512,1,4096], temperature:[0.8,0,2], top_k:[40,1,1000],
    top_p:[0.95,0.001,1], min_p:[0.05,0,1], repetition_penalty:[1,0.1,3], presence_penalty:[0,-2,2]};
const comfyRanges = {...sharedRanges, max_length:[512,1,32768], temperature:[0.7,0.01,2], top_k:[64,0,1000],
    top_p:[0.95,0,1], min_p:[0.05,0,1], repetition_penalty:[1.05,0,5], presence_penalty:[0,0,5]};

// Thinking levels: saved name, label and token limit.
const levels = [["light", "Light", 512], ["medium", "Medium", 1536], ["heavy", "Heavy", 4096], ["cram", "Cram session", 12288]];

const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;

export function zenControls(panel, zen) {
    const {models} = zen;
    const grip = element("div", {className:"pe-zen-grip"}, icon("flower-lotus", "direct"), element("strong", {textContent:"Zen"}));
    panel.prepend(grip);
    zen.keepVisible = movableGrip(panel, grip);

    const rows = {
        basic: element("div", {className:"pe-zen-row"}),
        advanced: element("div", {className:"pe-zen-fields"}),
        quick: element("div", {className:"pe-zen-quick"}),
    };
    const sampling = samplingInputs(rows, models);
    const thinking = thinkingLevel(sampling, models);
    const native = nativeOptions();
    const lengths = element("small");
    const details = element("details", {}, element("summary", {}, icon("sliders-horizontal", "refine"),
        element("span", {textContent:"Generation settings"}), icon("caret-right")), rows.basic, rows.advanced, native.box, lengths);
    zen.querySelector(".pe-zen-input").append(element("div", {className:"pe-zen-options-panel"}, details));
    zen.querySelector("[data-generate]").after(rows.quick);

    // Show what the chosen model supports.
    zen.syncProvider = () => {
        const comfy = models.usesComfy();
        lengths.textContent = comfy ?
            "Native generation lengths count generated tokens." :
            "Lengths count generated tokens. MTP and reusable model state are unavailable.";
        sampling.sync();
        thinking.sync();
        native.sync(comfy, models.catalog()?.mtp || []);
    };
    zen.syncProvider();
    zen.nativeOptions = native.options;
    // The settings to generate with, or null after pointing out one that needs fixing.
    zen.sampling = () => {
        const problem = sampling.problem();
        if (problem) {
            details.open = true;
            problem.reportValidity();
            problem.setCustomValidity("");
            return null;
        }
        const {random, ...data} = sampling.used();
        return {...data, effort:thinking.effort()};
    };
}

// The inputs, filled from what was saved for the current engine.
function samplingInputs(rows, models) {
    const storeKey = () => models.usesComfy() ? "comfySampling" : "sampling";
    const read = () => readRewrite(storeKey()) || {};
    const save = () => saveRewrite(storeKey(), values());
    const inputs = {};
    for (const [name, {label, on, row, step = 1}] of Object.entries(settings)) {
        const input = inputs[name] = element("input", on === undefined ? {type:"number", required:true, step} : {type:"checkbox"});
        input.onchange = () => { if (input.checkValidity()) save(); };
        rows[row].append(element("label", {}, ...on === undefined ? [label, input] : [input, label]));
    }
    inputs.variation.title = "Use the AI seed to vary phrasing guidance in addition to token sampling";
    inputs.seed.oninput = () => { inputs.random.checked = inputs.seed.value === "-1"; };
    inputs.random.onchange = () => {
        if (inputs.random.checked || inputs.seed.value === "-1") inputs.seed.value = randomSeed();
        save();
    };
    const isHidden = name => inputs[name].parentElement.hidden;

    function values() {
        const found = {};
        for (const [name, input] of Object.entries(inputs))
            found[name] = input.type === "checkbox" ? input.checked : Number(input.value);
        // Keep the user's choice while a model decides it for them.
        if (inputs.thinking.disabled) found.thinking = read().thinking ?? false;
        return found;
    }

    let engine;
    function sync() {
        const comfy = models.usesComfy(), local = readRewrite("model")?.provider === "native";
        inputs.min_length.parentElement.hidden = comfy || !local;
        for (const name of ["top_k", "min_p", "repetition_penalty"]) inputs[name].parentElement.hidden = !comfy && !local;
        if (engine === comfy) return;
        engine = comfy;
        // The model list's seed range has no -1, which means random here.
        const listed = {...models.catalog()?.sampling, seed:sharedRanges.seed};
        const saved = read(), ranges = comfy ? {...comfyRanges, ...listed} : localRanges;
        for (const [name, input] of Object.entries(inputs)) {
            if (input.type === "checkbox") {
                input.checked = saved[name] ?? settings[name].on;
                continue;
            }
            const [value, min, max] = ranges[name];
            Object.assign(input, {min, max, value:saved[name] ?? value});
        }
    }

    // The first input that can't be used as it is.
    function problem() {
        const invalid = Object.values(inputs).find(input => !input.parentElement.hidden && !input.checkValidity());
        if (invalid || !inputs.do_sample.checked) return invalid;
        const greedy = Number(inputs.temperature.value) === 0 ? inputs.temperature :
            !models.usesComfy() && !isHidden("top_k") && Number(inputs.top_k.value) === 1 ? inputs.top_k : null;
        greedy?.setCustomValidity("Sampling needs temperature above zero and Top K above one. Or turn Sample off.");
        return greedy;
    }

    // The values to generate with. A random seed is picked now, and shown.
    function used() {
        if (inputs.random.checked || Number(inputs.seed.value) === -1) {
            inputs.seed.value = randomSeed();
            inputs.random.checked = true;
            save();
        }
        const data = {...values(), thinking:inputs.thinking.checked};
        if (isHidden("min_length")) data.min_length = 0;
        return data;
    }
    return {inputs, problem, read, sync, used};
}

// How long the model may think, shown while Thinking is on.
function thinkingLevel({inputs, read}, models) {
    const {thinking} = inputs;
    const name = element("output");
    const slider = element("input", {type:"range", min:0, max:levels.length - 1, step:1, ariaLabel:"Thinking level", oninput:show});
    slider.value = Math.max(0, levels.findIndex(([key]) => key === (readRewrite("thinkingEffort") ?? "medium")));
    const box = element("label", {className:"pe-thinking-level"}, slider, name);
    thinking.parentElement.after(box);
    thinking.addEventListener("change", show);
    const effort = () => levels[slider.value][0];

    function show() {
        const [key, label, tokens] = levels[slider.value];
        saveRewrite("thinkingEffort", key);
        name.textContent = label;
        slider.setAttribute("aria-valuetext", label);
        box.title = "Up to " + tokens.toLocaleString() + " tokens of thinking, then the model has to answer. Higher levels take longer and use more VRAM.";
        box.hidden = !thinking.checked;
    }
    // Some models always think, and some never do.
    function sync() {
        const support = models.thinking(), always = support === "always", never = support === "";
        thinking.disabled = always || never;
        thinking.checked = always || !never && (read().thinking ?? false);
        thinking.parentElement.title = never ? "This model can’t think before answering" :
            always ? "This model always thinks before answering" : "Let the model think before it answers";
        show();
    }
    return {effort, sync};
}

// Options that only ComfyUI's own text models have.
function nativeOptions() {
    const template = element("input", {type:"checkbox", checked:readRewrite("comfyTemplate") !== false,
        onchange:() => saveRewrite("comfyTemplate", template.checked)});
    const mtp = element("select", {onchange:() => saveRewrite("comfyMtp", mtp.value)});
    const mtpOption = element("label", {}, "MTP ", mtp);
    const box = element("div", {className:"pe-zen-native"}, element("label", {}, template, " Use default template"), mtpOption);
    function sync(comfy, modes) {
        const saved = readRewrite("comfyMtp");
        box.hidden = !comfy;
        setOptions(mtp, modes.map(mode => [mode, mode]));
        mtp.value = modes.includes(saved) ? saved : "auto";
        mtpOption.hidden = !modes.length;
    }
    return {box, sync, options:() => ({use_default_template:template.checked, mtp:mtp.value || "auto"})};
}
