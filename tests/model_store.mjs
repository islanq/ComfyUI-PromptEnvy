import assert from "node:assert/strict";
import { averageLengths, chartAnswer, chosenModel, chooseModel, compareFamilies, encoderTypeFor, errorEntries, familyOf, hostRows, keptEntries, modelOrders,
    passesFilters, placeFor, reconcileChoices, runTestJobs, saveEncoderType, scriptModels, speedEntries, speedOf, testJobs, testScores,
    testTemperatures, untestedModels, unusable } from "../web/ai/model_store.js";

const native = {models:["m1", "m2"], entries:{m1:{path:"D:\\models\\big.gguf", label:"GGUF · big.gguf"}, m2:{label:"bge", role:"Embedding"}}};
const comfy = {models:["sub/qwen.safetensors"], encoder_types:["flux", "krea2"]};
const rows = hostRows(native, comfy).map(row => ({...row, id:row.provider + ":" + row.model}));
assert.deepEqual(rows.map(row => [row.name, familyOf(row)]), [["big.gguf", "Other"], ["bge", unusable], ["qwen.safetensors", "Other"]]);
assert.deepEqual([unusable, "Other", "Qwen 10", "Qwen 3"].sort(compareFamilies), ["Qwen 3", "Qwen 10", "Other", unusable]);

// Choices, including ones whose file has gone.
chooseModel(rows[0], {native, comfy});
assert.deepEqual([chosenModel().model, chosenModel().label, chosenModel().layers], ["m1", "GGUF · big.gguf", 0]);
chooseModel(rows[2], {native, comfy});
assert.equal(chosenModel().encoder_type, "krea2");
saveEncoderType("sub/qwen.safetensors", "flux");
assert.equal(encoderTypeFor("sub/qwen.safetensors", comfy.encoder_types), "flux");
assert.equal(encoderTypeFor("sub/qwen.safetensors", ["other"]), "other", "A type ComfyUI no longer offers is dropped");
assert.equal(encoderTypeFor("new"), "");
reconcileChoices(native, {...comfy, models:[]});
assert.equal(chosenModel(), null);

// Script defaults match by path or file name, and a single model needs no choice.
const scripts = [{provider:"native", model:"n1", path:"D:\\models\\Big.gguf", backend:"llama_cpp"}, {provider:"native", model:"n2", path:"D:\\folder", backend:"transformers"},
    {provider:"comfy", model:"sub/qwen.safetensors"}, {provider:"comfy", model:"other/qwen.safetensors", path:"D:\\enc\\qwen.safetensors"}];
const defaultsFor = saved => scriptModels(scripts, {getSettingValue:key => saved[key.split(".").pop()]}).map(({row}) => row?.model);
assert.deepEqual(defaultsFor({}), [undefined, "n1"]);
assert.deepEqual(defaultsFor({TextModel:"SUB\\qwen.safetensors", GGUFModel:"d:/models/big.gguf"}), ["sub/qwen.safetensors", "n1"]);
assert.deepEqual(defaultsFor({TextModel:"qwen.safetensors", GGUFModel:"big.gguf"}), [undefined, "n1"], "Two files share this name");
assert.deepEqual(defaultsFor({TextModel:"gone.safetensors", GGUFModel:"n2"}), [undefined, undefined]);

const on = (...labels) => new Set(labels);
assert(passesFilters({provider:"native", vision:"ready"}, on("Sees images", "GGUF", "ComfyUI")));
assert(!passesFilters({provider:"native", vision:"ready"}, on("Sees images", "Thinking")));
assert(!passesFilters({provider:"comfy"}, on("GGUF")));

// Prefer a speed test, then the device in use.
const speeds = [{kind:"Text", device:"CPU", rate:9, runs:3}, {kind:"Speed test", device:"GPU", rate:50, runs:1}, {kind:"Speed test", device:"CPU", rate:5, runs:1}];
const quick = {...rows[0], name:"a", speeds, bytes:2}, slow = {...rows[0], id:"slow", name:"b", bytes:1};
assert.equal(placeFor(quick), "CPU");
assert.equal(speedOf(quick).rate, 5);
assert.deepEqual([slow, quick].sort(modelOrders.speed), [quick, slow]);
assert.deepEqual([quick, slow].sort(modelOrders.size), [slow, quick]);
assert.deepEqual(untestedModels([quick, slow, {...slow, backend:"transformers"}, {...slow, provider:"ollama"}]), [slow]);
assert.deepEqual(speedEntries([quick], "rate", "Speed test", true).map(item => [item.device, item.value]), [["GPU", 50], ["CPU", 5]]);
assert.deepEqual(averageLengths([{runs:1, words:10, characters:50}, {runs:3, words:20, characters:90}]), {runs:4, words:18, characters:80});

const replies = [{count:4, settings:{Mode:"Rewrite"}}, {count:1, settings:{}}];
const marked = {...quick, replies, dings:[{settings:{Mode:"Rewrite"}}]};
assert.deepEqual(errorEntries([marked], "Model").map(({total, missed}) => [total, missed]), [[5, 1]]);
assert.deepEqual(errorEntries([marked], "Mode").map(({value, rate}) => [value, rate]), [["Rewrite", .25], ["Not used", 0]]);

// A model with more tries behind it ranks above a lucky start.
const outcomes = (tries, kept, extra = 0, settings = {Instructions:"Cinematic"}) => [["Tries", tries], ["Replies", tries * 3], ["Kept", kept], ["Refused", extra]]
    .filter(([, count]) => count).map(([kind, count]) => ({kind, count, settings}));
const lucky = {...quick, outcomes:outcomes(3, 3)}, proven = {...slow, outcomes:[...outcomes(50, 40, 3), ...outcomes(10, 0, 0, {Instructions:"Prompt tags"})]};
assert.deepEqual(keptEntries([lucky, proven, rows[1]], "Instructions").map(({row, value, tries, kept, flagged}) => [row.name, value, tries, kept, flagged]),
    [["b", "Cinematic", 50, 40, 3], ["a", "Cinematic", 3, 3, 0], ["b", "Prompt tags", 10, 0, 0]]);
assert.deepEqual(keptEntries([proven], "Model").map(({tries, kept, replies, flags}) => [tries, kept, replies, flags]), [[60, 40, 180, {Refused:3}]]);

// Each chart opens with its answer. One model alone isn't the best of anything.
const answer = (...args) => { const {text, detail} = chartAnswer(...args); return [text, detail]; };
const rates = speedEntries([{...quick, speeds:[speeds[1]]}, {...slow, vision:"ready", speeds:[{...speeds[1], rate:8.25}]}], "rate", "Speed test", true);
assert.deepEqual(answer("rate", rates), ["a writes fastest: 50 tokens per second", "Fastest that sees images: b, 8.3 tokens per second."]);
assert.deepEqual(answer("rate", rates.slice(0, 1)), ["a: 50 tokens per second", ""]);
assert.deepEqual(answer("rate", speedEntries([{...quick, speeds:speeds.slice(1)}], "rate", "Speed test", true)), ["a: 50 tokens per second", ""], "One model on two devices");
assert.deepEqual(answer("kept", keptEntries([lucky, proven], "Instructions")), ["You keep b for “Cinematic” most often: 40 of 50 generations", ""]);
assert.deepEqual(answer("kept", keptEntries([lucky], "Model")), ["a: you kept 3 of 3 generations", "Fewer than 10 generations so far, so treat this as a first impression."]);
assert.deepEqual(answer("kept", keptEntries([{...quick, outcomes:outcomes(12, 0)}, slow], "Model")), ["You haven’t kept a reply from these models yet", ""]);
assert.deepEqual(answer("errors", errorEntries([marked, {...slow, replies:[{count:20, settings:{}}]}], "Model")),
    ["a ignores instructions most often: 1 of 5 replies", "Fewer than 10 replies so far, so treat this as a first impression."]);
assert.deepEqual(answer("errors", errorEntries([{...slow, replies:[{count:20, settings:{}}]}], "Model")), ["No reply from these models was marked for ignoring instructions", ""]);
assert.deepEqual(chartAnswer("rate", []), {text:"", detail:""});

// Prompt tests
assert.deepEqual(testTemperatures("0, 0.7, 0"), [0, .7]);
assert.deepEqual(testTemperatures("0, 3"), []);
assert.deepEqual(testTemperatures("hot"), []);
const tests = [{id:1, name:"One"}, {id:2, name:"Two"}], thinker = {...slow, thinking:"switch"};
const jobs = testJobs([quick, thinker, {...slow, writes:false}], tests, [0], "both");
assert.deepEqual(jobs.map(job => [job.row.id, job.name, job.body.thinking]), [["native:m1", "One", false], ["native:m1", "Two", false],
    ["slow", "One", false], ["slow", "Two", false], ["slow", "One", true], ["slow", "Two", true]]);
const result = (test, score, reply, extra = false) => ({test, score, reply, extra, file:quick.path, embedder:"e", settings:{Temperature:0}});
const {groups} = testScores([quick], [result(1, .9, "A cat"), result(2, .5, "Here is your prompt", true), result(3, 1, "")], tests, "e");
assert.deepEqual(groups.map(({mean, extras, setup}) => [mean, extras, setup]), [[.7, 1, "Temperature 0"]]);

// A failed model skips its other tests. Stopping isn't a failure.
const scored = [], controller = new AbortController();
const options = {hidden:() => false, signal:controller.signal, progress() {}, score:ids => { scored.push(ids); }};
assert.deepEqual(await runTestJobs(jobs, {...options, reply:async job => {
    if (job.row === quick && job.name === "Two") throw Error("Out of memory");
    return {id:job.row.id + job.name};
}}), {finished:5, failures:["a · Two · Out of memory"]});
assert.deepEqual(scored.map(ids => ids.length), [1, 4]);
assert.deepEqual(await runTestJobs(jobs, {...options, reply:async () => { controller.abort(); throw Error("Aborted"); }}), {finished:0, failures:[]});
