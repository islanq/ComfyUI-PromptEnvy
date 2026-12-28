import assert from "node:assert/strict";
import "./comfy_stub.mjs";

const { cleanupSteps, openingTemplates, previewHistory, resolveDraft } = await import("../web/editor/editor_store.js");

const history = previewHistory(2);
history.add("a"); history.add("b"); history.add("c");
assert.equal(history.undo("d"), "c");
assert.equal(history.undo("c"), "b");
assert.equal(history.canUndo, false);
assert.equal(history.redo("b"), "c");
history.add("e");
assert.equal(history.canRedo, false);
history.clear();
assert.equal(history.canUndo, false);

const steps = [{type:"spacing"}];
const node = {graph:{}, inputs:[{name:"negative", link:4}], properties:{},
    widgets:Object.entries({positive:"a  cat", negative:"", seed:1, cleanup:false, locked:false}).map(([name, value]) => ({name, value}))};
assert.deepEqual(cleanupSteps(node, {positive:{steps}, negative:{steps}}), {positive:steps, negative:[]});

let reply = {positive:"a cat", negative:""}, during = () => {};
const api = {async fetchApi() { during(); return {ok:!reply.error, json:async () => reply}; }};
const open = () => openingTemplates(api, node, node.graph, new AbortController().signal);
assert.equal((await open()).note, "");
node.properties.promptEnvyPrePreview = {positive:{steps}};
assert.deepEqual(await open().then(({source, note}) => [source.positive, note]), ["a cat", "Pre-preview cleanup applied to positive."]);
during = () => { node.widgets[0].value = "a dog"; };
assert.match((await open()).note, /text changed while cleaning/);
during = () => {};
reply = {error:"Bad pattern"};
assert.match((await open()).note, /cleanup failed/);
const graph = node.graph;
during = () => { node.graph = null; };
assert.equal(await openingTemplates(api, node, graph, new AbortController().signal), undefined);
await assert.rejects(resolveDraft(api, {}, [], undefined), /Bad pattern/);
