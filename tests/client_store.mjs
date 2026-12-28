// What an Envyous Client's card says, and where attached adapters sit.
import assert from "node:assert/strict";
import "./comfy_stub.mjs";

const { clientStatus } = await import("../web/director/client_store.js");
const { attach, attachedSide, follow, release, setTabHeight, setTabLayout, tabParts } = await import("../web/nodes/attached_store.js");

const graph = {_nodes:[]};
const inputs = {CheckpointLoaderSimple:[], CLIPLoader:[], EnvyLoadAdapter:["model", "clip", "adapter", "vae"], PromptEnvy:["adapter"],
    EnvyousClient:["adapter"], EnvyAdaptationLoader:["adapter"], KSampler:["model"]};
const outputs = {CheckpointLoaderSimple:["model", "clip", "vae"], CLIPLoader:["clip"], EnvyLoadAdapter:["adapter"], PromptEnvy:["positive", "adapter"],
    EnvyousClient:["text", "adapter"], EnvyAdaptationLoader:["model", "clip", "condition"], KSampler:[]};

function add(comfyClass, values = {}, pos = [0, 0]) {
    const node = {comfyClass, title:comfyClass, mode:0, graph, pos, size:[200, 100], properties:{}, flags:{}, id:graph._nodes.length + 1,
        widgets:Object.entries(values).map(([name, value]) => ({name, value})),
        inputs:inputs[comfyClass].map(name => ({name, link:null})), outputs:outputs[comfyClass].map(name => ({name, links:[]})),
        getInputNode(slot) { return this.inputs[slot]?.link?.from ?? null; },
        getOutputNodes(slot) { return this.outputs[slot].links.map(link => link.to); },
        getInputPos(slot) { return [this.pos[0], this.pos[1] + 14 + slot * 20]; },
        getOutputPos(slot) { return [this.pos[0] + this.size[0], this.pos[1] + 14 + slot * 20]; },
        collapse() { this.flags.collapsed = !this.flags.collapsed; }};
    graph._nodes.push(node);
    return node;
}
function connect(from, output, to, input) {
    const link = {from, to};
    from.outputs.find(slot => slot.name === output).links.push(link);
    to.inputs.find(slot => slot.name === input).link = link;
}
function cut(node, input) {
    const slot = node.inputs.find(slot => slot.name === input);
    for (const output of slot.link.from.outputs) output.links = output.links.filter(link => link !== slot.link);
    slot.link = null;
}
const set = (node, name, value) => { node.widgets.find(field => field.name === name).value = value; };

const checkpoint = add("CheckpointLoaderSimple", {ckpt_name:"XL\\base.safetensors"}), encoder = add("CLIPLoader", {clip_name:"qwen.safetensors"});
const director = add("PromptEnvy", {director:"Main", broadcast:true}, [400, 0]), shared = add("EnvyLoadAdapter", {}, [100, 50]);
const client = add("EnvyousClient", {name:"Hair", mode:"Envyous Client", director:"Main", template:"{{Eyes}}, {{Main.text}}, {{Nope}}, <lora:a:1>",
    seed_mode:"derived", seed_value:5, family:""}, [400, 300]);
const own = add("EnvyLoadAdapter"), out = add("EnvyAdaptationLoader", {side:"positive"}, [800, 300]);
director.properties = {promptEnvyVariables:[{name:"Eyes"}], promptEnvyFamily:"Krea2",
    promptEnvyMappings:[{name:"a", source:"a", family:"krea2", path:"b"}, {name:"c", source:"c", family:"SDXL", path:"d"}]};
connect(checkpoint, "model", shared, "model");
connect(checkpoint, "clip", shared, "clip");
connect(shared, "adapter", director, "adapter");

const row = key => clientStatus(client).rows.find(row => row.key === key);
assert.equal(clientStatus(client).heading, "Following Main");
assert.equal(row("model").text, "Not used");
connect(client, "adapter", out, "adapter");
assert.equal(row("seed").text, "Receiving from Main, varied by name");
assert.equal(row("model").text, "Receiving base from Main");
assert.equal(row("loras").text, "1 in its text, 1 mapping for Krea2");
set(client, "template", "{{Eyes}}, {{Main.prompt}}");
assert.equal(row("loras").text, "None in its text, plus Main's, 1 mapping for Krea2");
set(client, "template", "{{Eyes}}, {{Main.text}}, {{Nope}}, <lora:a:1>");
assert.deepEqual(clientStatus(client).references.map(item => [item.name, !!item.warn]), [["Eyes", false], ["Main.text", false], ["Nope", true]]);

// Its own Envy Load Adapter replaces only what is connected to it.
connect(encoder, "clip", own, "clip");
connect(own, "adapter", client, "adapter");
assert.equal(row("model").text, "Receiving base from Main");
assert.equal(row("clip").text, "Overriding Main with qwen");
assert.ok(row("clip").override);
cut(own, "clip");
connect(checkpoint, "model", own, "model");
assert.equal(row("model").text, "Overriding Main with base");
assert.equal(row("clip").text, "Receiving base from Main");
connect(encoder, "clip", own, "clip");
assert.equal(row("clip").text, "Overriding Main with qwen");

for (const [mode, text] of [["inherit", "Receiving from Main"], ["offset", "Receiving from Main, plus 5"], ["fixed", "Overriding Main with 5"]]) {
    set(client, "seed_mode", mode);
    assert.equal(row("seed").text, text);
}
set(client, "seed_mode", "derived");
set(client, "director", "Nobody");
assert.deepEqual([clientStatus(client).problem, clientStatus(client).choices], ["No PromptEnvy node broadcasts as “Nobody”", ["Main"]]);
assert.ok(row("seed").warn);
set(client, "mode", "Standalone");
assert.deepEqual([clientStatus(client).heading, row("seed").text], ["Standalone", "Its own, 5"]);
set(client, "mode", "Envyous Client");
set(client, "director", "Main");
// Directors inside a subgraph count too.
const inner = {_nodes:[{...director, graph:{}}]};
graph._nodes.push({comfyClass:"", mode:0, subgraph:inner});
assert.equal(clientStatus(client).problem, "2 PromptEnvy nodes broadcast as “Main”");
graph._nodes.pop();

// A collapsed adapter sits against its host, level with the socket it uses.
const width = 80;
setTabLayout("Horizontal");
attach(shared);
follow(shared, false);
assert.deepEqual([attachedSide(shared), shared.pos], ["left", [400 - width, 14 + 15]]);
attach(out);
follow(out, false);
assert.deepEqual([attachedSide(out), out.pos], ["right", [600, 300 + 34 + 15]]);
const second = add("EnvyAdaptationLoader", {side:"negative"});
connect(client, "adapter", second, "adapter");
attach(second);
follow(second, false);
assert.deepEqual(second.pos, [600, 300 + 34 + 15 + 28]);
// Vertical tabs hang down, so the next one starts below the last.
setTabLayout("Vertical");
setTabHeight(out, 110);
follow(second, false);
assert.deepEqual(second.pos, [600, 300 + 34 + 15 + 114]);
director.pos = [500, 100];
follow(shared, false);
assert.deepEqual(shared.pos, [500 - width, 129]);
// A short drag springs back once released. A long one detaches it.
shared.pos = [shared.pos[0] - 30, shared.pos[1]];
follow(shared, true);
assert.equal(shared.pos[0], 390);
follow(shared, false);
assert.equal(shared.pos[0], 420);
shared.collapse();
release(shared);
assert.deepEqual([shared.pos, attachedSide(shared)], [[200, 150], ""]);
attach(shared);
follow(shared, false);
shared.pos = [0, 0];
follow(shared, false);
assert.deepEqual([shared.pos, attachedSide(shared)], [[0, 0], ""]);

assert.deepEqual(tabParts(shared).map(part => part.label), ["Model", "CLIP"]);
const sampler = add("KSampler");
second.outputs[2].links.push({to:sampler});
assert.deepEqual(tabParts(second).map(part => part.label), ["Negative"]);
