import assert from "node:assert/strict";
import { seedSelector, layoutSeeds, queuePreview, broadcastValue, needsSeedJob } from "../web/seeds.js";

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

const {setupSeedNode} = await import("../web/seeds.js");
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
