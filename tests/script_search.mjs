import assert from "node:assert/strict";
import {scriptOptions, scriptContext} from "../web/editor/script_search.js";
const catalog = {functions:[
    {name:"rand.float", params:["low","high"]},
    {name:"round", params:["value","digits=2"]},
    {name:"api.civitai.getRandomPrompt", params:["family","...tags"]},
], families:["krea2"], tags:{"blue sky":12,"blue eyes":13,"red, blue":14}};
const complete = text => scriptOptions(scriptContext(text,text.length),catalog,10);
assert.equal(complete("forest {rand.").options[0].value,"rand.float(");
assert.equal(complete("{api.").options[0].value,"api.civitai.");
assert.match(complete("{round(rand.float(2,").hint,/high$/);
assert.match(complete("{round(rand.float(2,4),").hint,/digits=2$/);
const call = "{api.civitai.getRandomPrompt(";
assert.equal(complete(call).options[0].value,"krea2, ");
assert.equal(complete(call+"krea2, sk bl").options[0].value,"blue sky");
assert.equal(complete(call+'krea2, "red, blue", 13').options[0].value,"blue eyes");
assert.equal(complete(call+"krea2, blue sky, sk").options.length,0);
for (const text of ["rand.","{{input", "{red|blue","{round(2)} sky"]) assert.equal(scriptContext(text,text.length),undefined);
assert.equal(scriptContext("  # {rand.", 10), undefined);
catalog.functions.push({name:"rand.int", params:["low","high"]}, {name:"user.dice", params:["sides"]});
assert.equal(complete("{rand.i").options[0].value,"rand.int(");
assert.equal(complete("{user.").options[0].label,"user.dice(sides)");
assert.match(complete("{user.dice(").hint,/sides$/);
assert.equal(complete("${color=red} ${co").options[0].value, "color}");
catalog.functions.push({name:"local.textGen",params:["instructions","text","model"]});
assert.match(complete('{local.textGen("edit", ${color}, ').hint,/model$/);
catalog.functions.push({name:"api.civitai.max_results", params:["limit"]});
const chain = "{api.civitai.max_results(150).sort(Newest).";
assert.equal(complete(chain+"get").options[0].value,"getRandomPrompt(");
assert.equal(complete(chain+"getRandomPrompt(krea2, sk bl").options[0].value,"blue sky");
const images = "api.civitai.images.";
catalog.functions.push({name:images+"page",params:["integer ≥ 1"],hint:"Use cursor otherwise"},
    {name:images+"sort",params:["enum"],choices:["Newest","Most Reactions"]},
    {name:images+"tags",params:["...tags"],suggest:"tags"});
const endpoint = "{" + images + "limit(150).";
assert.equal(complete(endpoint+"pa").options[0].value,"page(");
assert.match(complete(endpoint+"page(").hint,/cursor/);
assert.equal(complete(endpoint+"page(2).sort(rea").options[0].value,"Most Reactions");
assert.equal(complete(endpoint+"tags(blue sky").options[0].value,"blue sky");
assert.equal(complete("{api.civitai.").options[0].value,images);
assert.equal(complete("{api.civitai.images.pa").options[0].value,images+"page(");
