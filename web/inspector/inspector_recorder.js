// Records what ComfyUI reports about each queued job: which nodes ran, which were cached and how long they took.
// Live diagnostics never modify queue inputs or cache keys.
import { scopeRun, summarize, workflowIdentity } from "./inspector_nodes.js";
import { live, saveRun } from "./inspector_store.js";
import { queuedJob } from "../shared/requests.js";
import { imageURL } from "../nodes/textgen_outputs.js";

export const monitorSetting = "PromptEnvy.History.MonitorCache";
const keptRuns = 12;

export function setupInspector(api, settings, toggleChanged, app) {
    if (settings) addMonitorSetting(settings, toggleChanged);
    const comfy = {api, app};
    const listen = (event, handle) => api.addEventListener(event, ({detail}) => handle(detail));
    listen("execution_start", detail => begin(comfy, detail));
    listen("progress_state", detail => recordProgress(comfy, detail));
    listen("executing", detail => recordExecuting(comfy, detail));
    listen("execution_cached", detail => {
        const run = findRun(detail?.prompt_id);
        if (!run) return;
        markCached(run, detail, Date.now());
        live.redraw();
    });
    listen("b_preview_with_metadata", detail => {
        const run = findRun(detail?.jobId);
        if (!run || detail.displayNodeId == null) return;
        const id = String(detail.displayNodeId);
        run.previews.set(id, (run.previews.get(id) ?? 0) + 1);
    });
    listen("promptenvy-display-restored", detail => {
        const run = findRun(detail.prompt_id);
        if (!run) return;
        run.restored.add(String(detail.node));
        live.redraw();
    });
    listen("executed", detail => {
        const run = findRun(detail?.prompt_id);
        if (!run) return;
        const count = detail.output?.images?.length;
        run.delivered.set(String(detail.node), (detail.envyRecovered ? "Recovered" : "Received") +
            (count ? " · " + count + " image(s)" : ""));
        live.redraw();
    });
    listen("execution_success", detail => finish(comfy, detail, "Completed"));
    listen("execution_error", detail => finish(comfy, detail, "Failed"));
    listen("execution_interrupted", detail => finish(comfy, detail, "Interrupted"));
}

function addMonitorSetting(settings, toggleChanged) {
    const name = "Start seed and cache monitoring automatically";
    settings.addSetting({id:monitorSetting, name, type:"boolean", defaultValue:false,
        tooltip:"Record observed jobs in your profile on startup. Start and Stop in the inspector affect this session.",
        onChange(enabled) {
            live.recording = enabled === true;
            toggleChanged(monitorSetting, name, live.recording);
            live.redraw();
        }});
    live.recording = settings.getSettingValue(monitorSetting) === true;
}

const findRun = id => live.runs.find(run => run.id === id);

// Start recording a job, or return its run if it already has one.
function begin(comfy, detail) {
    if (!live.recording || !detail?.prompt_id) return;
    const existing = findRun(detail.prompt_id);
    if (existing) return existing;
    live.activeId = detail.prompt_id;
    const startedAt = Date.now();
    const workflow = detail.workflow_id ? workflowIdentity({id:detail.workflow_id}) : "";
    const run = {id:live.activeId, startedAt, startedClock:performance.now(), workflow,
        time:new Date(startedAt).toLocaleString(), cached:new Set(), started:new Set(), timings:new Map(), timestamps:new Map(),
        delivered:new Map(), previews:new Map(), restored:new Set(), state:"Running"};
    live.runs.unshift(run);
    live.runs.length = Math.min(keptRuns, live.runs.length);
    live.redraw();
    void watchHistory(comfy, run);
    return run;
}

// Newer ComfyUI versions report the state of every node at once.
function recordProgress(comfy, detail) {
    const states = Object.entries(detail?.nodes || {});
    const run = findRun(detail?.prompt_id) ??
        (states.some(([, item]) => item.state === "running") ? begin(comfy, detail) : null);
    if (!run || run.state !== "Running") return;
    const now = performance.now();
    let changed = false;
    for (const [id, item] of states) {
        if (item.state === "running") {
            const timing = startNode(run, id);
            if (timing.progressStart == null) {
                timing.progress = true;
                timing.progressStart = now;
                delete timing.legacyStart;
                changed = true;
            }
        } else if (["finished", "pending", "error"].includes(item.state)) {
            changed = finishProgress(run.timings.get(id), now) || changed;
        }
    }
    if (changed) live.redraw();
}

// Older versions report only the node that starts, so the next one ends its timing.
function recordExecuting(comfy, detail) {
    // Comfy's frontend may normalize the payload to just a node ID.
    const run = findRun(detail?.prompt_id ?? live.activeId) ?? begin(comfy, detail);
    const id = typeof detail === "object" ? detail?.node : detail;
    if (!run || run.state !== "Running") return;
    const current = id == null ? null : String(id);
    if (run.currentNode === current) return;
    const now = performance.now();
    closeTiming(run, now);
    if (current == null) return;
    const timing = startNode(run, current);
    if (!timing.progress) timing.legacyStart = now;
    run.currentNode = current;
    live.redraw();
}

function startNode(run, id) {
    run.started.add(id);
    if (!run.timestamps.has(id)) run.timestamps.set(id, Date.now());
    if (!run.timings.has(id)) run.timings.set(id, {order:run.timings.size + 1});
    return run.timings.get(id);
}

function finishProgress(timing, now) {
    if (timing?.progressStart == null) return false;
    timing.duration = (timing.duration ?? 0) + Math.max(0, now - timing.progressStart);
    delete timing.progressStart;
    return true;
}

function closeTiming(run, now) {
    const timing = run.timings.get(run.currentNode);
    if (timing && timing.legacyStart != null && !timing.progress) {
        timing.duration = (timing.duration ?? 0) + Math.max(0, now - timing.legacyStart);
        delete timing.legacyStart;
    }
    run.currentNode = null;
}

// Note the nodes ComfyUI skipped because their results were cached. A node keeps the first time it was seen.
function markCached(run, detail, time) {
    for (const value of detail.nodes || []) {
        const id = String(value);
        run.cached.add(id);
        if (!run.timestamps.has(id) && Number.isFinite(time)) run.timestamps.set(id, time);
    }
}

const getHistory = (api, id) => queuedJob(api, id, {cache:"no-store", signal:AbortSignal.timeout(5000)});

// Check the queue history every few seconds, in case the event that ends the run is missed.
async function watchHistory(comfy, run) {
    while (live.runs.includes(run) && run.state === "Running") {
        await new Promise(resolve => setTimeout(resolve, 3000));
        if (!live.runs.includes(run) || run.state !== "Running") return;
        try {
            const job = await getHistory(comfy.api, run.id);
            const ending = job?.status && jobEnding(job.status);
            if (!ending) continue;
            await finish(comfy, {prompt_id:run.id, node_id:ending.failedNode}, ending.state, job);
            return;
        } catch { /* Retry after a temporary history request failure. */ }
    }
}

// How a job in the history ended, or nothing while it is still running.
function jobEnding({completed, status_str, messages}) {
    const events = messages || [];
    const interrupted = events.some(([event]) => event === "execution_interrupted");
    const failedNode = events.find(([event]) => event === "execution_error")?.[1]?.node_id;
    if (!completed && !["success", "error"].includes(status_str) && !interrupted) return;
    return {failedNode, state:interrupted ? "Interrupted" : status_str === "error" ? "Failed" : "Completed"};
}

// End a run, then complete and save it from the queue history.
// A job that came from the history ended at an unknown time, so its open timings are dropped.
async function finish(comfy, detail, state, historyJob) {
    const run = findRun(detail?.prompt_id);
    if (!run || run.state !== "Running") return;
    if (live.activeId === run.id) live.activeId = null;
    const now = performance.now();
    closeTiming(run, now);
    if (!historyJob) run.duration = now - run.startedClock;
    for (const timing of run.timings.values()) {
        if (historyJob) delete timing.progressStart;
        else finishProgress(timing, now);
    }
    run.state = state;
    run.failed = String(detail.node_id ?? "");
    live.redraw();
    for (const delay of [200, 600, 1500]) {
        await new Promise(resolve => setTimeout(resolve, delay));
        if (!live.runs.includes(run)) return;
        try {
            const job = historyJob ?? await getHistory(comfy.api, run.id);
            if (!job?.prompt?.[2]) continue;
            const label = completeRun(comfy, run, job);
            void saveRun(comfy.api, run, run.workflow, label);
            live.redraw();
            return;
        } catch { /* Queue history can appear after the terminal event. */ }
    }
    run.unavailable = true;
    void saveRun(comfy.api, run, run.workflow);
    live.redraw();
}

// Fill in the server's times, the nodes and their outputs. Returns the workflow's name.
function completeRun({api, app}, run, job) {
    const graph = job.prompt[2], messages = job.status?.messages || [];
    useServerTimes(run, messages);
    for (const [event, detail] of messages) if (event === "execution_cached") markCached(run, detail, detail.timestamp);
    run.workflow = workflowIdentity(job.prompt[3]?.extra_pnginfo?.workflow, graph);
    const label = workflowLabel(app, run.workflow);
    run.nodes = summarize(graph);
    scopeRun(run, job.prompt[4]);
    if (job.outputs) for (const [id, row] of run.nodes) {
        const images = job.outputs[id]?.images, count = images?.length;
        if (images?.[0]?.filename && row.type === "PreviewImage") row.url = imageURL(api, images[0]);
        if (count || row.type === "PreviewImage") row.saved = count ?? 0;
    }
    return label;
}

function useServerTimes(run, messages) {
    const start = messages.find(([event]) => event === "execution_start")?.[1]?.timestamp;
    const end = messages.find(([event]) =>
        ["execution_success", "execution_error", "execution_interrupted"].includes(event))?.[1]?.timestamp;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return;
    run.startedAt = start;
    run.time = new Date(start).toLocaleString();
    run.duration = end - start;
}

// The open workflow's file name, if it is the one that ran.
function workflowLabel(app, workflow) {
    const active = app?.extensionManager?.workflow?.activeWorkflow;
    const name = active?.filename || active?.path;
    return workflowIdentity(app?.graph?.serialize?.()) === workflow && typeof name === "string" ? name : "Workflow";
}
