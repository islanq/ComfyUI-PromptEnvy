import assert from "node:assert/strict";
import { critiquePrompts } from "../web/editor/critique_rules.js";

const titles = (pos, neg = "") => critiquePrompts(pos, neg).map(issue => issue.title);
assert.deepEqual(titles("day, night"), ["Opposing tags"]);
assert.deepEqual(titles("photorealistic, anime"), ["Mixed styles"]);
assert.deepEqual(titles("day", "night"), []);
assert.deepEqual(titles("", "day, night"), []);
assert.deepEqual(titles("blue_eyes, Blue eyes"), ["Repeated tag"]);
assert.deepEqual(titles("blue_eyes", "(Blue eyes:1.2)"), ["Both positive and negative"]);
assert.deepEqual(titles("(fog), (fog:1.10)"), ["Repeated tag"]);
assert.deepEqual(titles("fog, (fog:.75)"), ["Different weights"]);
assert.deepEqual(titles("monochrome, black and white"), ["Similar wording"]);
assert.deepEqual(titles("bright bright sky"), ["Repeated word"]);
assert.deepEqual(titles("{day|night}, __night__, {{day}}, day, # night"), []);
assert.deepEqual(titles("(fog, night:0.5), day, fog"), []);
assert.deepEqual(titles("<lora-off:lamp:1>, <lora:lamp:0>, <lora:lamp:1>"), []);
assert.deepEqual(titles("<lora:x/y:1>", "<lora:x\\y:1:.7>"), ["Different LoRA strengths"]);
assert.deepEqual(titles("<lora:x:1> <lora:x:1.0:1>"), ["Repeated LoRA"]);
const input = "🌙, Day,  (day:1.3)\n";
for (const hit of critiquePrompts(input, "")[0].hits) {
    assert.equal(input.slice(hit.start, hit.end), hit.raw);
}
console.log("Prompt checker tests passed");
