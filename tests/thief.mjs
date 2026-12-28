import assert from "node:assert/strict";
import {setupThiefReceiver} from "../web/thief/thief.js";
import {thiefSnapshot} from "../web/thief/thief_store.js";

const watched = {widgets:[{name:"steps",value:10}, {name:"cfg",value:1}, {name:"api_key",value:"private"}]};
const thief = {id:2812, comfyClass:"EnvyThief", properties:{"Name or ID":"Pass 1"},
    inputs:[{name:"source",link:1}], getInputNode:()=>watched};
const reader = {comfyClass:"EnvyThiefWidget", graph:{_nodes:[thief]}, outputs:[{type:"*"}],
    widgets:[{name:"thief",value:"Pass 1"}, {name:"widget_name",value:"steps"}, {name:"data_type",value:"INT"}]};
assert.deepEqual(JSON.parse(thiefSnapshot(reader)).widgets, [{name:"steps",value:10},{name:"cfg",value:1}]);
reader.widgets[0].value = "2812";
assert.equal(JSON.parse(thiefSnapshot(reader)).widgets[0].value, 10);
watched.widgets[0].value = 20;
assert.equal(JSON.parse(thiefSnapshot(reader)).widgets[0].value, 20);
reader.inputs = [{name:"source",link:3}];
reader.getInputNode = () => thief;
reader.widgets[0].value = "ignored";
assert.equal(JSON.parse(thiefSnapshot(reader)).widgets[0].value, 20);
setupThiefReceiver(reader);
assert.equal(reader.outputs[0].type, "INT");
reader.widgets[2].value = "JSON";
reader.widgets[2].callback();
assert.equal(reader.outputs[0].type, "STRING");
reader.getInputNode = () => watched;
assert.match(JSON.parse(thiefSnapshot(reader)).error, /Connect Envy Thief/);
// A source that can't be read is passed on as an error instead of blocking the queue.
reader.getInputNode = () => { throw new Error("broken node"); };
assert.match(JSON.parse(thiefSnapshot(reader)).error, /broken node/);
reader.getInputNode = () => watched;

// The receiver owns source lookup and hides the snapshot implementation detail.
const receiver = {comfyClass:"EnvyThiefReceiver", graph:{_nodes:[thief]},
    widgets:[{name:"thief",value:"Pass 1"}, {name:"snapshot",value:""}]};
setupThiefReceiver(receiver);
assert.equal(receiver.widgets[1].hidden, true);
assert.equal(JSON.parse(receiver.widgets[1].serializeValue()).widgets[0].value, 20);
const single = {comfyClass:"EnvyThiefReadWidget", outputs:[{type:"*"}],
    widgets:[{name:"widget_name",value:"cfg"},{name:"data_type",value:"FLOAT"}]};
setupThiefReceiver(single);
assert.equal(single.outputs[0].type, "FLOAT");
assert.equal(single.outputs[0].name, "cfg");
single.widgets[1].value = "JSON";
single.widgets[1].callback();
assert.equal(single.outputs[0].type, "STRING");

// Receivers can live inside subgraphs while their broadcaster lives outside.
const nested = {_nodes:[]};
const branch = {id:12, subgraph:nested};
const root = {_nodes:[thief, branch]};
nested.rootGraph = root;
const nestedReceiver = {comfyClass:"EnvyThiefReceiver", graph:nested,
    widgets:[{name:"thief",value:"Pass 1"},{name:"snapshot",value:""}]};
nested._nodes.push(nestedReceiver);
setupThiefReceiver(nestedReceiver);
assert.equal(JSON.parse(nestedReceiver.widgets[1].serializeValue()).widgets[0].value, 20);
nestedReceiver.widgets[0].value = "2812";
assert.equal(JSON.parse(thiefSnapshot(nestedReceiver)).widgets[0].value, 20);

// Root and sibling receivers can find a broadcaster nested multiple levels deep.
const innerWatched = {widgets:[{name:"steps",value:40}]};
const innerThief = {...thief, id:77, properties:{"Name or ID":"Nested"}, getInputNode:()=>innerWatched};
const deepest = {_nodes:[innerThief], rootGraph:root};
nested._nodes.push({id:34, subgraph:deepest});
const outerReceiver = {graph:root, widgets:[{name:"thief",value:"Nested"}]};
assert.equal(JSON.parse(thiefSnapshot(outerReceiver)).widgets[0].value, 40);
outerReceiver.widgets[0].value = "12:34:77";
assert.equal(JSON.parse(thiefSnapshot(outerReceiver)).widgets[0].value, 40);

// Bare IDs can repeat: resolve locally first, otherwise report ambiguity.
const siblingThief = {...innerThief, properties:{"Name or ID":"Other"},getInputNode:()=>watched};
const sibling = {_nodes:[siblingThief], rootGraph:root};
root._nodes.push({id:56, subgraph:sibling});
outerReceiver.widgets[0].value = "77";
assert.match(JSON.parse(thiefSnapshot(outerReceiver)).error, /More than one Thief/);
outerReceiver.widgets[0].value = "56:77";
assert.equal(JSON.parse(thiefSnapshot(outerReceiver)).widgets[0].value, 20);
const localReceiver = {graph:deepest, widgets:[{name:"thief",value:"77"}]};
assert.equal(JSON.parse(thiefSnapshot(localReceiver)).widgets[0].value, 40);

// Cyclic/legacy subgraphs terminate; unused definitions must not be searched.
deepest._nodes.push({id:99, _subgraph:root});
root.subgraphs = new Map([["unused", {_nodes:[{...thief,properties:{"Name or ID":"Unused"}}]}]]);
outerReceiver.widgets[0].value = "Unused";
assert.match(JSON.parse(thiefSnapshot(outerReceiver)).error, /No matching Thief/);
outerReceiver.widgets[0].value = "Nested";
assert.equal(JSON.parse(thiefSnapshot(outerReceiver)).widgets[0].value, 40);

// An explicit root provider supports older frontends without graph.rootGraph.
delete nested.rootGraph;
setupThiefReceiver(nestedReceiver, () => root);
assert.equal(JSON.parse(nestedReceiver.widgets[1].serializeValue()).widgets[0].value, 20);

// A blank receiver broadcasts the candidate snapshots; readers match only their own widget.
const automatic = {graph:root, widgets:[{name:"thief",value:""}]};
const catalog = JSON.parse(thiefSnapshot(automatic));
assert.equal(catalog.sources.length, 3);
assert.deepEqual(catalog.sources.map(source=>source.thief), ["2812","12:34:77","56:77"]);
assert.ok(catalog.sources.every(source=>source.widgets.every(widget=>widget.name!=="api_key")));
root._nodes.push({id:200, comfyClass:"EnvyThief", inputs:[{name:"source",link:null}]});
assert.equal(JSON.parse(thiefSnapshot(automatic)).sources.length, 3);
automatic.inputs = [{name:"source",link:1}];
automatic.getInputNode = () => innerThief;
assert.deepEqual(JSON.parse(thiefSnapshot(automatic)).widgets, [{name:"steps",value:40}]);
assert.match(JSON.parse(thiefSnapshot({graph:{_nodes:[]}, widgets:[{name:"thief",value:""}]})).error, /No connected Thieves/);
