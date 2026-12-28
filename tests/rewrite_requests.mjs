import assert from "node:assert/strict";
import { checkReference, referenceInputs, rewriteChoices, rewriteDraft, rewriteRequest, runRewrites, scriptDefaults } from "../web/ai/rewrite_store.js";

const original = "a red fox, (soft light:1.2), forest";
const draft = rewriteDraft({original, start:2, end:27});
assert.equal(draft.text, "red fox, (soft light:1.2)");
assert.equal(draft.mask.prompt, "red fox, @@PE0@@");
assert.equal(rewriteDraft({original, start:2, end:27, text:"blue fox"}).edited, "a blue fox, forest");
assert.throws(() => rewriteDraft({original, start:2, end:15}), /balanced/);

const config = {provider:"native", model:"m", layers:-1, context:2048};
const params = {runs:2, thinking:true, effort:"light", seed:2147483647, temperature:.8};
const plain = rewriteRequest(draft, config, {mode:"Rewrite", side:"positive", instructions:"unused", params});
assert.equal(plain.runs, 2);
assert.equal(plain.body.instructions, "");
assert.equal("before" in plain.body, false);
assert.deepEqual(plain.body.sampling, {seed:2147483647, temperature:.8});
const full = rewriteRequest(draft, config, {mode:"Alternatives", side:"positive", params, context:true, references:{images:["i", "j"]}});
assert.equal(full.runs, 3, "Alternatives need at least three independent replies");
assert.deepEqual([full.body.independent, full.body.context, full.body.before, full.body.after], [true, 8192, "a ", ", forest"]);
assert.equal(rewriteRequest(draft, config, {mode:"Custom", instructions:"Shorter"}).body.instructions, "Shorter");

assert.deepEqual(rewriteChoices(draft, plain.body, " blue fox, @@PE0@@ "), ["blue fox, (soft light:1.2)"]);
assert.throws(() => rewriteChoices(draft, plain.body, "blue fox"), /changed prompt syntax/);
const simple = rewriteDraft({original:"red fox, forest", start:0, end:7});
assert.deepEqual(rewriteChoices(simple, {mode:"Alternatives"}, "one\n\ntwo\nthree\nfour"), ["one", "two", "three"]);
assert.throws(() => rewriteChoices(simple, {mode:"Rewrite"}, "red fox, forest"), /repeated the full prompt/);

assert.deepEqual(scriptDefaults({provider:"native", model:"m", label:"GGUF · a.gguf"}), {GGUFModel:"m", GGUFLayers:0});
assert.equal(scriptDefaults({provider:"ollama", label:"a.gguf"}), undefined);
assert.equal(scriptDefaults(null), undefined);
assert.deepEqual(referenceInputs("comfy", ["data:x,AAA"], 1024, {projector:"p"}), {images:["AAA"], image_edge:1024});
assert.equal(referenceInputs("native", ["data:x,AAA"], 1024, {projector:"p"}).projector, "p");
assert.throws(() => referenceInputs("ollama", ["data:x,AAA"], 1024, {}), /on this computer/);
assert.throws(() => checkReference({size:1, type:"image/png"}, 4), /Remove a reference/);
assert.throws(() => checkReference({size:1, type:"text/plain"}, 0), /Use PNG/);

// Other servers get one request per run, each with its own seed. A bad reply doesn't stop the rest.
const seeds = [], used = [], recorded = [], controller = new AbortController();
const api = {fetchApi:async (url, {body}) => {
    const {sampling, runs} = JSON.parse(body);
    seeds.push([sampling.seed, runs]);
    return seeds.length === 1 ? Response.json({error:"Busy"}, {status:400}) : Response.json({text:"ok"});
}};
const options = {signal:controller.signal, read:response => response.json(), starting() {}, writing() {},
    use:(data, seed) => { used.push([data.text, seed]); }, record:data => { recorded.push(data.error); }};
assert.deepEqual(await runRewrites(api, {provider:"ollama", sampling:{seed:2147483647}}, 2, options), ["Run 1 · Busy"]);
assert.deepEqual(seeds, [[2147483647, 1], [0, 1]]);
assert.deepEqual(used, [["ok", 0]]);
assert.deepEqual(recorded, ["Busy", undefined]);
assert.equal(await runRewrites({fetchApi:async () => { controller.abort(); return Response.json({text:"late"}); }},
    {provider:"ollama"}, 1, options), undefined);
assert.equal(used.length, 1);
