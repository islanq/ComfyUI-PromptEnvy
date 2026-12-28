import assert from "node:assert/strict";
import {changes, countChanges, credits} from "../web/shared/text_diff.js";

assert.deepEqual(changes("blue_sky, blue_sky, cloud", "blue_sky, cloud"), [["same","blue_sky, "],["cut","blue_sky, "],["same","cloud"]]);
assert.deepEqual(changes("(cat:1.7), mist", "(cat:1.2), mist"), [["same","(cat:"],["cut","1.7"],["new","1.2"],["same","), mist"]]);
// Neighboring replaced words count as one change.
assert.deepEqual(changes("red old car", "big new car"), [["cut","red old"],["new","big new"],["same"," car"]]);
assert.equal(countChanges(changes("a, b, c", "x, b, y")), 2);
assert.equal(countChanges(changes("4k, 42k", "4k, 42k")), 0);
assert.deepEqual(changes("", ""), []);

// Both texts can be rebuilt, including for rewrites too long to compare word by word.
const long = word => Array.from({length:1500}, (_, i) => word + i).join(" ");
for (const [a, b] of [["", "x"], ["x", ""], ["a\nb 😀", "a, b"], [long("a"), long("b")]]) {
    const runs = changes(a, b), join = skip => runs.filter(([kind]) => kind !== skip).map(([, text]) => text).join("");
    assert.equal(join("new"), a);
    assert.equal(join("cut"), b);
}

assert.deepEqual(credits(["blue_sky, blue_sky, cloud", "blue_sky, cloud", "blue sky, cloud", "blue sky, fog"]),
    [[2,"blue sky"],[0,", "],[3,"fog"]]);
assert.deepEqual(credits(["cat"]), [[0,"cat"]]);
assert.deepEqual(credits(["cat", ""]), []);
