import assert from "node:assert/strict";
import {triggers} from "../web/nodes/trigger.js";
import {triggerBranch} from "../web/nodes/trigger_store.js";
const graph = {_nodes:[]};
const node = {graph, comfyClass:"EnvyTrigger", id:3, widgets:[{name:"trigger_id",value:"detail"}]};
graph._nodes.push(node);
const output = {
    1:{class_type:"Input", inputs:{}},
    2:{class_type:"Process", inputs:{data:["1",0]}},
    3:{class_type:"EnvyTrigger", inputs:{source:["2",0],trigger_id:"detail"}},
    4:{class_type:"SaveImage", inputs:{images:["2",0]}},
};
const api = triggers({graph,graphToPrompt:async()=>({output})},{queuePrompt:(_,job)=>job.output});
assert.deepEqual(api.ids(),["detail"]);
const branch = await api.run("detail");
assert.deepEqual(Object.keys(branch),["1","2","3"]);
assert.equal(branch[3].class_type,"EnvyTriggerOutput");
assert.equal(output[3].class_type,"EnvyTrigger");
graph._nodes.push({...node,id:5});
await assert.rejects(api.run("detail"),/Expected one/);
graph._nodes.pop();
delete output[3].inputs.source;
await assert.rejects(api.run("detail"),/Connect/);

const preview = {comfyClass:"PreviewImage", id:7};
node.inputs = [{name:"source"}];
node.getInputNode = () => preview;
const native = triggers({graph, queuePrompt:(...args)=>args}, {});
assert.deepEqual(await native.run("detail"), [0,1,["7"]]);
node.getInputLink = () => ({origin_slot:2});
node.getInputNode = () => ({
    getOutputNodes: port => port === 2 ? [node, preview, {comfyClass:"SaveImage",id:8}] : []
});
assert.deepEqual(await native.run("detail"), [0,1,["7"]]);

const centered = [];
const canvas = {graph, centerOnNode: target => centered.push(target)};
const navigate = triggers({graph, canvas, queuePrompt: async () => true}, {});
await navigate.run("detail");
assert.equal(centered.length, 0);
await navigate.run("detail", {center:true});
assert.deepEqual(centered, [node]);
const rejected = triggers({graph, canvas, queuePrompt: async () => false}, {});
await rejected.run("detail", {center:true});
assert.deepEqual(centered, [node]);

canvas.canvas = {getBoundingClientRect: () => ({left:100, top:50, right:1100, bottom:650, width:1000, height:600})};
canvas.ds = {offset:[0, 0], scale:2};
await navigate.run("detail", {
    center:true,
    overlay:() => ({left:100, top:50, right:800, bottom:650}),
});
assert.deepEqual(canvas.ds.offset, [175, 0]);

const directorBranch = triggerBranch({
    1:{class_type:"EnvyTrigger", inputs:{source:["2",0]}},
    2:{class_type:"EnvyousClient", inputs:{director:"Main", mode:"Envyous Client", template:"{{Detail}}"}},
    3:{class_type:"EnvyousClient", inputs:{director:"Main", mode:"Envyous Client", name:"Detail", template:"{{Main.prompt}}"}},
    4:{class_type:"PromptEnvy", inputs:{director:"Main", broadcast:true, caption:["5",0]}},
    5:{class_type:"Caption", inputs:{}},
    6:{class_type:"PromptEnvy", inputs:{director:"Other", broadcast:true}},
    7:{class_type:"EnvyousClient", inputs:{director:"Main", mode:"Envyous Client", name:"Unused"}},
}, 1);
assert.deepEqual(Object.keys(directorBranch), ["1","2","3","4","5"]);
