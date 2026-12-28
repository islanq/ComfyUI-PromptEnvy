import assert from "node:assert/strict";
import {wildcardAt, wildcardMatches} from "../web/editor/wildcard_search.js";

const name = "atmospheric_details_bright";
const names = ["atmosphere", name, "details/at_bright"];
assert.deepEqual(wildcardMatches(names, "__at d brigh__"), names.slice(1));
assert.deepEqual(wildcardMatches(names, "BRIGH  AT d", 1), [name]);
assert.deepEqual(wildcardMatches(names, "at missing"), []);
for (const query of ["__at d brigh", "__at d brigh__"]) {
    const left = "__lighting__, ";
    const end = left.length + query.length;
    const text = left + query + ", sky";
    assert.deepEqual(wildcardAt(text, end), {start: left.length, stop: end, query: "at d brigh"});
    assert.equal(wildcardAt(text, text.length), null);
}
assert.equal(wildcardAt("__lighting__", 12), null);
assert.equal(wildcardAt("at d brigh", 10), null);
assert.equal(wildcardAt("__at d brigh__ sky", 5).stop, 14);
