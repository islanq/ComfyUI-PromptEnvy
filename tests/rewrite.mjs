import assert from "node:assert/strict";
import {protectRewrite} from "../web/ai/rewrite_store.js";

const text = "forest, (mist:1.2) {rain|{{Weather}}} __sky_blue__ <lora:sun:0.8>, dawn";
const result = protectRewrite(text, 0, text.length);
assert.equal(result.prompt, "forest, @@PE0@@ @@PE1@@ @@PE2@@ @@PE3@@, dawn");
assert.equal(result.restore(result.prompt.replace("forest", "woods")), text.replace("forest", "woods"));
for (const bad of ["mist", result.prompt + " @@PE0@@", result.prompt + " (extra)", result.prompt.replace("PE0", "PE1")])
    assert.throws(() => result.restore(bad));
// Text the user can still edit may gain syntax, but never lose any.
assert.equal(result.restore(result.prompt + " (extra)", true), text + " (extra)");
for (const bad of ["mist", result.prompt.replace("PE0", "PE1")]) assert.throws(() => result.restore(bad, true));
assert.throws(() => protectRewrite(text, 10, 14));
assert.throws(() => protectRewrite(text, 0, 10));
assert.equal(protectRewrite(text, 0, 6).restore("woods"), "woods");
