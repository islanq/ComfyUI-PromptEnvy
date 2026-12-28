// Which of several identical LoRA files the Duplicates page suggests keeping.
import assert from "node:assert/strict";
import { suggestCopy } from "../web/lora_store.js";

const plain = {inPrompt:false, favorite:false, stacks:0, uses:0, notes:false};
const pick = facts => suggestCopy(Object.keys(facts).map(name => ({name, beside:facts[name].beside ?? []})), name => ({...plain, ...facts[name]})).name;
assert.equal(pick({"folder/a.pt":{}, "a.pt":{}}), "a.pt");
assert.equal(pick({"a.pt":{}, "folder/a.pt":{uses:1}}), "folder/a.pt");
assert.equal(pick({"a.pt":{uses:9}, "b.pt":{favorite:true}}), "b.pt");
assert.equal(pick({"a.pt":{favorite:true}, "b.pt":{inPrompt:true}}), "b.pt");
assert.equal(pick({"a.pt":{}, "b.pt":{}}), "a.pt");
// Files beside a LoRA do not follow the kept copy, so they count most.
assert.equal(pick({"a.pt":{inPrompt:true}, "folder/b.pt":{beside:["b.json"]}}), "folder/b.pt");
