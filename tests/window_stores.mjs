// Requests and rules that windows and nodes share with the server.
import assert from "node:assert/strict";
import "./comfy_stub.mjs";
const { conditionHistory, testCondition } = await import("../web/nodes/condition_store.js");
const { imageDocuments } = await import("../web/images/image_archive_store.js");
const { loraPathsFile } = await import("../web/lora/lora_store.js");
const { rebootServer } = await import("../web/reboot_store.js");
const { thiefReadout } = await import("../web/thief/thief_store.js");
const { countWords, tokenLimits, tokenUse } = await import("../web/editor/token_store.js");

assert.deepEqual(countWords("a well-lit fox, (rim light:1.2) <lora:style/x:0.8>. It's 85mm!"), {words:7, characters:62, sentences:2},
    "weights and LoRA tags are not words");
assert.equal(countWords("{2::film grain|1::fog}").words, 3, "choice weights are not words");
assert.deepEqual(countWords(""), {words:0, characters:0, sentences:0});

const level = (family, budget, tokens, chunks = 1) => Object.values(tokenUse({tokens, chunks}, tokenLimits(family, budget)));
assert.deepEqual(level("CLIP-L", 10, 60), ["CLIP-L 60 / 75", "ok"], "CLIP ignores the budget setting");
assert.deepEqual(level("CLIP-L", 0, 70), ["CLIP-L 70 / 75", "near"]);
assert.deepEqual(level("CLIP-L", 0, 90, 2), ["CLIP-L 90 / 75 · 2 chunks", "over"]);
assert.deepEqual(level("T5-XXL", 0, 900), ["T5-XXL 900 tokens", "ok"]);
assert.deepEqual(level("T5-XXL", "100", 101), ["T5-XXL 101 / 100", "over"]);

assert.equal(loraPathsFile("D:\\LoRAs\n /mnt/loras \nD:\\LoRAs\n"), "D:\\LoRAs\n/mnt/loras\n");
assert.equal(loraPathsFile("D:\\LoRAs\nrelative"), undefined);
assert.equal(loraPathsFile(" "), undefined);
assert.deepEqual(Object.keys(imageDocuments(new Map([["prompt", '{"1":{}}'], ["workflow", "broken"]]))), ["prompt"]);

const calls = [];
const manager = statuses => ({fetchApi:async (url, {method}) => { calls.push(method ?? "GET"); return new Response("", {status:statuses.shift()}); }});
assert.match((await rebootServer(manager([405, 200]), "example.test"))[0], /requested/);
assert.deepEqual(calls, ["POST", "GET"], "Older Manager versions only accept GET");
assert.deepEqual((await rebootServer(manager([403]), "example.test"))[1], "error");
assert.deepEqual((await rebootServer(manager([500]), "localhost"))[1], "error");

const source = {id:7, title:"Loader", comfyClass:"Test", widgets:[{name:"api_key", value:"private"}, {name:"steps", value:5}]};
const readout = thiefReadout({id:1, inputs:[{name:"source", link:3}], getInputNode:() => source, getInputLink:() => ({origin_slot:0})});
assert(!readout.includes("private") && JSON.parse(readout).widgets[1].value === 5);
assert.equal(thiefReadout({inputs:[{name:"source"}], getInputNode:() => null}), undefined);

const widgets = values => Object.entries(values).map(([name, value]) => ({name, value}));
const prompt = {comfyClass:"PromptEnvy", properties:{}, widgets:widgets({positive:"fox", negative:"", seed:1, cleanup:false, locked:true, broadcast:false})};
const condition = {widgets:widgets({source:"text", operator:"contains"}), inputs:[{name:"text", link:1}],
    getInputNode:() => prompt, getInputLink:() => ({origin_slot:0})};
let sent;
const server = {fetchApi:async (url, {body}) => { sent = JSON.parse(body); return Response.json([0, 0, "true"]); }};
assert.equal(await conditionHistory(server, condition), "", "Only history rules count entries");
assert.equal((await testCondition(server, condition))[2], "true");
assert.deepEqual([sent.links, sent.upstream.positive, sent.rule.operator], [{text:0}, "fox", "contains"]);
await assert.rejects(testCondition(server, {...condition, getInputNode:() => ({comfyClass:"Other"})}), /Queue to test/);
