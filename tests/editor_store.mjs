import assert from "node:assert/strict";
import "./comfy_stub.mjs";

const { cleanupSteps, openingTemplates, editHistory, nodeHistory, resolveDraft } = await import("../web/editor/editor_store.js");

const history = editHistory(2);
history.add("a"); history.add("b"); history.add("c");
assert.equal(history.undo("d"), "c");
assert.equal(history.undo("c"), "b");
assert.equal(history.canUndo, false);
assert.equal(history.redo("b"), "c");
history.add("e");
assert.equal(history.canRedo, false);
history.clearRedo();

// Typing without a pause is one step. Another field, a pause or any other edit starts a new one.
const typing = editHistory();
typing.record("", "positive", 0);
typing.record("a", "positive", 500);
typing.record("ab", "positive", 1400);
typing.record("abc", "positive", 3000);
typing.record("abcd", "negative", 3100);
typing.record("abcde", undefined, 3200);
typing.record("abcdef", "negative", 3300);
typing.endTyping();
typing.record("abcdefg", "negative", 3400);
const reached = [];
while (typing.canUndo) reached.push(typing.undo("now"));
assert.deepEqual(reached, ["abcdefg", "abcdef", "abcde", "abcd", "abc", ""]);

// Closing without saving keeps the text with its node, and undo brings it back.
const closed = {};
nodeHistory(closed).discard({text:"draft", valid:true});
assert.equal(nodeHistory(closed).discarded, true);
assert.equal(nodeHistory({}).canUndo, false);
nodeHistory(closed).outdate();
assert.deepEqual(nodeHistory(closed).undo({}), {text:"draft", valid:false});
assert.equal(nodeHistory(closed).discarded, false);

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
