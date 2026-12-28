// Cache statistics and recurring patterns across saved runs, for the inspector's dashboard.
import { compareNodes, nodeLabel, observed } from "./inspector_nodes.js";

const dayLength = 86_400_000;
const dayLabel = time => new Date(time).toISOString().slice(0,10);

// First and last UTC day of a dashboard period, given saved runs from newest to oldest.
export function dashboardPeriod(period, saved) {
    const today = Math.floor(Date.now() / dayLength) * dayLength;
    if (period !== "recent") return {firstDay:today - (Number(period) - 1) * dayLength, lastDay:today};
    const day = run => Math.floor((run?.startedAt ?? today) / dayLength) * dayLength;
    return {firstDay:day(saved.at(-1)), lastDay:day(saved[0])};
}

export function runsInPeriod(saved, {firstDay, lastDay}) {
    return saved.filter(run => run.startedAt >= firstDay && run.startedAt < lastDay + dayLength);
}

function median(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a,b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const nodeKey = row => JSON.stringify([row.id, row.type]);

export function cacheStatistics(runs, period) {
    const completed = runs.filter(run => run.state === "Completed");
    const {totals, nodes} = countNodes(completed);
    const days = new Map();
    for (const run of runs) days.set(dayLabel(run.startedAt), (days.get(dayLabel(run.startedAt)) || 0) + 1);
    const known = totals.Cached + totals.Started;
    return {
        totals, activity:dailyActivity(days, period), runs:runs.length, completed:completed.length,
        failed:runs.filter(run => run.state === "Failed").length, activeDays:days.size,
        hitRate:known ? totals.Cached / known : null,
        medianTime:median(completed.map(run => run.duration).filter(Number.isFinite)),
        mostCached:nodes.filter(node => node.cached).sort((a,b) => b.cached - a.cached),
        slowest:nodes.filter(node => node.times.length)
            .map(node => ({...node, median:median(node.times)})).sort((a,b) => b.median - a.median),
        patterns:findPatterns(runs),
    };
}

// How often each node was cached or ran, and for how long.
function countNodes(completed) {
    const totals = {Cached:0, Started:0, Failed:0, Unknown:0}, nodes = new Map();
    for (const run of completed) for (const row of run.nodes.values()) {
        const state = observed(run, row);
        totals[state]++;
        if (state !== "Cached" && state !== "Started") continue;
        const key = nodeKey(row);
        if (!nodes.has(key)) nodes.set(key, {label:nodeLabel(row), cached:0, started:0, times:[]});
        const node = nodes.get(key);
        if (state === "Cached") node.cached++;
        else {
            node.started++;
            const duration = run.timings.get(row.id)?.duration;
            if (Number.isFinite(duration)) node.times.push(duration);
        }
    }
    return {totals, nodes:[...nodes.values()]};
}

// Runs on each day of the period, at most the last 30.
function dailyActivity(days, {firstDay, lastDay}) {
    const activity = [];
    for (let time = Math.max(firstDay, lastDay - 29 * dayLength); time <= lastDay; time += dayLength) {
        const date = dayLabel(time);
        activity.push([date, days.get(date) || 0]);
    }
    return activity;
}

// Nodes that behave the same way often enough to be worth a look, most frequent first.
function findPatterns(runs) {
    const patterns = [];
    for (const stats of nodeHistories(runs)) {
        const total = stats.cached + stats.started;
        const add = (count, sample, message) => patterns.push({
            label:stats.label, count, sample, message,
            strength:count >= 10 ? "Strong pattern" : count >= 5 ? "Recurring" : "Early signal",
        });
        if (total >= 3 && stats.cached === total) add(total, total, "Always cached in observed runs");
        if (total >= 3 && stats.started === total) add(total, total, "No cache hits in observed runs");
        if (stats.repeated >= 2) add(stats.repeated, stats.compared, "Reran with no detected input changes");
        if (stats.failed) add(stats.failed, runs.length, "Execution failures");
        if (stats.timingOutliers) add(stats.timingOutliers, stats.times.length, "Unusually slow execution");
    }
    return patterns.sort((a,b) => b.count - a.count || a.label.localeCompare(b.label));
}

// Follow each node from the oldest run to the newest, comparing it with the last completed run.
function nodeHistories(runs) {
    const histories = new Map();
    let previous;
    for (const run of [...runs].reverse()) {
        if (!run.nodes) continue;
        const changes = compareNodes(run.nodes, previous);
        for (const row of run.nodes.values()) {
            const state = observed(run, row), key = nodeKey(row);
            if (!histories.has(key)) histories.set(key, {label:nodeLabel(row),
                cached:0, started:0, failed:0, repeated:0, compared:0, timingOutliers:0, times:[]});
            const stats = histories.get(key);
            if (state === "Failed") stats.failed++;
            if (run.state !== "Completed") continue;
            if (state === "Cached") stats.cached++;
            if (state !== "Started") continue;
            stats.started++;
            if (previous?.get(row.id)?.type === row.type) {
                stats.compared++;
                if (!changes.get(row.id).length) stats.repeated++;
            }
            const duration = run.timings.get(row.id)?.duration;
            if (duration == null) continue;
            if (isSlow(duration, stats.times)) stats.timingOutliers++;
            stats.times.push(duration);
        }
        if (run.state === "Completed") previous = run.nodes;
    }
    return histories.values();
}

// Three times the usual duration and at least a second over it, once there are five earlier times to judge by.
function isSlow(duration, earlier) {
    const sorted = [...earlier].sort((a,b) => a - b);
    const usual = sorted[Math.floor(sorted.length / 2)];
    return sorted.length >= 5 && duration > Math.max(usual * 3, usual + 1000);
}
