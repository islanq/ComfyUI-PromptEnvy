// Which nodes are broadcasting and receiving, in what color, and whether their job is running. signals.js draws it.
import { broadcastGroups } from "./client_store.js";

export const signalStyles = ["Animated", "Still", "Off"];

const palette = ["#3ddc97", "#4fa8ff", "#ffb347", "#ff6fb5", "#a98bff", "#ff7d5c", "#38d3e6", "#b9d941"];
// Show even a job that ends at once for this long.
const shortest = 2200;

const colors = new Map();

// Each Director name keeps its color while it is in use. A new name takes the first free one.
export function signalGroups(graph) {
    const groups = broadcastGroups(graph), names = groups.map(group => group.name);
    for (const name of colors.keys()) if (!names.includes(name)) colors.delete(name);
    for (const name of names) {
        if (colors.has(name)) continue;
        const used = [...colors.values()];
        const free = palette.findIndex((_, i) => !used.includes(i));
        colors.set(name, free < 0 ? colors.size % palette.length : free);
    }
    return groups.map(group => ({...group, color:signalColor(group.name)}));
}

export const signalColor = name => palette[colors.get(name)] ?? "";

// The jobs this page queued: the graph and node IDs of each.
const jobs = new Map();
let running = null, startedAt = 0, ending;

const rootOf = graph => graph?.rootGraph ?? graph;

// Whether the running job includes this node. Nodes inside a subgraph have IDs such as 5:12.
export function isLive(node) {
    const job = jobs.get(running);
    if (!job || job.graph !== rootOf(node.graph)) return false;
    const id = String(node.id);
    return job.ids.some(other => other === id || other.endsWith(":" + id));
}

// Follow the jobs. Calls changed when one starts or ends. Returns what to call for each job queued here.
export function watchRuns(api, changed) {
    function end(id) {
        if (id !== running) {
            jobs.delete(id);
            return;
        }
        clearTimeout(ending);
        ending = setTimeout(() => {
            jobs.delete(id);
            if (running === id) running = null;
            changed();
        }, Math.max(0, startedAt + shortest - Date.now()));
    }
    api.addEventListener("execution_start", ({detail}) => {
        clearTimeout(ending);
        if (running !== detail.prompt_id) jobs.delete(running);
        running = detail.prompt_id;
        startedAt = Date.now();
        changed();
    });
    for (const type of ["execution_success", "execution_error", "execution_interrupted"])
        api.addEventListener(type, ({detail}) => end(detail.prompt_id));
    // An empty queue also ends a job whose last message was missed, and forgets jobs that were cancelled.
    api.addEventListener("status", ({detail}) => {
        if (detail?.exec_info?.queue_remaining !== 0) return;
        for (const id of [...jobs.keys()]) end(id);
    });
    return (id, graph, output) => {
        jobs.set(id, {graph:rootOf(graph), ids:Object.keys(output ?? {})});
        // The job can start before the server's reply arrives.
        if (id === running) changed();
    };
}

// A curve from the edge of one node to the edge of another. Each is [x, y, width, height].
export function beamPath(from, to) {
    const middle = ([x, y, width, height]) => [x + width / 2, y + height / 2];
    const a = middle(from), b = middle(to);
    const gaps = [0, 1].map(axis => Math.abs(b[axis] - a[axis]) - (from[axis + 2] + to[axis + 2]) / 2);
    const axis = gaps[0] >= gaps[1] ? 0 : 1, way = b[axis] >= a[axis] ? 1 : -1;
    a[axis] += way * from[axis + 2] / 2;
    b[axis] -= way * to[axis + 2] / 2;
    const bend = way * Math.max(30, Math.abs(b[axis] - a[axis]) / 2);
    const first = [...a], second = [...b];
    first[axis] += bend;
    second[axis] -= bend;
    return `M${a.map(Math.round)}C${[first, second, b].map(point => point.map(Math.round)).join(" ")}`;
}
