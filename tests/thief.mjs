import assert from "node:assert/strict";
import {thiefSnapshot, setupThiefReceiver} from "../web/thief.js";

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
