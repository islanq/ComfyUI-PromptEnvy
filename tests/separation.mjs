// Logic and window code live in different files. Logic must load and run without a page.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import "./comfy_stub.mjs";

const web = new URL("../web/", import.meta.url);
const everything = readdirSync(web, {recursive:true}).map(path => path.replaceAll("\\", "/"));
const scripts = everything.filter(path => path.endsWith(".js"));
const paths = Object.fromEntries(scripts.map(path => [basename(path), path]));
const files = Object.keys(paths);
assert.equal(files.length, scripts.length, "Two scripts share a file name");
const source = Object.fromEntries(files.map(name => [name, readFileSync(new URL(paths[name], web), "utf8")]));

// Logic files without a _store name.
const logic = new Set([...files.filter(name => name.endsWith("_store.js")), "console.js", "critique_rules.js", "dictionary.js",
    "director_snapshot.js", "embedding.js", "image_metadata.js",
    "inspector_nodes.js", "inspector_recorder.js", "inspector_statistics.js", "lora_cache.js", "lora_catalog.js", "lora_prompt.js", "predictions.js", "prompt_node.js",
    "recommendations.js", "requests.js", "script_search.js",
    "seed_preview.js", "seed_queue.js", "seed_repeater.js", "seeds.js", "suggestions.js", "text_diff.js", "wildcard_search.js"]);
// Draws preview images on ComfyUI's canvas nodes, so it needs both.
const canvas = new Set(["textgen_outputs.js"]);
// Shows a notice where there is a page and does nothing elsewhere.
const notices = "save_notice.js";

const page = /\bdocument\.(?!dispatchEvent\b)|\bnew (?:Option|Image)\(|\.(?:innerHTML|textContent|classList|querySelector(?:All)?|closest)\b|\bHTML\w*Element\b/;
const requests = /\bfetchApi\(|\bfetch\(/;
for (const name of logic) assert(source[name], name + " is listed as logic but doesn't exist");
for (const name of files) {
    if (logic.has(name)) {
        assert(!page.test(source[name]), name + " is logic, so move its page code to a window file: " + source[name].match(page)?.[0]);
        for (const [, imported] of source[name].matchAll(/from "\.[^"]*\/([^"/]+)"/g).filter(([, imported]) => source[imported]))
            assert(logic.has(imported) || canvas.has(imported) || imported === notices, name + " is logic, so it can't import " + imported);
        await import(new URL(paths[name], web));
    } else if (!canvas.has(name)) {
        assert(!requests.test(source[name]), name + " is window code, so move its server request to a _store.js file");
    }
}

// Every script, stylesheet and picture that a file names is where it says. A missing stylesheet would fail silently.
const comfy = new URL("../../scripts/", web);
for (const path of everything.filter(path => /\.(?:js|css)$/.test(path))) {
    const text = readFileSync(new URL(path, web), "utf8");
    for (const [, target] of text.matchAll(/(?:from |@import |url\(|new URL\()"(\.[^"]+)"/g)) {
        const url = new URL(target.split("#")[0], new URL(path, web));
        assert(existsSync(url) || url.href === comfy + "app.js" || url.href === comfy + "api.js", path + " names " + target + ", which doesn't exist");
    }
}
for (const [name] of source["ui.js"].matchAll(/[\w/]+\.css(?=")/g)) assert(existsSync(new URL(name, web)), "ui.js loads " + name + ", which doesn't exist");

// Every name imported from another PromptEnvy file exists there.
for (const name of files) for (const [, names, from] of source[name].matchAll(/import\s*\{([^}]*)\}\s*from "\.[^"]*\/([^"/]+)"/g)) {
    if (!source[from]) continue;
    for (const imported of names.split(",").map(part => part.trim().split(" as ")[0]).filter(Boolean))
        assert(new RegExp("export (?:async )?(?:function\\*?|const|let|class) " + imported + "\\b").test(source[from]) ||
            new RegExp("export const [^;]*\\b" + imported + " =").test(source[from]), name + " imports " + imported + ", which " + from + " doesn't export");
}
