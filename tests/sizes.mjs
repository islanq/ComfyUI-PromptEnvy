// Text and corners come in a few sizes, so every window looks like one family. docs/development.md lists them.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const web = new URL("../web/", import.meta.url);
const texts = new Set([12, 13, 14, 16, 18, 21, 24]);
// Below 6px are bars and marks. 34px is the round magnifier, and 99px makes a pill.
const corners = new Set([0, 2, 3, 4, 5, 6, 8, 10, 12, 14, 34, 99]);
const odd = [];

for (const path of readdirSync(web, {recursive:true}).filter(path => path.endsWith(".css"))) {
    const css = readFileSync(new URL(path.replaceAll("\\", "/"), web), "utf8").replace(/\/\*[^]*?\*\//g, "");
    for (const [, selector, rules] of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
        const name = path + ": " + selector.trim();
        for (const [rule, size] of rules.matchAll(/font(?:-size)?:[^;]*?([\d.]+)px[^;]*/g))
            if (!texts.has(Number(size)) && !/icon/.test(selector)) odd.push(name + " " + rule);
        for (const [rule, sizes] of rules.matchAll(/border(?:-\w+)*-radius:([^;]+)/g))
            for (const [, size] of sizes.matchAll(/([\d.]+)px/g))
                if (!corners.has(Number(size))) odd.push(name + " " + rule);
    }
}
assert.deepEqual(odd, []);
console.log("Text and corner size checks passed");
