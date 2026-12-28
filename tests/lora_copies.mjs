// Which of several identical LoRA files the Duplicates page suggests keeping.
import assert from "node:assert/strict";
import { copyFolders, suggestCopy } from "../web/lora_store.js";

const plain = {inPrompt:false, favorite:false, stacks:0, uses:0, notes:false};
const suggest = (facts, favor) => suggestCopy(Object.keys(facts).map(name => ({name, folder:facts[name].folder ?? "", beside:facts[name].beside ?? []})), name => ({...plain, ...facts[name]}), favor);
const pick = (facts, favor) => suggest(facts, favor).keep.name;
assert.equal(pick({"folder/a.pt":{}, "a.pt":{}}), "a.pt");
assert.equal(pick({"a.pt":{}, "folder/a.pt":{uses:1}}), "folder/a.pt");
assert.equal(pick({"a.pt":{uses:9}, "b.pt":{favorite:true}}), "b.pt");
assert.equal(pick({"a.pt":{favorite:true}, "b.pt":{inPrompt:true}}), "b.pt");
assert.equal(pick({"a.pt":{}, "b.pt":{}}), "a.pt");
// Files beside a LoRA do not follow the kept copy, so they count most.
assert.equal(pick({"a.pt":{inPrompt:true}, "folder/b.pt":{beside:["b.json"]}}), "folder/b.pt");

// What the user favors comes before everything else, and the reason is given.
const files = {"a.pt":{folder:"D:\\loras\\sdxl", beside:["a.png", "a.txt"]}, "b.pt":{folder:"D:\\loras-old", beside:["b.json"]}, "c.pt":{folder:"E:\\x", inPrompt:true}};
assert.deepEqual([pick(files), suggest(files).why], ["a.pt", "Most files beside it"]);
assert.deepEqual([pick(files, {folder:"", files:["JSON"]}), suggest(files, {folder:"", files:["JSON"]}).why], ["b.pt", "Has JSON"]);
assert.equal(pick(files, {folder:"", files:["JSON", "Pictures", "Notes"]}), "a.pt");
assert.deepEqual([pick(files, {folder:"e:\\", files:["JSON"]}), suggest(files, {folder:"E:\\", files:[]}).why], ["c.pt", "In the folder you favor"]);
// A folder does not match another one that only starts with its name.
assert.equal(pick({"a.pt":{folder:"D:\\loras-old"}, "bb.pt":{folder:"D:\\loras\\x"}}, {folder:"D:\\loras", files:[]}), "bb.pt");
assert.deepEqual(copyFolders(Object.values(files)), ["D:\\", "D:\\loras", "D:\\loras-old", "D:\\loras\\sdxl", "E:\\", "E:\\x"]);
assert.deepEqual(copyFolders([{folder:"/data/loras/a"}, {folder:"/data/loras/b"}]), ["/data/loras/a", "/data/loras/b"]);
