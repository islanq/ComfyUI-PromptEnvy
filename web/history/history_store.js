// Recorded prompts, what they teach suggestions, and tracked jobs. Keep DOM code in the other history files and dashboard.js.
import { envyWarn } from "../shared/console.js";
import { queuedDirector } from "../director/director_snapshot.js";
import { Predictions } from "./predictions.js";
import { rankContext } from "./recommendations.js";
import { postJSON, queuedJob, readReply } from "../shared/requests.js";
import { savedAt } from "../shared/save_notice.js";
import { countTokens, countWords, wordCounter } from "../editor/token_store.js";

export const recordId = "PromptEnvy.History.Record";
export const weightId = "PromptEnvy.History.Learning";
let recent = [];
let personalIndexes = new WeakMap();
let predictions, loading;
globalThis.window?.addEventListener("promptenvy-history-changed", () => {
    personalIndexes = new WeakMap();
    predictions = undefined;
});

export async function request(api, method, data = {}) {
    const reading = method === "GET";
    const url = "/promptenvy/history" + (reading ? "?" + new URLSearchParams(data) : "");
    const response = await (reading ? api.fetchApi(url, {}) : postJSON(api, url, data, {method}));
    const result = await readReply(response, "History request failed");
    if (method === "PATCH" || ["import", "personal_train"].includes(data.action) ||
        (data.action === "wording" && ["save", "import"].includes(data.operation)) ||
        (data.action === "preference" && data.winner !== undefined)) savedAt(response);
    if (method === "DELETE" || method === "PATCH" || data.action === "import" ||
        (data.action === "preference" && data.winner !== undefined))
        window.dispatchEvent(new Event("promptenvy-history-changed"));
    return result;
}

// Learn every recorded prompt the first time a prompt field needs it, and again after history changes.
// Returns a promise only when this call started the loading.
export function loadPredictions(api) {
    if (predictions) return;
    const learning = predictions = {positive:new Predictions(), negative:new Predictions()};
    return loading = request(api, "GET", {texts:1}).then(texts => {
        for (const side of ["positive", "negative"]) for (const text of texts[side]) learning[side].add(text);
    }).catch(error => envyWarn("Could not load history for predictions", error));
}

// Everything learned from one side of the history, once it has loaded.
export async function historyWording(api, side) {
    loadPredictions(api);
    await loading;
    return predictions[side];
}

export function predictWords(side, left, limit, eager, community) {
    return predictions?.[side]?.suggest(left, limit, eager, community);
}

export function personalIndex(node, side) {
    return personalIndexes.get(node)?.[side];
}

export async function trainPersonal(api, node, side) {
    const indexes = personalIndexes;
    const result = await request(api, "POST", {action:"personal_train", side});
    if (indexes !== personalIndexes) throw Error("History changed. Train again.");
    indexes.set(node, {...indexes.get(node), [side]:result});
}

export function forgetPersonal(node, side) {
    delete personalIndexes.get(node)?.[side];
}

let revision = 0;

export async function refreshLearning(app, api, warn) {
    const current = ++revision;
    recent = [];
    if (!Number(app.ui.settings.getSettingValue(weightId))) return;
    try {
        const {entries} = await request(api, "GET");
        if (current !== revision) return;
        recent = entries.filter(e => !e.rating || e.rating >= 3).map(entry => {
            const row = {models: entry.context?.models || [],
                boost: 1 + Number(!!entry.preferred) + Number(!!entry.favorite) + Number(entry.rating >= 4)};
            for (const side of ["positive", "negative"]) {
                row[side] = new Set(entry[side].toLowerCase().replaceAll("_", " ")
                    .split(/[,\n]/).map(s => s.trim())
                    .filter(s => /^[\p{L}\p{N}][\p{L}\p{N} '-]{1,47}$/u.test(s)).slice(0, 64));
            }
            return row;
        });
    } catch {
        warn("Could not load history for suggestions.");
    }
}

export function learned(app, side, used, add, upstream = new Set(), context = {}) {
    const weight = Number(app.ui.settings.getSettingValue(weightId)) / 100;
    if (!weight) return [];
    const rows = rankContext(recent, side, used, upstream, context);
    for (const row of rows) add(row.tag, weight * row.score, row);
    return rows;
}

const pendingWrites = new Map();

export function historyImageUrl(api, {filename, subfolder, type, archive}) {
    if (archive) return api.apiURL("/promptenvy/image-archive?" + new URLSearchParams({history:"1", digest:archive}));
    return api.apiURL("/view?" + new URLSearchParams({filename, subfolder, type:type || "output"}));
}

export function runContext(graph, outputs, source) {
    const parents = new Map(), children = new Map();
    for (const [id, node] of Object.entries(graph)) {
        const inputs = Object.values(node.inputs || {}).filter(v =>
            Array.isArray(v) && v.length === 2 && Number.isInteger(v[1]) && Object.hasOwn(graph, v[0]));
        parents.set(id, inputs.map(v => String(v[0])));
        for (const [parent] of inputs) {
            const key = String(parent);
            if (!children.has(key)) children.set(key, []);
            children.get(key).push(id);
        }
    }
    function walk(edges, start) {
        const seen = new Set(start);
        for (const id of seen) for (const next of edges.get(id) || []) seen.add(next);
        return seen;
    }
    const models = new Set(), loras = new Set(), clips = new Set();
    const clipNodes = new Set();
    function followClip(inputs) {
        for (const [key, link] of Object.entries(inputs)) {
            if (/^clip(?:_?\d+)?$/i.test(key) && Array.isArray(link) && Object.hasOwn(graph, link[0]))
                clipNodes.add(String(link[0]));
        }
    }
    // Director clients are linked by name, so their encoder branches have no wire to the director.
    const roots = [source];
    const director = graph[source]?.inputs;
    if (director?.broadcast === true) {
        for (const [id, node] of Object.entries(graph)) {
            if (node.class_type === "EnvyousClient" && node.inputs?.mode === "Envyous Client" &&
                String(node.inputs.director ?? "Main").trim() === String(director.director ?? "Main").trim())
                roots.push(id);
        }
    }
    const downstream = walk(children, roots);
    const images = [];
    const imageKeys = new Set();
    const inputLoaders = new Set(["LoadImage", "LoadImageMask", "LoadImageOutput", "EnvyLoadImageURL"]);
    function referenceOnly(id, visiting = new Set()) {
        const node = graph[id];
        if (!node || visiting.has(id)) return false;
        if (inputLoaders.has(node.class_type) || /^LoadImage(?:From|Batch|Resize)/i.test(node.class_type)) return true;
        const links = Object.entries(node.inputs || {}).filter(([, value]) =>
            Array.isArray(value) && value.length === 2 && Object.hasOwn(graph, value[0]));
        if (links.some(([name]) => /latent|samples/i.test(name))) return false;
        const images = links.filter(([name]) => /^(?:(?:input|source|reference)_)?(?:images?|pixels)(?:_?\d+)?$/i.test(name));
        const next = new Set([...visiting, id]);
        return images.length > 0 && images.every(([, [parent]]) => referenceOnly(String(parent), next));
    }
    for (const id of downstream) {
        if (!outputs[id]?.images?.length || referenceOnly(id)) continue;
        for (const image of outputs[id]?.images || []) {
            if (!["output", "temp"].includes(image?.type) || typeof image.filename !== "string" || images.length >= 64) continue;
            const item = {filename:image.filename, subfolder:image.subfolder || "", type:image.type};
            const key = JSON.stringify(item);
            if (imageKeys.has(key)) continue;
            imageKeys.add(key);
            images.push(item);
        }
    }
    for (const id of walk(children, roots)) followClip(graph[id]?.inputs || {});
    // An adapter can carry a CLIP from a loader upstream of the prompt.
    for (const id of roots) {
        const seen = new Set();
        let adapter = graph[id]?.inputs?.adapter;
        while (Array.isArray(adapter) && !seen.has(adapter[0])) {
            seen.add(adapter[0]);
            const inputs = graph[adapter[0]]?.inputs;
            if (!inputs) break;
            if (inputs.clip) {
                followClip(inputs);
                break;
            }
            adapter = inputs.adapter;
        }
    }
    for (const id of clipNodes) {
        const inputs = graph[id].inputs || {};
        followClip(inputs);
        for (const [key, value] of Object.entries(inputs)) {
            if (typeof value !== "string" || !value.trim() || value.length > 1000) continue;
            if (/^(clip_name|text_encoder_name)_?\d*$/i.test(key)) clips.add(value);
            if (key === "ckpt_name") clips.add("Embedded · " + value);
        }
    }
    for (const id of walk(parents, downstream)) {
        const inputs = graph[id]?.inputs || {};
        if (["PromptEnvyApplyLoRAs", "EnvyAdaptationLoader"].includes(graph[id]?.class_type)) {
            for (const name of outputs[id]?.promptenvy_applied || []) {
                if (typeof name === "string" && name.length <= 1024) loras.add(name);
            }
        }
        for (const key of ["ckpt_name", "unet_name", "lora_name"]) {
            const value = inputs[key];
            if (typeof value === "string" && value.trim())
                (key === "lora_name" ? loras : models).add(value);
        }
    }
    return {clips:[...clips].slice(0,64), models:[...models].slice(0,64), loras:[...loras].slice(0,64), images};
}

// Save the runs a node reports. Context is added once the job finishes.
export function recordRuns(app, api, node, message, warn) {
    if (!app.ui.settings.getSettingValue(recordId)) return;
    for (const [i, json] of (message?.promptenvy ?? []).entries()) {
        const item = JSON.parse(json);
        if (message.promptenvy_picks?.[i]) item.picks = message.promptenvy_picks[i];
        item.run = message.promptenvy_run[i];
        const saved = node.properties.promptEnvyOriginal;
        if (item.locked && saved) item.templates = {positive: saved.positive, negative: saved.negative};
        const write = request(api, "POST", item);
        pendingWrites.set(item.run, write);
        write.then(() => {
            for (const side of ["positive", "negative"]) {
                predictions?.[side].add(item[side]);
                predictions?.[side].add(item.templates?.[side]);
            }
            return refreshLearning(app, api, warn);
        })
            .catch(() => warn("Could not save prompt history."))
            .finally(() => {
                if (pendingWrites.get(item.run) === write) pendingWrites.delete(item.run);
            });
    }
}

export function trackJobs(app, api, warn) {
    const jobs = new Map();
    const enabled = () => app.ui.settings.getSettingValue(recordId);
    api.addEventListener("executed", ({detail}) => {
        const runs = detail.output?.promptenvy_run;
        if (!enabled() || !detail.prompt_id || !Array.isArray(runs)) return;
        if (!jobs.has(detail.prompt_id)) jobs.set(detail.prompt_id, new Set());
        for (const run of runs) jobs.get(detail.prompt_id).add(run);
        if (jobs.size > 100) jobs.delete(jobs.keys().next().value);
    });
    for (const event of ["execution_error", "execution_interrupted"])
        api.addEventListener(event, ({detail}) => jobs.delete(detail.prompt_id));
    api.addEventListener("execution_success", async ({detail}) => {
        const id = detail.prompt_id, runs = jobs.get(id);
        jobs.delete(id);
        if (!runs || !enabled()) return;
        try {
            // ComfyUI emits success just before publishing the queue's history record.
            for (const delay of [150, 500, 1500]) {
                await new Promise(resolve => setTimeout(resolve, delay));
                if (!enabled()) return;
                const job = await queuedJob(api, id);
                if (!job?.prompt?.[2] || !job.outputs) continue;
                for (const [node, output] of Object.entries(job.outputs)) {
                    for (const run of output.promptenvy_run || []) {
                        if (!runs.has(run)) continue;
                        await pendingWrites.get(run);
                        if (!enabled()) return;
                        const context = runContext(job.prompt[2], job.outputs, node);
                        try {
                            context.snapshot = queuedDirector(job, node);
                            await request(api, "POST", {action:"context", run, context});
                        } catch (error) {
                            delete context.snapshot;
                            await request(api, "POST", {action:"context", run, context});
                            warn("Director snapshot unavailable. " + error.message);
                        }
                    }
                }
                await refreshLearning(app, api, warn);
                return;
            }
        } catch (error) { envyWarn("history", error); }
        warn("Could not attach generation details to prompt history.");
    });
}

export async function wordingOptions(api, text, side, days = "all") {
    const {options} = await request(api, "POST", {action:"alternatives", text, side, days});
    return options;
}

export async function wordingCounts(api, app, text, options) {
    const texts = [text, ...options.map(o => o.text)];
    const family = app.ui.settings.getSettingValue("PromptEnvy.Tokens.Encoder") || wordCounter;
    if (family === wordCounter) return {unit:"words", note:"Full prompt words", counts:texts.map(item => countWords(item).words)};
    const filename = app.ui.settings.getSettingValue("PromptEnvy.Tokens.SentencePieceFile") || "";
    let counts;
    try {
        counts = await countTokens(api, {texts, family, filename}, AbortSignal.timeout(15000));
    } catch { /* Alternatives still work without the configured tokenizer. */ }
    return {unit:"tokens", note:family + (counts ? " · Full prompt tokens" : " · Token counts unavailable"),
        counts:counts?.map(item => item.tokens)};
}
