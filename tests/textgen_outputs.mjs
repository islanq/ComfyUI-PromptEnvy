import assert from "node:assert/strict";
import {watchTextGenOutputs} from "../web/nodes/textgen_outputs.js";
import {setupInspector} from "../web/inspector/inspector_recorder.js";

const api = new EventTarget();
const prompt = {
    1:{class_type:"PreviewImage",inputs:{images:["2",0]}},
    2:{class_type:"VAEDecode",inputs:{samples:["4",0]}},
    3:{class_type:"ShowText",inputs:{text:["5",0]}},
    4:{class_type:"Sampler",inputs:{positive:["5",1]}},
    5:{class_type:"PromptEnvy",inputs:{positive:"{local.textGen(a,b)}"}},
    6:{class_type:"PreviewImage",inputs:{}}
};
const graph = {_nodes:Object.entries(prompt).map(([id,n]) => ({id,comfyClass:n.class_type,
    widgets:Object.values(n.inputs).map(value => ({value}))})),
    getNodeById(id){return this._nodes.find(n=>n.id===id);}};
const image = {images:[{filename:"final.png"}]};
const outputs = {1:image,3:{text:["new prompt"]},6:image};
api.fetchApi = async () => Response.json({job:{prompt:[0,"job",prompt],outputs}});
setupInspector(api);
const app = {graph};
const submitted = watchTextGenOutputs(app, api);
const recovered = [];
api.addEventListener("executed", e=>{ if(e.detail.envyRecovered) recovered.push(e.detail.node); });
const emit = (name, data={}) => api.dispatchEvent(new CustomEvent(name,{detail:{prompt_id:"job",...data}}));
const wait = () => new Promise(resolve=>setTimeout(resolve,260));
emit("execution_start");
emit("executed",{node:"3",output:outputs[3]});
emit("execution_success");
await wait();
assert.deepEqual(recovered,["1"]);
emit("execution_start");
emit("execution_success");
await wait();
assert.deepEqual(recovered,["1","1","3"]);
emit("execution_start");
emit("execution_success");
emit("execution_start",{prompt_id:"next"});
await wait();
assert.equal(recovered.length,3);

// Live delivery alone doesn't guarantee the active canvas accepted the output.
graph.id = "studio";
app.nodeOutputs = {1:{images:[{filename:"previous.png"}]}};
let text;
graph.getNodeById("3").onExecuted = output => { text = output.text[0]; };
async function delivered(workflow_id) {
    emit("execution_start",{workflow_id});
    for (const node of ["1","3"]) emit("executed",{node,output:outputs[node]});
    emit("execution_success");
    await wait();
}
await delivered("other");
assert.equal(app.nodeOutputs[1].images[0].filename,"previous.png");
await delivered("studio");
assert.deepEqual(app.nodeOutputs[1], image);
assert.equal(text,"new prompt");
assert.equal(recovered.length,3);
assert.equal(app.nodeOutputs[6],undefined);
text = "unchanged";
await delivered("studio");
assert.equal(text,"unchanged");

// Correct output metadata can coexist with an empty canvas.
globalThis.Image = class {
    async decode() { this.naturalWidth = 512; }
};
api.apiURL = path => "https://example.test" + path;
submitted("job", graph, prompt);
emit("execution_start");
emit("b_preview_with_metadata",{jobId:"job",displayNodeId:"4",blob:new Blob(["frame"])});
await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(graph.getNodeById("4").imgs[0].naturalWidth,512);
emit("executed",{node:"1",output:image});
emit("execution_success");
await wait();
assert.match(graph.getNodeById("1").imgs[0].src,/filename=final.png/);
assert.equal(graph.getNodeById("6").imgs,undefined);
