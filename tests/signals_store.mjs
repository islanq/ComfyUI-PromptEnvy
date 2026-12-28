// Broadcast colors, and which nodes light up while a job runs.
import assert from "node:assert/strict";
import "./comfy_stub.mjs";

const { beamPath, isLive, signalColor, signalGroups, watchRuns } = await import("../web/director/signals_store.js");

const graph = {_nodes:[]};
function add(comfyClass, values) {
    const node = {comfyClass, id:graph._nodes.length + 1, mode:0, graph, widgets:Object.entries(values).map(([name, value]) => ({name, value}))};
    graph._nodes.push(node);
    return node;
}
const set = (node, name, value) => { node.widgets.find(field => field.name === name).value = value; };
const main = add("PromptEnvy", {director:"Main", broadcast:true}), other = add("PromptEnvy", {director:"Upscale", broadcast:true});
const hair = add("EnvyousClient", {director:"Main", mode:"Envyous Client"}), detail = add("EnvyousClient", {director:"Upscale", mode:"Envyous Client"});
add("EnvyousClient", {director:"Main", mode:"Standalone"});

const found = signalGroups(graph);
assert.deepEqual(found.map(group => [group.name, group.director, group.clients]), [["Main", main, [hair]], ["Upscale", other, [detail]]]);
assert.notEqual(found[0].color, found[1].color);
// Turning one broadcaster off doesn't recolor the other, and a new name takes the free color.
set(main, "broadcast", false);
assert.deepEqual(signalGroups(graph).map(group => group.color), [found[1].color]);
assert.equal(signalColor("Main"), "");
set(main, "broadcast", true);
set(main, "director", "Portrait");
assert.equal(signalGroups(graph)[0].color, found[0].color);
// Two broadcasters with one name are a mistake, so neither lights up.
set(main, "director", "Upscale");
assert.deepEqual(signalGroups(graph), []);
set(main, "director", "Main");

// Only nodes in the running job are live, and only until it ends.
const listeners = {}, send = (type, detail) => listeners[type]({detail});
let changes = 0;
const queued = watchRuns({addEventListener:(type, listener) => { listeners[type] = listener; }}, () => changes++);
send("execution_start", {prompt_id:"a"});
assert(!isLive(main));
queued("a", graph, {1:{}, "9:3":{}});
assert(isLive(main) && isLive(hair) && !isLive(other));
assert(!isLive({id:1, graph:{}}));
queued("b", graph, {2:{}});
send("execution_success", {prompt_id:"a"});
assert(isLive(main), "a short job still shows");
send("execution_start", {prompt_id:"b"});
assert(!isLive(main) && isLive(other));
await new Promise(done => setTimeout(done, 2300));
assert(isLive(other), "the end of the first job doesn't stop the second");
send("status", {exec_info:{queue_remaining:0}});
await new Promise(done => setTimeout(done, 10));
assert(!isLive(other));
assert.equal(changes, 4);

assert.equal(beamPath([0, 0, 100, 100], [300, 0, 100, 100]), "M100,50C200,50 200,50 300,50");
assert.equal(beamPath([0, 300, 100, 100], [0, 0, 100, 100]), "M50,300C50,200 50,200 50,100");
