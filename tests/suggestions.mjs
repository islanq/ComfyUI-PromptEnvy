import "./comfy_stub.mjs";
import assert from "node:assert/strict";

const { shareMenu } = await import("../web/history/suggestions.js");

const next = (text, prompts) => ({text, prompts});
const labels = rows => rows.map(row => row.text ?? row.tag);
const tags = ["crash_bandicoot", "crash", "crash_zoom", "crashed_car", "crash_test", "crash_mat"];

const crashing = () => ({words:[next("crashing", 19), next("crashes", 1)], phrase:next("crashing waves below", 19)});
assert.deepEqual(labels(shareMenu({terms:tags, personal:0}, crashing(), 6)),
    ["crashing", "crashing waves below", "crash_bandicoot", "crash", "crash_zoom", "crashes"], "Your wording, tags, then one-off guesses");
assert.deepEqual(labels(shareMenu({terms:["crash_pad", ...tags], personal:1}, crashing(), 6)).slice(0, 3),
    ["crash_pad", "crashing", "crashing waves below"], "The personal dictionary stays first");
assert.deepEqual(labels(shareMenu({terms:tags, personal:0}, {words:[next("crashes", 1)]}, 6)), [...tags.slice(0, 5), "crashes"],
    "One prompt is not enough to pass the tags");
assert.deepEqual(labels(shareMenu({terms:["crashing", "Crashing_waves_below", "crashes"], personal:0}, crashing(), 6)),
    ["crashing", "crashing waves below", "crashes"], "Nothing is offered twice");
assert.deepEqual(labels(shareMenu({terms:["crashing"], personal:1}, crashing(), 6)), ["crashing", "crashing waves below", "crashes"]);
assert.deepEqual(labels(shareMenu(undefined, crashing(), 6)), ["crashing", "crashing waves below", "crashes"]);
assert.deepEqual(labels(shareMenu({terms:tags, personal:0}, undefined, 6)), tags);
const many = () => ({words:[1, 2, 3, 4, 5].map(i => next("word" + i, 9)), phrase:next("word1 and more", 5)});
assert.deepEqual(labels(shareMenu({terms:tags, personal:0}, many(), 6)),
    ["word1", "word2", "word3", "word1 and more", ...tags.slice(0, 2)], "Tags keep a third of the list");
assert.deepEqual(labels(shareMenu({terms:tags, personal:0}, many(), 1)), ["word1"]);
assert.deepEqual(labels(shareMenu({terms:tags, personal:1}, many(), 1)), [tags[0]]);
const partner = {text:"gulls", partner:"lighthouse"};
assert.deepEqual(labels(shareMenu({terms:tags, personal:0}, {words:[partner]}, 6)), ["gulls", ...tags.slice(0, 5)]);
console.log("Suggestion order checks passed");
