// Live and saved runs for the seed and cache inspector. Keep DOM code in inspector.js.
// inspector_recorder.js records the runs, inspector_nodes.js compares their nodes and inspector_statistics.js sums them up.
import { postJSON, readReply } from "../shared/requests.js";

// The newest runs of this session. activeId is the one that events without a job ID belong to.
export const live = {runs:[], recording:false, activeId:undefined, redraw() {}, refreshSaved() {}};

export const isRecording = () => live.recording;
export function toggleRecording() { live.recording = !live.recording; }
export const hasRuns = () => live.runs.length > 0;
export function clearRuns() {
    live.runs.length = 0;
    live.activeId = null;
}

// Call back when live runs change and when a run is saved. Returns a function that stops both.
export function watchRuns(changed, saved) {
    live.redraw = changed;
    live.refreshSaved = saved;
    return () => { live.redraw = live.refreshSaved = () => {}; };
}

async function inspectorData(api, query, record) {
    const url = "/promptenvy/inspector" + (query ? "?" + new URLSearchParams(query) : "");
    return readReply(await (record ? postJSON(api, url, record) : api.fetchApi(url, {cache:"no-store"})),
        "Inspector storage unavailable");
}

export async function saveRun(api, run, workflow, label = "Workflow") {
    if (!workflow) return;
    run.workflow = workflow;
    try {
        await inspectorData(api, null, {workflow:{id:workflow, label:label.slice(0,160)}, run:savedRun(run)});
        live.refreshSaved();
    } catch (error) { run.storageError = error.message; }
    live.redraw();
}

// A run as plain JSON, and back.
function savedRun(run) {
    const {id, startedAt, duration, state, failed, unavailable} = run;
    return {id, startedAt, duration, state, failed, unavailable,
        cached:[...run.cached], started:[...run.started], timings:[...run.timings], timestamps:[...run.timestamps],
        delivered:[...run.delivered], previews:[...run.previews], restored:[...run.restored],
        nodes:[...(run.nodes?.values() || [])].map(({id, label, type, seed, inputs, parents,
            director, client, directed, group, name, refs, saved}) => ({
            id, label, type, seed, inputs:[...inputs], parents:[...parents],
            director, client, directed, group, name, refs, saved,
        }))};
}

function restoreRun(run) {
    const nodes = new Map(run.nodes.map(row => [row.id, {...row, inputs:new Map(row.inputs), parents:new Set(row.parents)}]));
    return {...run, nodes, time:new Date(run.startedAt).toLocaleString(),
        cached:new Set(run.cached), started:new Set(run.started), timings:new Map(run.timings), timestamps:new Map(run.timestamps),
        delivered:new Map(run.delivered), previews:new Map(run.previews), restored:new Set(run.restored)};
}

// Saved workflows and the restored runs of one of them.
export async function savedRuns(api, workflow) {
    const [catalog, data] = await Promise.all([
        inspectorData(api), workflow ? inspectorData(api, {workflow}) : {runs:[]},
    ]);
    return {workflows:catalog.workflows, runs:data.runs.map(restoreRun),
        count:catalog.workflows.find(row => row.id === workflow)?.count || 0};
}

// Saved and live runs of a workflow, newest first. Live runs without a workflow yet belong to the current one.
export function workflowRuns(archived, workflow, current) {
    const recent = live.runs.filter(run => run.workflow === workflow || (!run.workflow && workflow === current));
    return [...new Map([...archived, ...recent].map(run => [run.id, run])).values()]
        .sort((a,b) => b.startedAt - a.startedAt);
}
