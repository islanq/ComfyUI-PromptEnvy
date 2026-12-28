// Local models: choices, filters, ranking, measurements and prompt tests.
// Keep DOM code in the other model files and prompt_tests.js.
import { generateLocalAI, readRewrite, requestLocalAI, saveRewrite } from "./rewrite_store.js";

export const unusable = "Can’t write text";
export const shortName = name => name.replace(/\.(?:gguf|safetensors|sft)$/i, "");
export const fileName = path => path.split(/[\\/]/).pop();
const onHost = row => ["native", "comfy"].includes(row.provider);

// [label, tooltip, test]. A model must have every checked ability and match any checked file type.
export const abilityFilters = [
    ["Sees images", "Reads reference images", row => row.vision === "ready"],
    ["Thinking", "Can think before answering, or always does", row => !!row.thinking],
    ["Tool calling", "Trained to call tools", row => row.tools],
    ["MTP", "Includes multi-token prediction layers", row => row.mtp],
    ["Locked", "Protected from deletion here", row => row.locked],
];
export const typeFilters = [
    ["GGUF", "GGUF files", row => row.provider === "native" && row.backend !== "transformers"],
    ["ComfyUI", "ComfyUI text encoders", row => row.provider === "comfy"],
    ["Folders", "Model folders, which run on CPU", row => row.backend === "transformers"],
];

export function passesFilters(row, checked) {
    const types = typeFilters.filter(([label]) => checked.has(label));
    return abilityFilters.every(([label, , has]) => !checked.has(label) || has(row)) && (!types.length || types.some(([, , has]) => has(row)));
}

// Keys of the abilities a model has.
export function abilityKeys(row) {
    const has = {vision:row.vision === "ready", projector:row.vision === "projector", thinking:row.thinking === "switch",
        reasoning:row.thinking === "always", tools:row.tools};
    return row.writes === false ? [] : Object.keys(has).filter(key => has[key]);
}

export async function askModel(api, body) {
    const response = await requestLocalAI(api, body, {cache:"no-store"});
    return readReply(response);
}

async function readReply(response) {
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "Request failed (HTTP " + response.status + ").");
    return data;
}

export const usesComfy = () => readRewrite("engine") === "comfy";
const savedLayers = () => readRewrite("model")?.layers ?? 0;

// The model chosen for Zen and the selection menu.
export function chosenModel() {
    const saved = readRewrite(usesComfy() ? "comfyModel" : "model");
    return saved?.model ? saved : null;
}

export function saveModel(key, value) {
    saveRewrite("engine", key === "comfyModel" ? "comfy" : "local");
    saveRewrite(key, value);
}

// Each encoder keeps its own type.
export function encoderTypeFor(model, types) {
    types ??= [];
    const saved = readRewrite("encoderTypes")?.[model];
    return types.includes(saved) ? saved : types.includes("krea2") ? "krea2" : types[0] ?? "";
}

export function saveEncoderType(model, type) {
    saveRewrite("encoderTypes", {...readRewrite("encoderTypes"), [model]:type});
}

export function chooseModel({provider, model, vision}, {native, comfy}) {
    if (provider === "comfy")
        return saveModel("comfyModel", {provider, model, encoder_type:encoderTypeFor(model, comfy.encoder_types), vision});
    saveModel("model", {provider, model, vision, label:native.entries?.[model]?.label ?? model,
        layers:savedLayers(), context:readRewrite("model")?.context});
}

// GGUF files, model folders and ComfyUI encoders on this computer as dashboard rows.
export function hostRows(native, comfy) {
    return [...(native.models ?? []).map(model => {
        const entry = native.entries?.[model] ?? {};
        return {...entry, provider:"native", model, name:entry.path ? fileName(entry.path) : entry.label ?? model,
            writes:entry.writes !== false && entry.role !== "Embedding"};
    }), ...(comfy.models ?? []).map(model => ({...comfy.details?.[model], provider:"comfy", model,
        name:fileName(model), path:comfy.paths?.[model]}))];
}

// The model each local script call uses by default. Names match as they do in script_local.py.
export function scriptModels(rows, settings) {
    const plain = name => (name ?? "").replaceAll("\\", "/").toLowerCase();
    return [["local.textGen", "comfy", "TextModel"], ["local.ggufGen", "native", "GGUFModel"]].map(([call, provider, key]) => {
        const saved = settings.getSettingValue("PromptEnvy.Scripts." + key) || "", wanted = plain(saved);
        const usable = rows.filter(row => row.provider === provider &&
            (provider === "comfy" || row.backend === "llama_cpp" && row.role !== "Embedding"));
        const file = row => plain(provider === "native" ? row.path : row.model);
        const exact = usable.filter(row => wanted && [plain(row.model), file(row)].includes(wanted));
        const found = exact.length ? exact : usable.filter(row => !wanted || fileName(file(row)) === wanted);
        return {call, saved, row:found.length === 1 ? found[0] : undefined};
    });
}

// Bring saved choices up to date with the models that were found.
export function reconcileChoices(native, comfy) {
    // Keep the type chosen before each encoder had its own.
    const chosen = readRewrite("comfyModel");
    if (chosen?.model && chosen.encoder_type && !readRewrite("encoderTypes")?.[chosen.model]) saveEncoderType(chosen.model, chosen.encoder_type);
    // Drop a saved choice whose file is gone.
    const local = readRewrite("model");
    if (native.models && local?.provider === "native" && !native.models.includes(local.model)) saveRewrite("model", null);
    if (comfy.models && chosen?.model && !comfy.models.includes(chosen.model)) saveRewrite("comfyModel", {...chosen, model:""});
}

export function placeFor(row) {
    const value = savedLayers();
    return row.provider === "comfy" ? "ComfyUI" : value === -1 ? "GPU" : value ? value + " GPU layers" : "CPU";
}

// Prefer a speed test over everyday replies, and the chosen device over others.
export function speedOf(row) {
    const place = placeFor(row);
    const rank = speed => (speed.kind === "Speed test" ? 2 : 0) + (speed.device === place ? 1 : 0);
    return (row.speeds ?? []).filter(speed => ["Speed test", "Text"].includes(speed.kind)).sort((a, b) => rank(b) - rank(a))[0];
}

export const familyOf = row => row.writes === false ? unusable : row.family || "Other";
export const compareFamilies = (a, b) =>
    (a === unusable) - (b === unusable) || (a === "Other") - (b === "Other") || a.localeCompare(b, undefined, {numeric:true});

export const modelOrders = {
    name:(a, b) => a.name.localeCompare(b.name),
    speed:(a, b) => (speedOf(b)?.rate ?? 0) - (speedOf(a)?.rate ?? 0) ||
        (speedOf(a)?.seconds ?? 1e9) - (speedOf(b)?.seconds ?? 1e9) || modelOrders.name(a, b),
    size:(a, b) => (a.bytes ?? Infinity) - (b.bytes ?? Infinity) || modelOrders.name(a, b),
};

// Model folders run on CPU only, which can take minutes each.
export const untestedModels = rows => rows.filter(row => onHost(row) && row.backend !== "transformers" &&
    !row.speeds?.some(speed => speed.kind === "Speed test" && speed.device === placeFor(row)));

// Send a model a test. Gives up after five minutes.
export async function testModel(api, row, body, signal, types) {
    return readReply(await generateLocalAI(api, {...body, provider:row.provider, model:row.model,
        ...(row.provider === "comfy" ? {encoder_type:encoderTypeFor(row.model, types)} : {layers:savedLayers()})}, () => {},
        {cache:"no-store", signal:AbortSignal.any([signal, AbortSignal.timeout(300000)])}));
}

// Replies counted for a model and how many were marked for ignoring instructions.
export function compliance({replies = [], dings = []}) {
    return {total:replies.reduce((sum, reply) => sum + reply.count, 0), missed:dings.length};
}

export function averageLengths(lengths) {
    const runs = lengths.reduce((sum, item) => sum + item.runs, 0);
    const average = key => Math.round(lengths.reduce((sum, item) => sum + item[key] * item.runs, 0) / runs);
    return {runs, words:average("words"), characters:average("characters")};
}

// Color shows where a model ran, so it never changes with rank or filters.
export const placeOf = device => ["GPU", "ComfyUI"].includes(device) ? device : "CPU or partial GPU";

// One entry per model and device. Loading doesn't depend on the task, so it combines them all.
export function speedEntries(rows, by, kind, higher) {
    return rows.flatMap(row => {
        const speeds = (row[{think:"thoughts", words:"lengths"}[by] ?? "speeds"] ?? []).filter(speed => by === "words" || (by === "load" ? speed.loads : speed.kind === kind && speed[by]));
        return [...Map.groupBy(speeds, speed => speed.device)].map(([device, group]) => {
            const weight = speed => by === "load" ? speed.loads : speed.runs;
            const runs = group.reduce((sum, speed) => sum + weight(speed), 0);
            return {row, device, runs, characters:group[0].characters, id:row.id + device, place:placeOf(device),
                value:group.reduce((sum, speed) => sum + speed[by] * weight(speed), 0) / runs,
                recent:group.flatMap(speed => speed.recent ?? []).map(run => run[by]).filter(Boolean)};
        });
    }).sort((a, b) => higher ? b.value - a.value : a.value - b.value);
}

// Every setting that counted replies or outcomes used, for comparing them.
export const replySettings = (rows, key) =>
    [...new Set(rows.flatMap(row => (row[key] ?? []).flatMap(reply => Object.keys(reply.settings))))].sort();

const settingValue = by => item => by === "Model" ? "" : item.settings[by] ?? "Not used";

// One entry per model, or per model and value of the chosen setting.
export function errorEntries(rows, by) {
    const valueOf = settingValue(by);
    return rows.flatMap(row => [...Map.groupBy(row.replies ?? [], valueOf)].map(([value, group]) => {
        const total = group.reduce((sum, reply) => sum + reply.count, 0), missed = (row.dings ?? []).filter(ding => valueOf(ding) === value).length;
        return {row, value, total, missed, rate:missed / total};
    })).sort((a, b) => by !== "Model" && a.row.name.localeCompare(b.row.name) || b.rate - a.rate || b.total - a.total);
}

// Zen generations kept and replies flagged, per model or per model and value of the chosen setting.
// Sorting adds five kept and five passed over to each, so a few lucky tries don't beat a long record.
export function keptEntries(rows, by) {
    return rows.flatMap(row => [...Map.groupBy(row.outcomes ?? [], settingValue(by))].map(([value, group]) => {
        const {Tries:tries = 0, Replies:replies = 0, Kept:kept = 0, ...flags} = group.reduce((sums, {kind, count}) => ({...sums, [kind]:(sums[kind] ?? 0) + count}), {});
        return {row, value, tries, replies, kept, flags, flagged:Object.values(flags).reduce((sum, count) => sum + count, 0)};
    })).sort((a, b) => (b.kept + 5) / (b.tries + 10) - (a.kept + 5) / (a.tries + 10));
}

const claims = {
    rate:["writes fastest", "tokens per second"], seconds:["replies soonest", "seconds on average"], load:["loads quickest", "seconds"],
    think:["thinks for the shortest time", "seconds"], words:["writes the longest replies", "words on average"],
};
export const amount = value => value < 10 ? value.toFixed(1) : String(Math.round(value));

// What a chart shows, in a sentence and a detail. items are its entries, best first, or worst first for errors.
export function chartAnswer(measure, items) {
    const several = new Set(items.map(item => item.row.id)).size > 1;
    const early = (whole, noun) => whole < 10 ? "Fewer than 10 " + noun + " so far, so treat this as a first impression." : "";
    if (!items.length) return {text:"", detail:""};
    if (measure === "kept") {
        const item = items.find(({kept}) => kept);
        if (!item) return {text:"You haven’t kept a reply from these models yet", detail:""};
        const name = shortName(item.row.name) + (item.value && " for “" + item.value + "”"), count = item.kept + " of " + item.tries + " generations";
        return {text:several ? "You keep " + name + " most often: " + count : name + ": you kept " + count, detail:early(item.tries, "generations")};
    }
    const [first] = items, name = shortName(first.row.name);
    if (measure === "errors") {
        if (!first.missed) return {text:"No reply from these models was marked for ignoring instructions", detail:""};
        const about = name + (first.value && " with “" + first.value + "”"), count = first.missed + " of " + first.total + " replies";
        return {text:several ? about + " ignores instructions most often: " + count : about + ": " + count + " ignored instructions", detail:early(first.total, "replies")};
    }
    if (measure === "tests") {
        const score = first.mean.toFixed(2) + " similarity";
        return {text:several ? name + " comes closest to what you expected: " + score : name + ": " + score + " to what you expected", detail:first.setup};
    }
    const [claim, unit] = claims[measure], sees = measure === "rate" && items.find(({row}) => row.vision === "ready");
    return {text:name + (several ? " " + claim : "") + ": " + amount(first.value) + " " + unit,
        detail:sees && sees.row !== first.row ? "Fastest that sees images: " + shortName(sees.row.name) + ", " + amount(sees.value) + " " + unit + "." : ""};
}

// Temperatures separated by commas, or none when any is out of range.
export function testTemperatures(text) {
    const values = [...new Set(text.split(",").map(part => part.trim()).filter(Boolean).map(Number))];
    return values.some(value => !(value >= 0 && value <= 2)) ? [] : values;
}

// One job per model, thinking mode, temperature and test. thinking is "off", "on" or "both".
export function testJobs(rows, tests, temperatures, thinking) {
    // Model folders run on CPU only, which can take minutes for each reply.
    const usable = rows.filter(row => onHost(row) && row.writes !== false && row.backend !== "transformers");
    return usable.flatMap(row => {
        const modes = row.thinking === "switch" ? {off:[false], on:[true], both:[false, true]}[thinking] : [false];
        return modes.flatMap(mode => temperatures.flatMap(temperature => tests.map(test =>
            ({row, name:test.name, body:{test:test.id, temperature, thinking:mode}}))));
    });
}

// Scored replies for the shown models and tests, and their average per model and settings, best first.
export function testScores(rows, results, tests, embedder) {
    const names = new Map(tests.map(test => [test.id, test]));
    const found = rows.flatMap(row => results.filter(result => result.file === row.path && names.has(result.test) && result.embedder === embedder && result.score != null)
        .map(result => ({...result, row, setup:Object.entries(result.settings).map(([key, value]) => key + " " + value).join(" · ")})));
    const groups = [...Map.groupBy(found, result => result.row.id + result.setup).values()].map(group => ({
        ...group[0], group, mean:group.reduce((sum, result) => sum + result.score, 0) / group.length, extras:group.filter(result => result.extra).length,
    })).sort((a, b) => b.mean - a.mean);
    return {names, found, groups};
}

// Finish each model before loading the next, then score its replies together.
// Returns how many replies finished and what failed.
export async function runTestJobs(jobs, {reply, score, hidden, signal, progress}) {
    const stopped = () => hidden() || signal.aborted;
    const failures = [];
    let tried = 0, finished = 0;
    for (const [row, group] of Map.groupBy(jobs, job => job.row)) {
        const ids = [];
        for (const job of group) {
            if (stopped()) break;
            progress(++tried, job);
            try { ids.push((await reply(job)).id); }
            catch (error) {
                if (signal.aborted) break;
                failures.push(row.name + " · " + job.name + " · " + error.message);
                // The model itself failed, so its other tests would too.
                break;
            }
        }
        finished += ids.length;
        if (ids.length) await score(ids, failures);
        if (stopped()) break;
    }
    return {finished, failures};
}
