// The server must know every switch the browser reports, or changing one shows a false "Restart ComfyUI" warning.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const web = new URL("../web/", import.meta.url);
const source = readdirSync(web, {recursive:true}).filter(path => path.endsWith(".js"))
    .map(path => readFileSync(new URL(path.replaceAll("\\", "/"), web), "utf8")).join("\n");
const ids = new Map([...source.matchAll(/const (\w+) = "(PromptEnvy\.[\w.]+)"/g)].map(([, name, id]) => [name, id]));
const reported = new Set([...source.matchAll(/\b(?:addSwitch\(settings, |toggleChanged\(|announceSetting(?:\?\.)?\()(\w+),/g)]
    .map(([, name]) => ids.get(name)).filter(Boolean));
assert(reported.size > 9, "Found too few reported settings. Update this test's pattern.");

const routes = readFileSync(new URL("../api/routes.py", import.meta.url), "utf8");
const labels = routes.match(/labels = \{([\s\S]*?)\n {8}\}/)[1];
const known = new Set([...labels.matchAll(/"(\w+)": "/g)].map(([, key]) => key));
assert.deepEqual([...reported].filter(id => !known.has(id.split(".").at(-1))), [], "Add these to the labels in api/routes.py");
console.log("Reported settings checks passed");
