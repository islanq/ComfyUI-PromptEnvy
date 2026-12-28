import { button, element, field, iconButton, iconSelect, setLabel, setOptions } from "../shared/components.js";
import { shortName as short, testJobs, testScores, testTemperatures } from "./model_store.js";
import { readRewrite, saveRewrite } from "./rewrite_store.js";
import { downloadJSON } from "../shared/save_notice.js";
import { showPrompt } from "../shared/ui.js";

const fields = [["name", "Name", "input"], ["system_prompt", "System prompt (optional)", "textarea"], ["instructions", "Instructions", "textarea"],
    ["prompt", "Prompt", "textarea"], ["expected", "Expected result", "textarea"]];
// Saved prompts with expected results, run on the models the dashboard is showing.
export function promptTests({ask, pick, run, answer}) {
    let rows = [], current, tests = [], results = [], editing, busy, blocked;
    const skipped = new Set();
    const list = element("div", {className:"pe-tests-list", role:"group", ariaLabel:"Prompt tests"});
    const inputs = Object.fromEntries(fields.map(([key, label, tag]) => [key, field(tag, label)]));
    const form = element("form", {hidden:true, onsubmit:event => {
        event.preventDefault();
        const test = Object.fromEntries(fields.map(([key]) => [key, inputs[key].value]));
        change(editing ? {id:editing, test} : {tests:[test]}, "Test saved.").then(saved => { if (saved) form.hidden = true; });
    }}, ...fields.map(([key, label]) => element("label", {}, label, inputs[key])),
        element("div", {}, button("Save test", null, {type:"submit", icon:"floppy-disk", className:"pe-button-primary"}), button("Cancel", () => { form.hidden = true; })));
    const file = element("input", {type:"file", accept:".json,application/json", hidden:true, onchange:loadFile});
    const saveFile = button("Save file", () => downloadJSON(tests.map(({id, ...test}) => test), "prompt-tests.json", 2), {icon:"export", kind:"direct"});
    const temperatures = field("input", "Temperatures", {value:readRewrite("testTemperatures") ?? "0", size:9, title:"Separate several with commas, such as 0, 0.7. At 0 a model repeats the same reply.",
        oninput:() => { saveRewrite("testTemperatures", temperatures.value); label(); }});
    const thinking = field("select", "Thinking in tests", {onchange:() => label()});
    setOptions(thinking, [["Off", "off"], ["On", "on"], ["Off and on", "both"]]);
    const embedder = field("select", "Score with", {onchange:() => { saveRewrite("testEmbedder", embedder.value); paint(); }, title:"The embedding model that compares each reply with its expected result"});
    const start = button("", () => run(jobs(), embedder.value), {className:"pe-button-accept"});
    const rescore = button("", () => run([], embedder.value, unscored().map(result => result.id)));
    const status = element("p", {role:"status"});
    const bars = element("div", {className:"pe-analytics-bars", role:"group", ariaLabel:"Models by similarity"});
    const replies = element("div", {className:"pe-analytics-records"});
    const charts = element("div", {className:"pe-analytics-charts pe-analytics-scores"},
        element("div", {}, element("h4", {textContent:"Similarity to the expected results"}),
            element("small", {textContent:"Longer is closer, up to 1. ⚠ marks replies that seem to add text around the result."}), bars),
        element("div", {}, element("h4", {textContent:"Replies"}), replies));
    const view = element("div", {className:"pe-tests", hidden:true},
        element("div", {className:"pe-analytics-controls"}, button("Add test", () => edit(), {icon:"plus-circle", kind:"write"}), button("Add examples", () => change({examples:true}, "Examples added."), {icon:"sparkle", kind:"write"}),
            button("Load file…", () => file.click(), {icon:"folder-open", kind:"refine", title:"A JSON list of tests with name, instructions, prompt and expected"}), saveFile, file),
        form, list,
        element("div", {className:"pe-analytics-controls"}, element("label", {}, "Temperatures ", temperatures), element("label", {}, "Thinking ", iconSelect("brain", thinking)),
            element("label", {}, "Score with ", iconSelect("graph", embedder)), start, rescore), status, charts);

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
    const jobs = () => testJobs(rows, chosen(), testTemperatures(temperatures.value), thinking.value);
    const pathOf = key => rows.embedders?.find(row => row.model === key)?.path;
    const unscored = () => results.filter(result => result.embedder !== pathOf(embedder.value));
    function label() {
        const count = jobs().length, waiting = unscored().length;
        setLabel(start, busy ? "stop" : "play", busy ? "Stop" : "Run " + count + (count === 1 ? " reply" : " replies"));
        start.disabled = blocked || !busy && (!count || !embedder.value);
        rescore.disabled = blocked;
        rescore.hidden = !!busy || !waiting || !embedder.value;
        setLabel(rescore, "graph", "Score " + waiting + " saved " + (waiting === 1 ? "reply" : "replies"));
    }

    function paint() {
        saveFile.hidden = !tests.length;
        list.replaceChildren(...tests.map(test => {
            const box = element("input", {type:"checkbox", checked:!skipped.has(test.id), ariaLabel:test.name, onchange:() => {
                if (box.checked) skipped.delete(test.id); else skipped.add(test.id);
                paint();
            }});
            return element("div", {}, element("label", {title:test.instructions || test.system_prompt}, box, test.name),
                iconButton("pencil-simple", "Edit " + test.name, () => edit(test), {kind:"refine"}),
                iconButton("trash", "Remove " + test.name, async event => {
                    if (await showPrompt({title:"Remove test", message:"Remove " + test.name + " and its results?", event, action:"Remove", danger:true}))
                        change({id:test.id, remove:true}, "Test removed.");
                }, {kind:"remove"}));
        }));
        if (!tests.length) list.append(element("p", {textContent:"Add a prompt and the result you expect, load a file, or start with the examples."}));
        label();
        const {names, found, groups} = testScores(rows, results, chosen(), pathOf(embedder.value));
        charts.hidden = !groups.length;
        answer(groups);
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
        // Tests can be stopped while they run, but not started during other work.
        draw(found, embedders, chosenRow, running, working) {
            rows = Object.assign([...found], {embedders});
            current = chosenRow;
            busy = running;
            blocked = working && !running;
            const previous = embedder.value || readRewrite("testEmbedder");
            setOptions(embedder, embedders.map(row => [short(row.name), row.model]));
            embedder.value = embedders.some(row => row.model === previous) ? previous : embedders[0]?.model ?? "";
            if (!embedders.length) status.textContent = "Add a GGUF embedding model, such as bge-small-en-v1.5, to score replies.";
            paint();
        },
    };
}
