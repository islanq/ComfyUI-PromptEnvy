import assert from "node:assert/strict";
import { Predictions, progress } from "../web/history/predictions.js";

const words = result => result?.words.map(word => word.text);
const learned = new Predictions();
for (const text of ["A cat by soft window light from the left, calm", "A dog in soft window light from the left. Quiet",
    "Soft window light from the left, film grain", "a red fox", "a red fox"]) learned.add(text);

assert.equal(learned.texts.length, 4, "Repeated prompts count once");
assert.equal(learned.predict("portrait of soft "), undefined, "One matching word is a weak hint");
let next = learned.predict("portrait of soft window ");
assert.deepEqual(words(next), ["light"]);
assert.equal(next.phrase.text, "light from the left");
assert.equal(next.phrase.prompts, 3);
assert.equal(next.start, 24);
assert.deepEqual(words(learned.predict("portrait of soft ", 6, true)), ["window"], "Ctrl+Space shows weak hints");

next = learned.predict("a Win");
assert.deepEqual(words(next), ["Window"], "Typed letters keep their case");
assert.equal(next.start, 2);
assert.equal(next.phrase.text, "Window light from the left");
assert.equal(learned.predict("zzz"), undefined);

const code = new Predictions();
code.add("red fox ```python\nimport secret\n``` {python.eval(secret(1))} <lora:secret:1> __secret__ {{secret}} ${secret}\n# secret\n(blue bird:1.2)");
code.add("red fox ```secret");
assert.deepEqual([...code.places.keys()].sort(), [".", "bird", "blue", "fox", "red"], "Code and tags are never learned");
for (const left of ["{python.ev", "{rand.int(re", "{{re", "${re", "<lora:re"]) assert.equal(code.predict(left), undefined, left);

const paired = new Predictions();
for (let i = 0; i < 6; i++) {
    paired.add("walker shot from behind, looking back, city " + i);
    paired.add("portrait photo of a baker, warm smile, kitchen " + i);
}
let offers = paired.suggest("a hiker shot from behind, ");
assert.equal(offers.phrase.text, "looking back");
assert.ok(!words(offers).includes("looking back"), "A phrase is listed once");
assert.ok(!words(offers).includes("shot from behind"), "Wording already in the prompt is not offered");
assert.ok(!words(offers).includes("warm smile"), "Unrelated prompts stay out");
assert.equal(paired.related("a hiker shot from behind, ").find(row => row.text === "looking back").partner, "shot from behind");
assert.ok(!words(paired.suggest("portrait photo, ")).includes("looking back"));
assert.equal(paired.suggest("shot from behind, <lora:a, "), undefined);

// A rare subject seen mostly in portraits must not outweigh the phrase, and common style wording must not come first.
const mixed = new Predictions();
for (let i = 0; i < 40; i++) {
    const style = "fine film grain, muted earth tones " + i, who = ["runner", "baker", "hiker", "painter", "dancer"][i % 5];
    mixed.add(i % 5 && i % 2 ? who + " shot from behind, looking back, long coat, " + style : "portrait photo of a " + who + ", warm smile, " + style);
}
offers = mixed.related("a runner shot from behind, ").map(row => row.text);
assert.ok(["looking back", "long coat"].includes(offers[0]), offers.join());
assert.ok(!offers.includes("portrait photo") && !offers.includes("warm smile"), offers.join());

assert.deepEqual(await progress(["one"]), [], "Too few prompts to test");
const steps = await progress(Array.from({length:40}, (_, i) => "a quiet harbor under golden morning light " + i));
assert.equal(steps.length, 5);
assert.equal(steps.at(-1).prompts, 36);
assert.equal(steps.at(-1).right, 1);
