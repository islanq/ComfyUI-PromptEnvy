import assert from "node:assert/strict";
import "./comfy_stub.mjs";

const { directorClients, familyNames, hasAlias, matchPaths } = await import("../web/director/director_store.js");

const graph = {};
const make = (comfyClass, values, mode = 0) => ({comfyClass, mode, graph,
    widgets:Object.entries({director:"Main", ...values}).map(([name, value]) => ({name, value}))});
const director = make("PromptEnvy", {broadcast:false});
const client = make("EnvyousClient", {mode:"Envyous Client"});
graph._nodes = [director, client, make("EnvyousClient", {mode:"Envyous Client", director:"Other"}),
    make("EnvyousClient", {mode:"Envyous Client"}, 4), make("PromptEnvy", {broadcast:false})];
assert.deepEqual(directorClients(director), [client]);
graph._nodes.push(make("PromptEnvy", {broadcast:true}));
assert.equal(directorClients(director), null);

assert.ok(hasAlias({name:"Style", source:"", family:"SDXL", path:"a.safetensors"}));
assert.ok(!hasAlias({name:"Style", source:"b", family:"SDXL", path:"a.safetensors"}));
assert.equal(familyNames(" SDXL ", [{family:"Custom"}]).filter(n => n === "SDXL").length, 1);
assert.deepEqual(matchPaths([{key:"sdxl/light"}, {key:"flux/light"}], "light SDXL"), [{key:"sdxl/light"}]);
