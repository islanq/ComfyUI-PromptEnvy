import assert from "node:assert/strict";
import { compareBalance, compareWording, Embedding } from "../web/community/embedding.js";
import { Predictions } from "../web/history/predictions.js";

const rows = {"rocky coast":[127, 0], "crashing waves":[126, 10], "waves":[127, 5], "city street":[0, 127], "neon signs":[8, 126], "the sea":[90, 90]};
const embedding = new Embedding({id:4, family:"Krea2", base:"Krea 2", tags:[], loras:[], dimensions:2, names:Object.keys(rows),
    share:[.5, .4, .45, .5, .4, .1], vectors:btoa(String.fromCharCode(...Object.values(rows).flat()))});

let found = embedding.related(["rocky coast", "unknown"], new Set(["rocky", "coast"]));
assert.equal(found[0].text, "crashing waves");
assert.equal(found[0].partner, "rocky coast");
assert.ok(!found.some(row => row.text === "rocky coast"), "Used wording is not offered");
assert.ok(found.findIndex(row => row.text === "neon signs") > 1);
assert.deepEqual(embedding.related(["unknown"], new Set()), []);
// A phrase comes before a more common word, unless it is rare.
const light = new Embedding({names:["coast", "light", "soft glow", "odd lamp haze"], share:[.5, .4, .1, .003], dimensions:1, vectors:btoa("\x7f".repeat(4))});
assert.deepEqual(light.related(["coast"], new Set(["coast"])).map(row => row.text), ["soft glow", "light", "odd lamp haze"]);
assert.deepEqual(embedding.neighbors("rocky coast").map(row => row.tag), ["crashing waves", "the sea", "neon signs"], "A word inside a listed phrase is not repeated");

const mine = new Predictions();
for (let i = 0; i < 8; i++) mine.add("lighthouse on a rocky coast, thick brush strokes, canvas " + i);
const offers = balance => mine.suggest("a boat on a rocky coast, ", 6, false, balance === undefined ? undefined : {embedding, balance});
const texts = found => [...found.words, found.phrase].filter(Boolean).map(row => row.text);
assert.ok(!texts(offers()).includes("crashing waves"));
assert.deepEqual(texts(offers(0)), texts(offers()), "All personal matches using no embedding");
const mixed = offers(.5);
assert.ok(texts(mixed).includes("crashing waves") && texts(mixed).some(text => text.includes("brush strokes")));
assert.equal(mixed.words.find(row => row.text === "crashing waves").source, "community");
assert.ok(offers(1).words.every(row => row.source === "community"));
// Without a matching history the embedding still helps, and halfway through a word it stays out.
assert.equal(new Predictions().suggest("rocky coast, ", 6, false, {embedding, balance:.5}).words[0].text, "crashing waves");
assert.ok(!(mine.suggest("a boat on a rocky coast, thi", 6, false, {embedding, balance:.5})?.words ?? []).some(row => row.source));

// The balance decides how many suggestions each side gets.
const wide = {related:() => ["amber", "birch", "cedar", "delta", "ember", "fjord", "grove"].map((text, i) => ({text, score:1 - i / 100, partner:"coast"}))};
const broad = new Predictions();
for (let i = 0; i < 8; i++) broad.add("rocky coast, " + ["hazel", "ivory", "jasper", "kelp", "linen", "moss", "nectar"].join(", ") + ", canvas " + i);
for (const [balance, expected] of [[.2, 1], [.5, 3], [.8, 5]])
    assert.ok(Math.abs(broad.goesWith("a boat on a rocky coast", 6, {embedding:wide, balance}).filter(row => row.source === "community").length - expected) === 0, "balance " + balance);

const names = rows => rows.map(row => row.text);
const text = "a boat on a rocky coast";
assert.deepEqual(names(compareBalance(mine, embedding, text, 0).rows), names(mine.goesWith(text, 6)));
assert.ok(compareBalance(mine, embedding, text, 0).rows.every(row => !row.community && !row.move));
let split = compareBalance(mine, embedding, text, .5);
assert.equal(split.rows.find(row => row.text === "crashing waves").move, "New");
assert.ok(split.rows.some(row => row.community > row.yours) && split.rows.some(row => row.yours > row.community));
assert.ok(split.rows.every(row => row.yours + row.community <= 1.0001));
split = compareBalance(mine, embedding, text, 1);
assert.ok(split.rows.every(row => !row.yours) && split.dropped.length);
assert.deepEqual(compareBalance(mine, embedding, "", .5), {rows:[], dropped:[]});
const wording = compareWording(mine, embedding);
assert.deepEqual(wording.yours.map(row => row.name), ["rocky coast"]);
assert.ok(wording.community.some(row => row.name === "crashing waves" && row.yours === 0));
assert.equal(wording.unused, 5 / 6);
console.log("Community embedding passed");
