// Which of several identical LoRA files the Duplicates page suggests keeping.
import assert from "node:assert/strict";
import { copyFolders, suggestCopy } from "../web/lora/lora_store.js";

const plain = {inPrompt:false, favorite:false, stacks:0, uses:0, notes:false};
const suggest = (facts, favor) => suggestCopy(Object.keys(facts).map(name => ({name, folder:facts[name].folder ?? "", beside:facts[name].beside ?? [], links:facts[name].links ?? []})), name => ({...plain, ...facts[name]}), favor);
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
// Most used comes after the folder and before the files beside a copy. Without runs it changes nothing.
const runs = {"a.pt":{folder:"D:\\x", beside:["a.json"], uses:2}, "b.pt":{folder:"D:\\y", uses:9}};
assert.equal(pick(runs), "a.pt");
assert.deepEqual([pick(runs, {folder:"", used:true, files:["JSON"]}), suggest(runs, {folder:"", used:true, files:["JSON"]}).why], ["b.pt", "You use it most"]);
assert.equal(pick(runs, {folder:"D:\\x", used:true, files:[]}), "a.pt");
assert.equal(pick({"a.pt":{}, "b.pt":{beside:["b.txt"]}}, {folder:"", used:true, files:[]}), "b.pt");
// Links that would break count before files beside a copy. Hard links keep working.
const link = breaks => [{name:"other.pt", breaks}];
assert.deepEqual([pick({"a.pt":{beside:["a.png"]}, "b.pt":{links:link(true)}}), suggest({"a.pt":{}, "b.pt":{links:link(true)}}).why], ["b.pt", "Other names lead to it"]);
assert.equal(pick({"a.pt":{beside:["a.png"]}, "b.pt":{links:link(false)}}), "a.pt");
