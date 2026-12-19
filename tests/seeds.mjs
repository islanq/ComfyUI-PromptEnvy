import assert from "node:assert/strict";
import { queuePreview, broadcastValue, needsSeedJob } from "../web/seeds.js";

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
