import assert from "node:assert/strict";
import { loraCopyMenu } from "../web/lora/lora_copy.js";

const copies = [], notices = [];
Object.defineProperty(globalThis, "navigator", {
    value:{clipboard:{async writeText(text) { copies.push(text); }}},
});
const app = {extensionManager:{toast:{add(notice) { notices.push(notice); }}}};
const node = (id, comfyClass, fields, inputs = []) => ({
    id, comfyClass, inputs, widgets:Object.entries(fields).map(([name, value]) => ({name, value})),
});
const first = node(1, "LoraLoader", {
    lora_name:"Krea2\\light.safetensors", strength_model:1, strength_clip:1,
});
const second = node(2, "LoraLoaderModelOnly", {lora_name:"style.safetensors", strength_model:-0.75});
const stack = node(3, "Power Lora Loader (rgthree)", {
    lora_1:{on:true, lora:"detail.safetensors", strength:0.8, strengthTwo:0.5},
    lora_2:{on:false, lora:"extra.safetensors", strength:1.2, strengthTwo:null},
    lora_3:{on:true, lora:"None", strength:1, strengthTwo:null},
});
const wired = node(4, "LoraLoader", {lora_name:"wrong.safetensors", strength_model:1},
    [{name:"strength_model", link:7}]);
const unrelated = node(5, "KSampler", {steps:20});
const canvas = {selectedItems:new Set([first, unrelated, second, stack, wired])};
const [menu] = loraCopyMenu(app, canvas, first);
assert.equal(menu.content, "Copy LoRA tags");
await menu.callback();
assert.equal(copies[0], "<lora:Krea2\\light.safetensors:1.0>, <lora:style.safetensors:-0.75:0.0>, " +
    "<lora:detail.safetensors:0.8:0.5>, <lora-off:extra.safetensors:1.2>");
assert.equal(notices[0].detail, "Copied 4 LoRA tags.");
assert.deepEqual(loraCopyMenu(app, canvas, node(6, "KSampler", {})), []);
assert.deepEqual(loraCopyMenu(app, {}, wired), []);

second.mode = 4;
await loraCopyMenu(app, {selected_nodes:{2:second}})[0].callback();
assert.equal(copies[1], "<lora-off:style.safetensors:-0.75:0.0>");
