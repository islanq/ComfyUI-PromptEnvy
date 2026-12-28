import assert from "node:assert/strict";
import { memoryStore, rememberPicks } from "../web/library/memory_store.js";

const calls = [], history = [];
let reply = {items:[]}, ok = true;
const api = {fetchApi: async (url, options) => {
    calls.push({url, ...JSON.parse(options.body)});
    return {ok, json: async () => reply};
}};
const node = {
    properties:{}, setDirtyCanvas() { history.push("dirty"); },
    graph:{beforeChange() { history.push("before"); }, afterChange() { history.push("after"); }},
};
const entry = kind => ({id:1, kind, name:"One", value:"x"});
const store = memoryStore(api, node, {enabled:false, snapshot:null});

assert.deepEqual(store.allowed, {use:false, remove:false, savePreview:false, copyToProject:false, copyToGlobal:false});
store.accept([entry("snippet"), entry("variables")], "session", "");
assert.deepEqual(store.allowed, {use:true, remove:true, savePreview:false, copyToProject:true, copyToGlobal:true});
assert.deepEqual(store.restoreCheck(), {});
store.index = 1;
assert.equal(store.restoreCheck().problem, "Enable Director broadcast first.");
const director = memoryStore(api, node, {enabled:true, snapshot:{}});
director.accept([entry("variables")], "session", "");
assert.match(director.restoreCheck().confirm, /Director variables/);
assert.equal(director.allowed.savePreview, true);

// Projects need a name, and an opened project can't be edited under another name.
assert.equal(store.problem("list", "session", ""), "");
assert.equal(store.problem("list", "project", ""), "Enter a project name first.");
assert.equal(store.problem("add", "project", "Film"), "");
store.accept([entry("preview")], "project", "Film");
assert.equal(node.properties.promptEnvyProject, "Film");
assert.deepEqual(history, ["before", "after", "dirty"]);
assert.equal(store.index, 0);
assert.match(store.restoreCheck().confirm, /draft templates/);
assert.equal(store.allowed.copyToProject, false);
assert.match(store.problem("add", "project", "Other"), /^Click Open project/);
assert.equal(store.problem("list", "project", "Other"), "");
store.accept([], "project", "Film");
assert.equal(history.length, 3);

store.changeScope("global");
assert.equal(store.selected, undefined);

await store.request("add", {kind:"snippet", value:"x", name:""}, "session", "Film");
assert.deepEqual(calls.pop(), {url:"/promptenvy/memory", scope:"session", project:"", action:"add", kind:"snippet", value:"x", name:""});
await store.request("list", {}, "project", "Film");
assert.equal(calls.pop().project, "Film");
ok = false;
reply = {error:"Busy"};
await assert.rejects(store.request("list", {}, "global", ""), /Busy/);
reply = {};
await assert.rejects(store.request("list", {}, "global", ""), /Memory unavailable/);

ok = true;
calls.length = 0;
rememberPicks(api, null);
rememberPicks(api, {positive:[["sea", " "]]});
assert.equal(calls.length, 0);
rememberPicks(api, {positive:[["sea", "waves"]], negative:[["k".repeat(120), "fog"]]});
assert.deepEqual(calls[0].picks[0], {name:"__sea__", value:"waves"});
assert.equal(calls[0].picks[1].name.length, 100);
console.log("Memory checks passed");
