import assert from "node:assert/strict";
import { blendSuggestions, modelContext, familyCheck, inputTags, rankContext, explainSuggestion } from "../web/recommendations.js";

const widget = (name,value) => ({name,value});
const parent = (name,source) => ({inputs:[{name,link:1}],getInputNode:()=>source});
const links = (...nodes) => ({outputs:[{links:[1]}],getOutputNodes:()=>nodes});
const sampler = model => ({comfyClass:"KSampler",...parent("model",parent("model",
    {widgets:[widget("unet_name",model)]}))});
const main = sampler("Krea2\\base.safetensors");
const node = {...links(links(main)),...parent("caption",{widgets:[widget("text","Portrait, blue_eyes")]})};
const context = modelContext(node);
assert.equal(context.model,"krea2/base.safetensors");
assert.equal(context.family,"Krea2");
assert.equal(modelContext(links(main,sampler("SDXL/base"))).ambiguous,true);
assert.equal(modelContext(links(main,sampler("SDXL/base"))).model,"");
assert.equal(modelContext(node,"SDXL").family,"SDXL");
assert.equal(familyCheck("Krea 2", "Krea2", context.family),"Family match");
assert.equal(familyCheck("SDXL", "SDXL", context.family),"Potential mismatch");
assert.equal(familyCheck("Flux.1","Flux.2",""),"Potential mismatch");
assert.equal(familyCheck("", "SDXL", ""),"Unverified");
assert.equal(familyCheck("SDXL", "SDXL", ""),"Pair matches · target unknown");
const tags = inputTags(node,"positive","{{caption}}");
assert.deepEqual([...tags],["portrait","blue eyes"]);
assert.equal(inputTags(node,"negative","").size,0);
const binding = {comfyClass:"PromptEnvyInput",widgets:[widget("target","negative"),widget("mode","append")],
    ...parent("text",{widgets:[widget("value","bad hands")]})};
assert.equal(inputTags(parent("inputs",binding),"positive","").size,0);
assert.ok(inputTags(parent("inputs",binding),"negative","").has("bad hands"));
const entry = (tag,model,boost=1) => ({positive:new Set(tag.split(",")),models:[model],boost});
const rows = rankContext([
    entry("portrait,moonlight","Krea2/base.safetensors",2),
    entry("moonlight,soft focus","krea2/other.safetensors"),
    entry("portrait,wide angle","SDXL/base.safetensors",4),
    entry("generic","unrecognized"),
], "positive", new Set(["soft focus"]), tags, context);
assert.deepEqual(rows.map(row=>row.tag),["moonlight","generic"]);
assert.equal(rows[0].uses,2);
assert.equal(rows[0].models,1);
assert.equal(rows[0].liked,1);
assert.match(explainSuggestion(rows[0]), /input · portrait/);
console.log("Contextual recommendations passed");

const lab = {
    documents:20,
    terms:[{tag:"rain", count:10, neighbors:[{tag:"fog", cosine:0.5, shared:3}]}],
    trained:{neighbors:{rain:[{tag:"mist", cosine:0.9},{tag:"fog", cosine:0.6}]}},
};
const previous = [{tag:"fog", score:1, uses:1, liked:1}];
const blended = blendSuggestions(previous, lab, new Set(["(rain:1.3)"]), new Set(), 1, 1);
assert.equal(blended[0].tag, "fog");
assert.match(explainSuggestion(blended[0]), /History.*Overlap 0.50.*3 shared.*Learned 0.60/);
assert.equal(previous[0].score, 1);
assert.deepEqual(blendSuggestions([], lab, new Set(["fog"]), new Set(["rain"]), 1, 0), []);
assert.equal(blendSuggestions([], lab, new Set(["rain"]), new Set(), 0, 1)[0].tag, "mist");
assert.equal(blendSuggestions([], lab, new Set(), new Set(), 1, 0)[0].tag, "rain");
assert.deepEqual(blendSuggestions(previous, lab, new Set(), new Set(), 0, 0), previous);

const personalLab = {documents:10, terms:[{tag:"fog", count:4, preference:2, neighbors:[]}]};
const mixed = blendSuggestions(blended, personalLab, new Set(["rain"]), new Set(), 1, 1, true);
assert.match(explainSuggestion(mixed[0]), /Overlap.*Learned.*Personal frequency.*preference ×2/);
assert.doesNotMatch(explainSuggestion(blended[0]), /Personal/);
assert.equal(mixed[0].score, blended[0].score + 6.4);

const adapterLoader = parent("adapter", parent("adapter", parent("model",
    {widgets:[widget("ckpt_name","SDXL/studio.safetensors")]})));
assert.equal(modelContext(links({comfyClass:"KSampler", ...parent("model", adapterLoader)})).model, "sdxl/studio.safetensors");
