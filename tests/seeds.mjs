import assert from "node:assert/strict";
import { feedsText, queuePreview } from "../web/nodes/seed_preview.js";
import { seedSelector, layoutSeeds, broadcastValue, needsSeedJob } from "../web/nodes/seeds.js";

let advances = 0;
const source = {widgets:[{afterQueued() { advances++; }}]};
const clients = [2,3].map(id => ({id, comfyClass:"EnvyousClient",
    inputs:[{name:"seed_value", link:id}], getInputNode:() => source}));
const output = {
    1:{inputs:{}},
    2:{inputs:{seed_value:["4",0]}},
    3:{inputs:{seed_value:["4",0]}},
    4:{class_type:"ExternalRandom", inputs:{}},
    5:{class_type:"SaveImage", inputs:{}},
};
const app = {graphToPrompt:async () => ({output})};
const outputs = {};
const api = {async fetchApi(path, options) {
    if (path === "/prompt") {
        const {prompt} = JSON.parse(options.body);
        assert.deepEqual(prompt[4], output[4]);
        assert.equal(Object.keys(prompt).length, 4);
        assert.ok(!prompt[5]);
        for (const [id, entry] of Object.entries(prompt)) {
            if (entry.class_type !== "PromptEnvySeedPreview") continue;
            const seed = entry.inputs.seed;
            outputs[id] = {envy_preview:[JSON.stringify({seed:Array.isArray(seed) ? 87 : seed})]};
        }
        return Response.json({prompt_id:"job"});
    }
    assert.equal(path, "/history/job");
    return Response.json({job:{outputs}});
}};
assert.ok(clients.every(needsSeedJob));
const result = await queuePreview(app, api, {id:1}, {seed:42}, clients);
assert.equal(result.seed, 42);
assert.equal(advances, 1);
assert.deepEqual(clients.map(client => broadcastValue(client)), [87,87]);

// Cancelling a preview during graph serialization must not queue it later.
const cancelled = new AbortController();
let finishGraph;
let queuedAfterCancel = false;
const stalled = queuePreview({
    graphToPrompt:() => new Promise(resolve => { finishGraph = resolve; }),
}, {
    queuePrompt() { queuedAfterCancel = true; },
}, {id:1}, {seed:42}, [], cancelled.signal);
cancelled.abort();
finishGraph({output});
await assert.rejects(stalled, {name:"AbortError"});
assert.equal(queuedAfterCancel, false);

// The visible controls can move without shifting saved workflow slots.

globalThis.document = {querySelectorAll: () => []};
const receiver = {comfyClass:"PromptEnvy", properties:{}, widgets:[],
    addWidget(type,name,value,callback,options={}) {
        const field = {type,name,value,callback,options};
        this.widgets.push(field);
        return field;
    }};
const local = receiver.addWidget("number","seed",23);
const control = receiver.addWidget("combo","control_after_generate","increment");
const broadcast = receiver.addWidget("toggle","broadcast",false);
const director = receiver.addWidget("text","director","Studio");
const shared = {id:9, comfyClass:"EnvySeed",widgets:[{name:"identity",value:"Main"},{name:"seed",value:-1}]};
receiver.graph = shared.graph = {_nodes:[receiver,shared]};
const apiField = seedSelector(receiver,"seed_source").widget;
layoutSeeds(receiver);
const [selector, number, mode] = receiver.widgets;
const [random, once, keep] = mode.options.values;
assert.equal(apiField.serializeValue(),"9");
assert.equal(mode.value, random);
assert.ok(local.hidden && control.hidden && director.hidden);
const last = broadcastValue(receiver);
mode.callback(keep);
assert.equal(number.value,last);
mode.callback(random);
assert.equal(number.value,-1);
mode.callback(once);
assert.ok(Number.isSafeInteger(number.value) && number.value >= 0);
assert.equal(mode.value,keep);
assert.equal(shared.widgets[1].value,number.value);
selector.callback("Local");
assert.equal(apiField.serializeValue(),"local");
assert.ok(!control.hidden && !local.hidden && number.hidden && mode.hidden);
assert.equal(local.value,23);
assert.equal(control.value,"increment");
broadcast.value = true;
broadcast.callback(true);
assert.ok(!director.hidden);

const {setupSeedNode} = await import("../web/nodes/seeds.js");
shared.addWidget = receiver.addWidget;
shared.widgets[1].value = -1;
setupSeedNode(shared);
const reuse = shared.widgets.at(-1);
assert.ok(reuse.disabled);
assert.equal(reuse.label, "♻️ Use Last Seed");
for (const value of [234, 0, 578]) {
    shared.onExecuted({envy_seed:[value]});
    assert.equal(reuse.label, "♻️ " + value);
    assert.equal(reuse.disabled, false);
}
reuse.callback();
assert.equal(shared.widgets[1].value,578);
assert.ok(reuse.disabled);
assert.equal(reuse.label,"♻️ Use Last Seed");
shared.onExecuted({envy_seed:[578]});
assert.ok(reuse.disabled);

// Standard after-queue controls advance once before serialization. The actual
// backend result is written back, unless the user edited the node meanwhile.
const numeric = {name:"seed",value:40};
const increment = {name:"control_after_generate", afterQueued(){ numeric.value++; }};
source.widgets = [numeric, increment];
let submitted;
const previewApp = {graphToPrompt:async () => {
    submitted = numeric.value;
    return {output};
}};
await queuePreview(previewApp, api, {id:1}, {seed:42}, clients);
assert.equal(submitted,41);
assert.equal(numeric.value,87);
const external = {id:2,inputs:[{name:"seed",link:1}],getInputNode:()=>source};
output[2].inputs = {seed:["4",0]};
const single = {async fetchApi(path, options) {
    if (path === "/prompt") {
        const {prompt} = JSON.parse(options.body);
        const key = Object.keys(prompt).find(id => id.startsWith("envy_preview_"));
        outputs[key] = {envy_preview:[JSON.stringify({seed:77})]};
        return Response.json({prompt_id:"job"});
    }
    return api.fetchApi(path,options);
}};
source.widgets.push({afterQueued(){ numeric.value = -1; }});
await queuePreview(previewApp,single,external,{});
assert.equal(numeric.value,77);
const pending = queuePreview(previewApp,single,external,{});
setTimeout(() => numeric.value = 500, 50);
await pending;
assert.equal(numeric.value,500);

// rgthree chooses a seed inside api.queuePrompt, after graph serialization.
// Its widget stays in the selected mode and the last-seed display advances.
const rg = {id:4, comfyClass:"Seed (rgthree)", widgets:[{name:"seed",value:-1}]};
const receiverRG = {id:2, inputs:[{name:"seed",link:8}], getInputNode:()=>rg};
const graphRG = {graphToPrompt:async () => ({
    workflow:{nodes:[{id:4,widgets_values:[rg.widgets[0].value]}]},
    output:{2:{inputs:{seed:["4",0]}},4:{class_type:rg.comfyClass,inputs:{seed:rg.widgets[0].value}},
        5:{class_type:"SaveImage",inputs:{}}}
})};
let draw = 100;
const queueRG = {
    async queuePrompt(index,{workflow,output}) {
        assert.equal(index,0);
        assert.ok(!output[5]);
        const seed = output[4].inputs.seed;
        assert.equal(workflow.nodes[0].widgets_values[0],seed);
        const value = seed === -1 ? ++draw : seed === -2 ? rg.lastSeed + 1 :
            seed === -3 ? rg.lastSeed - 1 : seed;
        rg.lastSeed = workflow.nodes[0].widgets_values[0] = output[4].inputs.seed = value;
        const id = Object.keys(output).find(key => key.startsWith("envy_preview_"));
        outputs[id] = {envy_preview:[JSON.stringify({seed:value})]};
        return {prompt_id:"job"};
    },
    fetchApi:api.fetchApi
};
for (const [mode, expected] of [[-1,101],[-1,102],[-1,103],[-2,104],[-3,103],[19,19],[19,19]]) {
    rg.widgets[0].value = mode;
    const preview = await queuePreview(graphRG,queueRG,receiverRG,{});
    assert.equal(preview.seed,expected);
    assert.equal(rg.lastSeed,expected);
    assert.equal(rg.widgets[0].value,mode);
}

const {repeaterSelector, setupRepeater} = await import("../web/nodes/seed_repeater.js");
const repeater = {comfyClass:"EnvySeedRepeater",properties:{},widgets:[],addWidget:receiver.addWidget};
const base = repeater.addWidget("number","seed",21);
const select = repeaterSelector(repeater,"source").widget;
const operation = repeater.addWidget("combo","mode","Fixed");
const amount = repeater.addWidget("number","offset",5);
shared.widgets[1].value = Number.MAX_SAFE_INTEGER;
const alternate = {id:12,comfyClass:"EnvySeed",widgets:[{name:"identity",value:"Other"},{name:"seed",value:-1}]};
repeater.graph = {_nodes:[repeater,shared,alternate]};
setupRepeater(repeater);
const adjusted = repeater.widgets.find(w => w.name === "Adjusted seed");
assert.equal(select.serializeValue(),"9");
assert.equal(base.value,Number.MAX_SAFE_INTEGER);
assert.equal(base.label,"Seed · 9007199254740991");
assert.ok(base.disabled);
assert.ok(amount.hidden && adjusted.hidden);
operation.value = "Offset +";
operation.callback();
assert.equal(adjusted.value,4);
assert.equal(adjusted.label,"Adjusted · 4");
assert.ok(adjusted.disabled);
assert.ok(!amount.hidden && !adjusted.hidden);
select.callback(select.options.values[2]);
assert.equal(select.serializeValue(),"12");
assert.equal(base.label,"Seed (pending)");
assert.equal(adjusted.label,"Adjusted seed (pending)");
repeater.onExecuted({envy_received:[50]});
assert.equal(base.value,50);
assert.equal(adjusted.value,55);
assert.equal(base.label,"Seed · 50");
assert.equal(adjusted.label,"Adjusted · 55");
operation.value = "Offset -";
operation.callback();
assert.equal(adjusted.value,45);
select.callback(select.options.values[1]);
shared.widgets[1].value = -1;
repeater.onExecuted({envy_received:[0]});
assert.equal(base.label,"Seed · 0");
assert.equal(adjusted.label,"Adjusted · 9007199254740987");
assert.ok(reuse.disabled);
select.callback("Local");
assert.equal(base.value,21);
assert.ok(adjusted.hidden);
assert.ok(operation.hidden && amount.hidden);
assert.equal(base.disabled,false);
assert.equal(base.label,"Seed");

// A wireless broadcast must not depend on execution or history callbacks.
const {watchSeeds} = await import("../web/nodes/seed_queue.js");
const events = new EventTarget();
const originalInterval = globalThis.setInterval;
globalThis.setInterval = () => {};
try { watchSeeds({rootGraph:shared.graph}, events); }
finally { globalThis.setInterval = originalInterval; }
shared.widgets[1].value = -1;
for (const seed of [111,222]) {
    events.dispatchEvent(new CustomEvent("promptenvy-seeds",
        {detail:{draws:[{id:"9",identity:"Main",seed}]}}));
    assert.equal(reuse.label, "♻️ " + seed);
}
shared.onExecuted({envy_seed:[111]});
reuse.callback();
assert.equal(shared.widgets[1].value,222);
assert.ok(reuse.disabled);

// Missed live notifications recover from history without replaying an older fixed zero.
shared.widgets[1].value = -1;
for (const [stamp,seed] of [[30,333],[20,0],[undefined,0]]) {
    events.fetchApi = async () => ({ok:true,json:async()=>({job:{outputs:{},prompt:[0,"job",{
        9:{class_type:"EnvySeed",envy_draw_time:stamp,inputs:{identity:"Main",seed}}
    }]}})});
    events.dispatchEvent(new CustomEvent("execution_success",{detail:{prompt_id:"job"}}));
    await new Promise(resolve=>setTimeout(resolve,240));
    assert.equal(reuse.label,"♻️ 333");
}

// Repeater execution is authoritative even after an earlier live draw.
select.callback(select.options.values[1]);
repeater.onExecuted({envy_received:[700]});
assert.equal(base.value,700);
assert.equal(adjusted.value,695);
adjusted.value = 0;
amount.callback();
assert.equal(adjusted.value,695);
amount.value = 9;
amount.callback();
assert.equal(adjusted.value,691);
base.label = "Seed";
adjusted.label = "Adjusted seed";
amount.callback();
assert.equal(base.label,"Seed · 700");
assert.equal(adjusted.label,"Adjusted · 691");

// A normal queue draws even when the serialized value was clamped to zero
// or the wireless source was pruned. Reusing the workflow must draw again.
const queuedJobs = [];
const queueApi = Object.assign(new EventTarget(), {
    async queuePrompt(number, job) {
        queuedJobs.push(job);
        return {prompt_id:String(queuedJobs.length)};
    }
});
globalThis.setInterval = () => {};
try { watchSeeds({rootGraph:shared.graph}, queueApi); }
finally { globalThis.setInterval = originalInterval; }
const job = {workflow:{},output:{
    9:{class_type:"EnvySeed",inputs:{identity:"Main",seed:0}},
    10:{class_type:"EnvySeedRepeater",inputs:{source:"9",seed:0}}
}};
for (const raw of [0,-1,undefined]) {
    if (raw === undefined) delete job.output[9];
    else job.output[9].inputs.seed = raw;
    await queueApi.queuePrompt(0,job);
    const draw = queuedJobs.at(-1).output[9].inputs.seed;
    assert.equal(reuse.label,"♻️ " + draw);
    assert.equal(shared.widgets[1].value,-1);
    assert.equal(job.output[9]?.inputs.seed,raw);
    shared.onExecuted({envy_seed:[0]});
    assert.equal(reuse.envyDraw,draw);
}
assert.equal(new Set(queuedJobs.map(j=>j.output[9].inputs.seed)).size,3);
reuse.callback();
assert.equal(shared.widgets[1].value,queuedJobs.at(-1).output[9].inputs.seed);
shared.widgets[1].value = 0;
job.output[9] = {class_type:"EnvySeed",inputs:{identity:"Main",seed:0}};
await queueApi.queuePrompt(0,job);
assert.equal(queuedJobs.at(-1).output[9].inputs.seed,0);
// A preview resolves text, so it must not load models or reference images.
assert.deepEqual(["caption", "inputs", "adapter", "image", "image_2"].filter(name => feedsText({name, link:1})), ["caption", "inputs"]);
assert.ok(!feedsText({name:"caption", link:null}));

// A stepping repeater stays put when its offset comes from a wire, because only the server knows that value.
select.callback("Local");
base.value = 40;
select.callback(select.options.values[1]);
operation.value = "Increment";
operation.callback();
repeater.id = 10;
shared.graph._nodes.push(repeater);
const stepJob = offset => ({workflow:{},output:{10:{class_type:"EnvySeedRepeater",inputs:{source:"9",seed:base.value,mode:"Increment",offset}}}});
const first = base.value;
assert.equal((await queueApi.queuePrompt(0,stepJob(3))).prompt_id,String(queuedJobs.length));
assert.equal(base.value,first + 3);
assert.equal((await queueApi.queuePrompt(0,stepJob(["4",0]))).prompt_id,String(queuedJobs.length));
assert.equal(base.value,first + 3);

// A seed that nothing uses stays the same, so ComfyUI can reuse the last run.
const {keepUnusedSeed} = await import("../web/nodes/seeds.js");
function seedMoves(prompt, {negative = "", locked = false, broadcast = false, inputs = [], outputs = []} = {}) {
    let changes = 0;
    const count = () => { changes++; };
    const control = {name:"control_after_generate", beforeQueued:count, afterQueued:count};
    const node = {inputs:inputs.map(name => ({name, link:1})), outputs:outputs.map(name => ({name, links:[1]})),
        widgets:[{name:"positive", value:prompt}, {name:"negative", value:negative},
            {name:"locked", value:locked}, {name:"broadcast", value:broadcast}, control]};
    keepUnusedSeed(node);
    control.beforeQueued();
    control.afterQueued();
    return changes === 2 ? true : changes === 0 ? false : assert.fail("Only one control was wrapped");
}
for (const prompt of ["", "a red bicycle, (glow:1.2)", "her in {{input_1}}, <lora:my_style:0.8>"]) assert.equal(seedMoves(prompt), false, prompt);
for (const prompt of ["{red|blue} bicycle", "a bicycle, __lighting__", "${color}", "{local.textGen(a boat)}", "{{@intro}}", "```python\n1\n```"])
    assert.equal(seedMoves(prompt), true, prompt);
assert.equal(seedMoves("a boat", {negative:"{blur|noise}"}), true);
assert.equal(seedMoves("{red|blue} boat", {locked:true}), false);
for (const name of ["seed", "positive", "input_1", "caption", "inputs"]) assert.equal(seedMoves("a boat", {inputs:[name]}), true, name);
assert.equal(seedMoves("a boat", {inputs:["adapter", "image"], outputs:["positive", "adapter"]}), false);
for (const name of ["metadata", "info"]) assert.equal(seedMoves("a boat", {outputs:[name]}), true, name);
assert.equal(seedMoves("a boat", {locked:true, broadcast:true}), true);
