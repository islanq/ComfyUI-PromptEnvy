import { button, element, field, setOptions } from "./components.js";
import { readRewrite, saveRewrite } from "./rewrite_store.js";

const short = name => name.replace(/\.(?:gguf|safetensors|sft)$/i, "");
const fields = [["name", "Name", "input"], ["system_prompt", "System prompt (optional)", "textarea"], ["instructions", "Instructions", "textarea"],
    ["prompt", "Prompt", "textarea"], ["expected", "Expected result", "textarea"]];
// Similarity hardly drops when a good reply is wrapped in chat, so flag that separately.
export const chatty = text => /^\W*(?:here(?:['’]s| is| are)|sure\b|certainly|of course|okay|absolutely|(?:this is )?an? (?:descriptive|detailed) (?:scene|description|prompt)\b)/i.test(text) ||
    /(?:let me know|hope this helps|feel free|would you like)[^\n]*$/i.test(text.trim());

// Saved prompts with expected results, run on the models the dashboard is showing.
export function promptTests({ask, pick, run}) {
    let rows = [], current, tests = [], results = [], editing, busy;
    const skipped = new Set();
    const list = element("div", {className:"pe-tests-list", role:"group", ariaLabel:"Prompt tests"});
    const inputs = Object.fromEntries(fields.map(([key, label, tag]) => [key, field(tag, label)]));
    const form = element("form", {hidden:true, onsubmit:event => {
        event.preventDefault();
        const test = Object.fromEntries(fields.map(([key]) => [key, inputs[key].value]));
        change(editing ? {id:editing, test} : {tests:[test]}, "Test saved.").then(saved => { if (saved) form.hidden = true; });
    }}, ...fields.map(([key, label]) => element("label", {}, label, inputs[key])),
        element("div", {}, element("button", {type:"submit", textContent:"Save test", className:"pe-button-primary"}), button("Cancel", () => { form.hidden = true; })));
    const file = element("input", {type:"file", accept:".json,application/json", hidden:true, onchange:loadFile});
    const saveFile = button("Save file", () => {
        const link = element("a", {download:"prompt-tests.json", href:URL.createObjectURL(new Blob([JSON.stringify(tests.map(({id, ...test}) => test), null, 2)], {type:"application/json"}))});
        link.click();
        URL.revokeObjectURL(link.href);
    });
    const temperatures = field("input", "Temperatures", {value:readRewrite("testTemperatures") ?? "0", size:9, title:"Separate several with commas, such as 0, 0.7. At 0 a model repeats the same reply.",
        oninput:() => { saveRewrite("testTemperatures", temperatures.value); label(); }});
    const thinking = field("select", "Thinking in tests", {onchange:() => label()});
    setOptions(thinking, [["Off", "off"], ["On", "on"], ["Off and on", "both"]]);
    const embedder = field("select", "Score with", {onchange:() => { saveRewrite("testEmbedder", embedder.value); paint(); }, title:"The embedding model that compares each reply with its expected result"});
    const start = button("", () => run(jobs(), embedder.value), {className:"pe-button-primary"});
    const rescore = button("", () => run([], embedder.value, unscored().map(result => result.id)));
    const status = element("p", {role:"status"});
    const bars = element("div", {className:"pe-analytics-bars", role:"group", ariaLabel:"Models by similarity"});
    const replies = element("div", {className:"pe-analytics-records"});
    const charts = element("div", {className:"pe-analytics-charts pe-analytics-scores"},
        element("div", {}, element("h4", {textContent:"Similarity to the expected results"}),
            element("small", {textContent:"Longer is closer, up to 1. ⚠ marks replies that seem to add text around the result."}), bars),
        element("div", {}, element("h4", {textContent:"Replies"}), replies));
    const view = element("div", {className:"pe-tests", hidden:true},
        element("div", {className:"pe-analytics-controls"}, button("+ Add test", () => edit()), button("Add examples", () => change({examples:true}, "Examples added.")),
            button("Load file…", () => file.click(), {title:"A JSON list of tests with name, instructions, prompt and expected"}), saveFile, file),
        form, list,
        element("div", {className:"pe-analytics-controls"}, element("label", {}, "Temperatures ", temperatures), element("label", {}, "Thinking ", thinking),
            element("label", {}, "Score with ", embedder), start, rescore), status, charts);

    async function change(body, message) {
        try {
            ({tests, results} = await ask({provider:"native", action:"tests", ...body}));
            status.textContent = message ?? "";
            paint();
            return true;
        } catch (error) { status.textContent = error.message; }
    }
    async function loadFile() {
        try {
            await change({tests:JSON.parse(await file.files[0].text())}, "Tests loaded.");
        } catch { status.textContent = "Choose a JSON file with a list of tests."; }
        file.value = "";
    }
    function edit(test) {
        editing = test?.id;
        for (const [key] of fields) inputs[key].value = test?.[key] ?? "";
        form.hidden = false;
        inputs.name.focus();
    }

    const chosen = () => tests.filter(test => !skipped.has(test.id));
    // Model folders run on CPU only, which can take minutes for each reply.
    const usable = () => rows.filter(row => ["native", "comfy"].includes(row.provider) && row.writes !== false && row.backend !== "transformers");
    function jobs() {
        const values = [...new Set(temperatures.value.split(",").map(text => text.trim()).filter(Boolean).map(Number))];
        if (!values.length || values.some(value => !(value >= 0 && value <= 2))) return [];
        return usable().flatMap(row => {
            const modes = row.thinking === "switch" ? {off:[false], on:[true], both:[false, true]}[thinking.value] : [false];
            return modes.flatMap(mode => values.flatMap(temperature => chosen().map(test => ({row, name:test.name, body:{test:test.id, temperature, thinking:mode}}))));
        });
    }
    const pathOf = key => rows.embedders?.find(row => row.model === key)?.path;
    const unscored = () => results.filter(result => result.embedder !== pathOf(embedder.value));
    function label() {
        const count = jobs().length, waiting = unscored().length;
        start.textContent = busy ? "Stop" : "Run " + count + (count === 1 ? " reply" : " replies");
        start.disabled = !busy && (!count || !embedder.value);
        rescore.hidden = !!busy || !waiting || !embedder.value;
        rescore.textContent = "Score " + waiting + " saved " + (waiting === 1 ? "reply" : "replies");
    }

    function paint() {
        saveFile.hidden = !tests.length;
        list.replaceChildren(...tests.map(test => {
            const box = element("input", {type:"checkbox", checked:!skipped.has(test.id), ariaLabel:test.name, onchange:() => {
                if (box.checked) skipped.delete(test.id); else skipped.add(test.id);
                paint();
            }});
            return element("div", {}, element("label", {title:test.instructions || test.system_prompt}, box, test.name),
                button("Edit", () => edit(test), {ariaLabel:"Edit " + test.name}),
                button("Remove", () => { if (window.confirm("Remove " + test.name + " and its results?")) change({id:test.id, remove:true}, "Test removed."); }, {ariaLabel:"Remove " + test.name}));
        }));
        if (!tests.length) list.append(element("p", {textContent:"Add a prompt and the result you expect, load a file, or start with the examples."}));
        label();
        const path = pathOf(embedder.value), names = new Map(chosen().map(test => [test.id, test]));
        const found = rows.flatMap(row => results.filter(result => result.file === row.path && names.has(result.test) && result.embedder === path && result.score != null)
            .map(result => ({...result, row, setup:Object.entries(result.settings).map(([key, value]) => key + " " + value).join(" · "), extra:chatty(result.reply)})));
        const groups = [...Map.groupBy(found, result => result.row.id + result.setup).values()].map(group => ({
            ...group[0], group, mean:group.reduce((sum, result) => sum + result.score, 0) / group.length, extras:group.filter(result => result.extra).length,
        })).sort((a, b) => b.mean - a.mean);
        charts.hidden = !groups.length;
        bars.replaceChildren(...groups.map(({row, setup, group, mean, extras}) => {
            const track = element("span", {className:"pe-analytics-track"}, element("i"));
            track.firstChild.style.width = Math.max(0, mean) * 100 + "%";
            const facts = group.length + " of " + names.size + " tests" + (extras ? " · ⚠ " + extras : "");
            const bar = button("", pick(row), {title:"Click to choose. Double-click to see its details."});
            bar.append(element("span", {}, short(row.name), element("small", {textContent:setup})), track, element("span", {}, element("strong", {textContent:mean.toFixed(2)}), element("small", {textContent:facts})));
            bar.ariaLabel = [short(row.name), setup, "similarity " + mean.toFixed(2), group.length + " of " + names.size + " tests", ...(extras ? [extras + " with extra text"] : [])].join(", ");
            bar.setAttribute("aria-pressed", String(row.id === current?.id));
            return bar;
        }));
        // Follow the chosen model, or show the best replies when it has none.
        const own = found.filter(result => result.row.id === current?.id);
        const part = (name, text) => [element("strong", {textContent:name}), element("pre", {textContent:text})];
        replies.replaceChildren(...(own.length ? own : found).sort((a, b) => b.score - a.score).slice(0, 50).map(result => element("details", {},
            element("summary", {}, element("strong", {textContent:result.score.toFixed(2) + (result.extra ? " ⚠" : "")}), " " + names.get(result.test).name,
                element("small", {textContent:short(result.row.name) + " · " + result.setup})),
            ...part("Reply", result.reply || "No finished reply. It was cut off or empty, so it scores 0."), ...part("Expected", names.get(result.test).expected),
            element("small", {textContent:result.seconds.toFixed(1) + " s · " + result.created}))));
    }

    return {
        view, load:message => change({}, message),
        draw(found, embedders, chosenRow, running) {
            rows = Object.assign([...found], {embedders});
            current = chosenRow;
            busy = running;
            const previous = embedder.value || readRewrite("testEmbedder");
            setOptions(embedder, embedders.map(row => [short(row.name), row.model]));
            embedder.value = embedders.some(row => row.model === previous) ? previous : embedders[0]?.model ?? "";
            if (!embedders.length) status.textContent = "Add a GGUF embedding model, such as bge-small-en-v1.5, to score replies.";
            paint();
        },
    };
}
