// The model dashboard: GGUF files, ComfyUI text encoders and inference servers, for the selection menu and Zen.
// Its parts are the list (model_list.js), the chosen model's details (model_details.js), the charts (model_analytics.js)
// and the lookups and tests (model_jobs.js). They share one picker object.
import { button, element, field, iconSelect, searchBox, setLabel, setOptions } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { providers } from "./local_ai.js";
import { modelAnalytics } from "./model_analytics.js";
import { size } from "./model_badges.js";
import { modelDetails } from "./model_details.js";
import { modelJobs } from "./model_jobs.js";
import { modelList } from "./model_list.js";
import { askModel, chooseModel, chosenModel, fileName, hostRows, reconcileChoices, saveModel, scriptModels, shortName, untestedModels, usesComfy } from "./model_store.js";
import { readRewrite, saveRewrite } from "./rewrite_store.js";

const textSizes = [80, 90, 100, 115, 130, 150, 175, 200];

export function modelPicker(api, settings, changed, closed) {
    const note = element("small", {role:"status"});
    const box = element("div", {className:"pe-model-picker", hidden:true, role:"group", ariaLabel:"Choose a model"});
    // native and comfy are the last replies listing this computer's models, and rows is what the list shows.
    const picker = {
        api, box, note, choose, load, render, save, selected,
        ask:body => askModel(api, body),
        native:{}, comfy:{}, rows:[], busy:false, loading:false, testing:null,
        // The script calls that use this model by default.
        defaultFor:row => defaults.filter(item => item.row === row).map(({call}) => call),
    };
    const jobs = picker.jobs = modelJobs(picker);
    const list = picker.list = modelList(picker);
    const details = modelDetails(picker);
    const analytics = picker.analytics = modelAnalytics({choose, test:jobs.testMissing, open:openDetails, forget:jobs.forget,
        ask:picker.ask, runPrompts:jobs.runPrompts, size});

    const source = field("select", "Model source", {onchange:() => load()});
    setOptions(source, [["This computer", "host"], ...providers.filter(([, id]) => id !== "native")]);
    const charts = button("Analytics", () => {
        charting = !charting;
        if (charting) list.widen();
        render();
    }, {icon:"chart-bar", kind:"refine", title:"Compare speed, kept replies, errors and prompt tests"});
    // The charts keep the filters behind a button that names them.
    const filter = button("Filter", () => { filtering = !filtering; render(); }, {title:"Choose which models the charts compare"});
    const rescan = picker.rescan = button("Rescan", () => load(true), {icon:"arrows-clockwise", kind:"keep", title:"Look for new models"});
    const lookupAll = picker.lookupAll = button("Look up all", jobs.lookupMissing,
        {icon:"globe-simple", kind:"keep", title:"Match every model on Hugging Face. Sends searches based on file names, never your files."});
    const defaultLine = element("div", {className:"pe-model-defaults"});
    const main = element("div", {className:"pe-model-main"}, list.view, details.view);
    box.append(
        element("div", {className:"pe-model-source"}, iconSelect("cpu", source), searchBox(list.search), list.sorting, filter, charts, textSize(picker),
            rescan, lookupAll, button("Done", closed, {icon:"check-circle", className:"pe-button-accept"})),
        defaultLine, list.filters, list.families, main, analytics.view, note);
    box.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        closed();
    });
    let charting = false, filtering = false, scan = 0, listed, defaults = [];

    function selected() {
        const current = chosenModel();
        return picker.rows.find(row => row.id === current?.provider + ":" + current?.model);
    }
    // The chosen model's facts, or what was saved with it when it isn't listed.
    function abilities() {
        const current = chosenModel();
        return (current?.provider === "comfy" ? picker.comfy.details : picker.native.entries)?.[current?.model] ?? current;
    }
    function choose(row) {
        chooseModel(row, picker);
        sync();
    }
    function save(key, value) {
        saveModel(key, value);
        sync();
    }
    // Show the saved choice here, and tell the menu or Zen.
    function sync() {
        details.sync();
        render();
        changed();
    }
    function render() {
        const current = selected();
        drawDefaults();
        main.hidden = list.sorting.hidden = rescan.hidden = charting;
        analytics.view.hidden = filter.hidden = !charting;
        lookupAll.hidden = charting || listed !== "host";
        charts.setAttribute("aria-pressed", String(charting));
        const found = list.draw(current), [name, ...others] = list.narrowed();
        list.families.hidden = !picker.rows.length || charting && !filtering;
        list.filters.hidden ||= charting && !filtering;
        setLabel(filter, "funnel", "Filter" + (others.length ? " · " + (others.length + 1) : name ? " · " + name : ""), "refine");
        filter.setAttribute("aria-expanded", String(filtering));
        if (charting) analytics.draw(found, current, untestedModels(found).length, !!picker.testing, picker.busy,
            picker.rows.filter(row => row.role === "Embedding"));
        details.draw(current);
    }
    // Only this computer's models can be a default. Nothing is shown for a list that didn't load.
    function drawDefaults() {
        const {native, comfy} = picker;
        defaults = listed === "host" ? scriptModels(picker.rows, settings).filter(({call}) => (call === "local.textGen" ? comfy : native).models) : [];
        defaultLine.hidden = charting || !defaults.length;
        defaultLine.replaceChildren(icon("brackets-curly", "direct"), "Script defaults", ...defaults.map(({call, saved, row}) =>
            element("span", {}, call + " · ", element("strong", {textContent:row ? shortName(row.name) : saved ? saved + " (choose again)" : "Not set"}),
                row && !saved ? " (the only one)" : "")));
    }
    // Leave the charts and show this model in the list.
    function openDetails(row) {
        charting = false;
        choose(row);
        const item = list.buttonFor(row.id);
        item?.scrollIntoView({block:"center"});
        item?.focus();
    }

    // List the models of the chosen source. A newer call replaces one that is still waiting.
    async function load(refresh = false) {
        const revision = ++scan, server = source.value;
        rescan.disabled = picker.loading = true;
        note.textContent = "Looking for models…";
        const errors = [];
        const attempt = async provider => {
            try { return await picker.ask({provider, action:"models", refresh}); }
            catch (error) { errors.push(error.message); return {}; }
        };
        const replies = await Promise.all((server === "host" ? ["native", "comfy"] : [server]).map(attempt));
        if (revision !== scan) return;
        picker.loading = false;
        let found;
        if (server === "host") {
            const [native, comfy] = replies;
            Object.assign(picker, {native, comfy});
            found = hostRows(native, comfy);
            details.listEncoderTypes(comfy.encoder_types ?? []);
            reconcileChoices(native, comfy);
        } else {
            const {models = [], details = {}} = replies[0];
            found = models.map(model => ({...details[model], provider:server, model, name:model}));
        }
        picker.rows = found.map(row => ({...row, id:row.provider + ":" + row.model}));
        listed = server;
        note.textContent = errors.join(" ");
        rescan.disabled = picker.busy;
        sync();
    }
    function toggle(open = box.hidden) {
        box.hidden = !open;
        if (!open) return;
        filtering = false;
        const provider = readRewrite("model")?.provider;
        source.value = !usesComfy() && provider && provider !== "native" ? provider : "host";
        list.reset();
        // Reload to pick up times recorded since the list was last shown.
        if (listed !== source.value) picker.rows = [];
        if (!picker.busy) load();
        render();
        list.search.focus();
    }
    // The chosen model's name, where it runs and whether it sees images.
    function summary() {
        const current = chosenModel();
        if (!current) return "Choose a model";
        const {provider, model, label, layers} = current;
        const name = provider === "native" ? picker.native.entries?.[model]?.path ?? label?.split(" · ")[1] ?? model : model;
        const place = provider === "comfy" ? "ComfyUI" : provider !== "native" ? providers.find(([, id]) => id === provider)?.[0] :
            layers === -1 ? "GPU" : layers > 0 ? layers + " GPU layers" : "CPU";
        return [shortName(fileName(name)), place, abilities()?.vision === "ready" ? "sees images" : ""].filter(Boolean).join(" · ");
    }
    return {
        actions:details.actions, box, config:chosenModel, ding:jobs.ding, keep:jobs.keep, load, render, summary, sync, toggle, usesComfy,
        catalog:() => picker.comfy,
        projectors:() => picker.native.projectors ?? {},
        // "ready", "projector", "" for text only, or undefined when unknown.
        vision:() => abilities()?.vision,
        // "switch", "always", "" for no thinking, or undefined when unknown.
        thinking:() => abilities()?.thinking,
    };
}

// Buttons that make the dashboard's text smaller or larger.
function textSize({box, note}) {
    const smaller = button("A−", () => resize(-1), {ariaLabel:"Smaller text", title:"Smaller text"});
    const larger = button("A+", () => resize(1), {ariaLabel:"Larger text", title:"Larger text"});
    function resize(step) {
        const now = Math.max(0, textSizes.indexOf(readRewrite("modelText") ?? 100));
        const next = Math.min(textSizes.length - 1, Math.max(0, now + step)), percent = textSizes[next];
        if (step) {
            saveRewrite("modelText", percent);
            note.textContent = "Text size " + percent + "%";
        }
        box.style.zoom = percent / 100;
        smaller.disabled = !next;
        larger.disabled = next === textSizes.length - 1;
    }
    resize(0);
    return element("span", {className:"pe-model-text", role:"group", ariaLabel:"Text size"}, smaller, larger);
}
