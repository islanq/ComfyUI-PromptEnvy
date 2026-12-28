import assert from "node:assert/strict";
import { inspectRun, inspectorRows, nodeDuration } from "../web/inspector/inspector_nodes.js";
import { cacheStatistics, dashboardPeriod, runsInPeriod } from "../web/inspector/inspector_statistics.js";

const day = 86_400_000, today = Math.floor(Date.now() / day) * day;
const node = (id, value, parents = []) => [id, {id, label:"Node " + id, type:"Test", seed:id === "2" ? "42" : "",
    inputs:new Map([["value", value]]), parents:new Set(parents)}];
const run = (id, startedAt, value, cached, times = []) => ({id, startedAt, duration:1000, state:"Completed", failed:"",
    nodes:new Map([node("1", value), node("2", "same", ["1"]), node("3", "same")]),
    cached:new Set(cached), started:new Set(["1", "2", "3"].filter(key => !cached.includes(key))),
    timings:new Map(times.map(([key, duration], i) => [key, {order:i + 1, duration}])), timestamps:new Map()});
const older = run("a", today - day, "x", ["3"], [["1", 500], ["2", 100]]);
const newer = run("b", today + 1, "y", ["3"], [["2", 300], ["1", 700]]);

// A changed input marks that node and everything after it.
const inspected = inspectRun(newer, older);
assert.deepEqual(Object.fromEntries(inspected.changes), {1:["value"], 2:["upstream #1"], 3:[]});
const show = options => inspectorRows(newer, inspected, {column:0, direction:1, filter:"All nodes", search:"", ...options}).map(({row}) => row.id);
assert.deepEqual(show({}), ["1", "2", "3"]);
assert.deepEqual(show({direction:-1}), ["3", "2", "1"]);
assert.deepEqual(show({column:2, direction:-1}), ["1", "2", "3"], "Nodes without a value stay last in both directions");
assert.deepEqual(show({filter:"Changed"}), ["1", "2"]);
assert.deepEqual(show({filter:"Cached"}), ["3"]);
assert.deepEqual(show({filter:"Seeds and clients"}), ["2"]);
assert.deepEqual(show({search:" NODE 3 "}), ["3"]);

// Before queue history arrives, only observed nodes are known.
const waiting = inspectRun({...newer, nodes:undefined}, older, {getNodeById:id => id === "1" ? {title:"Sampler"} : null});
assert(waiting.partial);
assert.deepEqual([...waiting.nodes.values()].map(row => row.label), ["Observed node", "Sampler", "Observed node"]);

assert.equal(nodeDuration({duration:20}), 20);
assert(nodeDuration({duration:20, progressStart:performance.now() - 50}) >= 70);
assert.equal(nodeDuration(undefined), undefined);

const saved = [newer, older];
assert.deepEqual(dashboardPeriod("7", saved), {firstDay:today - 6 * day, lastDay:today});
assert.deepEqual(dashboardPeriod("recent", saved), {firstDay:today - day, lastDay:today});
assert.deepEqual(dashboardPeriod("recent", []), {firstDay:today, lastDay:today});
assert.deepEqual(runsInPeriod(saved, {firstDay:today, lastDay:today}), [newer]);

const failed = {...run("c", today + 2, "y", []), state:"Failed", failed:"1", duration:9000};
const stats = cacheStatistics([failed, ...saved], dashboardPeriod("recent", saved));
assert.deepEqual([stats.runs, stats.completed, stats.failed, stats.activeDays], [3, 2, 1, 2]);
assert.equal(stats.hitRate, 2 / 6, "Failed runs don't count");
assert.equal(stats.medianTime, 1000);
assert.deepEqual(stats.activity.map(([, count]) => count), [1, 2]);
assert.deepEqual(stats.mostCached.map(item => [item.label, item.cached]), [["#3 · Node 3", 2]]);
assert.deepEqual(stats.slowest.map(item => item.median), [600, 200]);
assert.equal(cacheStatistics([failed], dashboardPeriod("7", [failed])).hitRate, null);
