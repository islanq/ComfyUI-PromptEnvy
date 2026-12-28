import assert from "node:assert/strict";
import {uniqueStackTags} from "../web/lora/lora_store.js";

const existing = [["<lora:Krea/Light.safetensors:0.7>", "Krea/Light.safetensors"]];
const saved = ["<lora:krea\\light.safetensors:1>", "<lora:detail.safetensors:0.4>",
    "<lora:DETAIL.safetensors:1>", "<lora:krea/other.safetensors:0.9>"];
assert.deepEqual(uniqueStackTags(saved, existing), [saved[1], saved[3]]);
assert.deepEqual(uniqueStackTags(saved), [saved[0], saved[1], saved[3]]);
assert.deepEqual(uniqueStackTags([saved[0]], existing), []);
