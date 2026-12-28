import { button, element, field, iconSelect, setLabel, setOptions } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { errorEntries, keptEntries, replySettings, shortName as short, speedEntries } from "./model_store.js";
import { promptTests } from "./prompt_tests.js";

const measures = {
    rate:{label:"Writing speed", icon:"lightning", kind:"refine", axis:"Tokens per second", unit:" tok/s", higher:true},
    seconds:{label:"Reply time", icon:"timer", kind:"keep", axis:"Seconds per reply", unit:" s"},
    load:{label:"Loading time", icon:"download-simple", kind:"keep", axis:"Seconds to load", unit:" s"},
    think:{label:"Think time", icon:"brain", kind:"direct", axis:"Seconds of thinking", unit:" s"},
    words:{label:"Reply length", icon:"text-align-left", kind:"write", axis:"Words per reply", unit:" words", higher:true},
    kept:{label:"Kept", icon:"check-circle", kind:"keep"},
    errors:{label:"Error rate", icon:"bell", kind:"remove"},
    tests:{label:"Prompt tests", icon:"list-checks", kind:"write"},
};
// Color shows where a model ran, so it never changes with rank or filters.
const places = {GPU:"--gpu", ComfyUI:"--comfyui", "CPU or partial GPU":"--cpu"};
const show = (value, measure) => (value < 10 ? value.toFixed(1) : Math.round(value)) + measures[measure].unit;

function svg(tag, props = {}, ...children) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(props)) node.setAttribute(key, value);
    node.append(...children);
    return node;
}
// Round steps from zero to just past the largest value.
function ticks(most) {
    const rough = most / 4, power = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].find(n => n * power >= rough) * power;
    return Array.from({length:Math.ceil(most / step) + 1}, (_, i) => +(i * step).toPrecision(6));
}

// Charts of measured speeds for whichever models the dashboard is showing.
export function modelAnalytics({choose, open, test, forget, ask, runPrompts, size}) {
    let measure = "rate", rows = [], current, picked, split = "Model";
    const task = field("select", "Task", {onchange:() => { picked = task.value; paint(); }});
    const tabs = element("div", {className:"pe-analytics-tabs", role:"group", ariaLabel:"Measure"}, ...Object.entries(measures).map(([key, {label, icon, kind}]) => {
        const tab = button(label, () => { measure = key; paint(); if (key === "tests") prompts.load(); }, {icon, kind});
        tab.dataset.measure = key;
        return tab;
    }));
    const taskName = element("span");
    const taskLabel = element("label", {}, taskName, " ", iconSelect("list-checks", task));
    const testAll = button("", () => test(rows), {title:"Load each model without a speed test and time a reply of up to 128 tokens. Model folders are skipped because they run on CPU."});
    const tiles = element("div", {className:"pe-analytics-tiles"});
    const note = element("p");
    const bars = element("div", {className:"pe-analytics-bars", role:"group", ariaLabel:"Models by speed"});
    const key = element("div", {className:"pe-analytics-key"});
    const title = element("h4"), hint = element("small");
    const scatter = element("div"), scatterTitle = element("h4"), scatterHint = element("small");
    const tip = element("div", {className:"pe-analytics-tip", hidden:true});
    const charts = element("div", {className:"pe-analytics-charts"},
        element("div", {}, title, hint, key, bars), element("div", {}, scatterTitle, scatterHint, scatter));
    // The first click of a double-click redraws the charts, so count clicks instead of waiting for dblclick.
    const pick = row => event => event.detail > 1 ? open(row) : choose(row);
    const prompts = promptTests({ask, pick, run:runPrompts});
    const compare = field("select", "Compare by", {onchange:() => { split = compare.value; paint(); }});
    const compareLabel = element("label", {}, "Compare by ", iconSelect("sliders-horizontal", compare));
    const errorBars = element("div", {className:"pe-analytics-bars", role:"group", ariaLabel:"Models by error rate"});
    const records = element("div", {className:"pe-analytics-records"});
    const errors = element("div", {className:"pe-analytics-charts pe-analytics-errors"},
        element("div", {}, element("h4", {textContent:"Replies that didn’t follow instructions"}), element("small", {textContent:"Shorter is better. Few replies make a rate uncertain."}), errorBars),
        element("div", {}, element("h4", {textContent:"Recorded replies"}), records));
    const keptBars = element("div", {className:"pe-analytics-bars", role:"group", ariaLabel:"Models by replies kept"});
    const flagBars = element("div", {className:"pe-analytics-bars", role:"group", ariaLabel:"Models by flagged replies"});
    const keeps = element("div", {className:"pe-analytics-charts pe-analytics-errors pe-analytics-kept"},
        element("div", {}, element("h4", {textContent:"Generations you kept"}), element("small", {textContent:"Longer is better. Models with few generations rank lower until there is more to go on."}), keptBars),
        element("div", {}, element("h4", {textContent:"Replies flagged automatically"}), element("small", {textContent:"Shorter is better. These are guesses from the wording."}), flagBars));
    const view = element("div", {className:"pe-analytics", role:"region", ariaLabel:"Analytics", hidden:true},
        element("div", {className:"pe-analytics-controls"}, tabs, taskLabel, compareLabel, testAll), tiles, note, charts, keeps, errors, prompts.view, tip);

    const entries = (by, kind) => speedEntries(rows, by, kind, measures[by].higher);
    function link(id) {
        for (const mark of view.querySelectorAll("[data-id]")) mark.classList.toggle("pe-linked", mark.dataset.id === id);
    }
    function interactive(mark, item) {
        mark.dataset.id = item.id;
        const open = () => {
            link(item.id);
            const line = text => element("span", {textContent:text});
            tip.replaceChildren(element("strong", {textContent:show(item.value, measure)}), line(short(item.row.name)),
                line([item.device, item.row.quant, size(item.row.bytes)].filter(Boolean).join(" · ")),
                ...(measure === "words" ? [line(item.characters.toLocaleString() + " characters")] : []),
                line(item.runs + (measure === "load" ? " load" : " run") + (item.runs === 1 ? "" : "s") +
                    (item.recent.length > 1 ? " · recent " + show(Math.min(...item.recent), measure) + " to " + show(Math.max(...item.recent), measure) : "")));
            tip.hidden = false;
            // Undo the dashboard's text size when converting screen positions.
            const outer = view.getBoundingClientRect(), at = mark.getBoundingClientRect(), zoom = outer.width / view.offsetWidth;
            const left = (at.left - outer.left) / zoom, below = (at.bottom - outer.top) / zoom + view.scrollTop + 4;
            tip.style.left = Math.max(0, Math.min(left, view.clientWidth - tip.offsetWidth - 4)) + "px";
            const fits = below + tip.offsetHeight < view.scrollTop + view.clientHeight;
            tip.style.top = (fits ? below : Math.max(0, (at.top - outer.top) / zoom + view.scrollTop - tip.offsetHeight - 4)) + "px";
        };
        const close = () => { tip.hidden = true; link(); };
        mark.addEventListener("pointerenter", open);
        mark.addEventListener("pointerleave", close);
        mark.addEventListener("focus", open);
        mark.addEventListener("blur", close);
        return mark;
    }

    function drawBars(items) {
        const most = Math.max(...items.flatMap(item => [item.value, ...item.recent]));
        const focused = document.activeElement?.closest(".pe-analytics-bars button")?.dataset.id;
        bars.replaceChildren(...items.map(item => {
            const track = element("span", {className:"pe-analytics-track"}, element("i"));
            track.firstChild.style.width = item.value / most * 100 + "%";
            if (item.recent.length > 1) for (const run of item.recent) {
                const mark = element("b");
                mark.style.left = run / most * 100 + "%";
                track.append(mark);
            }
            const bar = button("", pick(item.row));
            bar.append(element("span", {textContent:short(item.row.name)}), track, element("span", {textContent:show(item.value, measure)}));
            bar.style.setProperty("--mark", `var(${places[item.place]})`);
            bar.ariaLabel = [short(item.row.name), show(item.value, measure), item.device, item.runs + (item.runs === 1 ? " run" : " runs")].join(", ");
            bar.setAttribute("aria-pressed", String(item.row.id === current?.id));
            return interactive(bar, item);
        }));
        if (focused) [...bars.children].find(bar => bar.dataset.id === focused)?.focus();
    }
    function drawScatter(items) {
        const width = 440, height = 320, left = 40, right = 14, top = 12, bottom = 38;
        const across = ticks(Math.max(...items.map(item => item.row.bytes)) / 1e9), up = ticks(Math.max(...items.map(item => item.value)));
        const x = value => left + value / across.at(-1) * (width - left - right), y = value => height - bottom - value / up.at(-1) * (height - top - bottom);
        const chart = svg("svg", {viewBox:`0 0 ${width} ${height}`, role:"img", "aria-label":measures[measure].axis + " against file size. The bars list the same values."});
        for (const value of up) chart.append(svg("line", {x1:left, x2:width - right, y1:y(value), y2:y(value)}),
            svg("text", {class:"pe-axis", x:left - 6, y:y(value) + 4, "text-anchor":"end"}, value));
        for (const value of across) chart.append(svg("text", {class:"pe-axis", x:x(value), y:height - bottom + 16, "text-anchor":"middle"}, value));
        chart.append(svg("text", {class:"pe-axis", x:(left + width - right) / 2, y:height - 4, "text-anchor":"middle"}, "File size (GB)"));
        const named = items.find(item => item.row.id === current?.id) ?? items[0];
        for (const item of items) {
            const at = {cx:x(item.row.bytes / 1e9), cy:y(item.value)};
            const point = svg("g", {style:`--mark:var(${places[item.place]})`}, svg("circle", {...at, r:12}), svg("circle", {...at, r:item === named ? 7 : 5}));
            point.addEventListener("click", pick(item.row));
            chart.append(interactive(point, item));
        }
        const name = short(named.row.name), end = x(named.row.bytes / 1e9) > width / 2;
        chart.append(svg("text", {x:x(named.row.bytes / 1e9) + (end ? -11 : 11), y:y(named.value) + 4, "text-anchor":end ? "end" : "start", "pointer-events":"none"},
            name.length > 30 ? name.slice(0, 29) + "…" : name));
        scatter.replaceChildren(chart);
    }

    function drawCompare(key) {
        const settings = replySettings(rows, key);
        setOptions(compare, ["Model", ...settings].map(name => [name, name]));
        compare.value = settings.includes(split) ? split : "Model";
    }
    // part of whole, as a bar. detail adds a line under the name.
    function rateBar({row, value}, part, whole, noun, detail) {
        const name = short(row.name) + (value && " · " + value), score = Math.round(part / whole * 100) + "%";
        const track = element("span", {className:"pe-analytics-track"}, element("i", {hidden:!part}));
        track.firstChild.style.width = part / whole * 100 + "%";
        const bar = button("", pick(row), {title:"Click to choose. Double-click to see its details."});
        bar.append(element("span", {textContent:name}, ...(detail ? [element("small", {textContent:detail})] : [])), track, element("span", {textContent:score + " · " + part + " of " + whole}));
        bar.ariaLabel = [name, score, part + " of " + whole + " " + noun(whole), ...(detail ? [detail] : [])].join(", ");
        bar.setAttribute("aria-pressed", String(row.id === current?.id));
        return bar;
    }
    const repliesNoun = count => count === 1 ? "reply" : "replies";
    function drawKept() {
        drawCompare("outcomes");
        const items = keptEntries(rows, compare.value), flagged = items.filter(item => item.flagged).sort((a, b) => b.flagged / b.replies - a.flagged / a.replies);
        note.textContent = items.length ? "" : "Nothing counted yet. Generate in Zen, then use Replace or Append to keep a reply.";
        keeps.hidden = compareLabel.hidden = !items.length;
        keptBars.replaceChildren(...items.map(item => rateBar(item, item.kept, item.tries, count => count === 1 ? "generation" : "generations")));
        flagBars.replaceChildren(...flagged.map(item => rateBar(item, item.flagged, item.replies, repliesNoun,
            Object.entries(item.flags).sort((a, b) => b[1] - a[1]).map(([flag, count]) => flag + " " + count).join(" · "))));
        if (!flagged.length) flagBars.append(element("p", {textContent:"None for these models."}));
    }
    function drawErrors() {
        drawCompare("replies");
        const items = errorEntries(rows, compare.value);
        note.textContent = items.length ? "" : "Nothing counted yet. Zen counts each reply from now on. Click “Didn’t follow instructions” under a reply to record it here.";
        errors.hidden = compareLabel.hidden = !items.length;
        errorBars.replaceChildren(...items.map(item => rateBar(item, item.missed, item.total, repliesNoun)));
        const found = rows.flatMap(row => (row.dings ?? []).map(ding => ({row, ding}))).sort((a, b) => b.ding.id - a.ding.id);
        records.replaceChildren(...found.map(({row, ding}) => record(row, ding)));
        if (!found.length) records.append(element("p", {textContent:"None for these models."}));
    }
    function record(row, ding) {
        const part = (label, text) => [element("strong", {textContent:label}), element("pre", {textContent:text})];
        const sampling = Object.entries(ding.sampling ?? {}).map(([key, value]) => key + " " + value).join(" · ");
        return element("details", {}, element("summary", {}, element("strong", {textContent:ding.reason}), " " + short(row.name), element("small", {textContent:ding.created})),
            ...part("Reply", ding.reply), ...ding.messages.flatMap(({role, content}) => part(role === "system" ? "System instructions" : "Request",
                typeof content === "string" ? content : JSON.stringify(content, null, 2))),
            element("small", {textContent:Object.entries(ding.settings).map(([key, value]) => key + ": " + value).join(" · ")}),
            ...(sampling ? [element("small", {textContent:"Sampling: " + sampling})] : []),
            button("Remove record", () => forget(row, ding.id), {icon:"trash", kind:"remove"}));
    }

    function paint() {
        const keeping = measure === "kept", rating = measure === "errors", testing = measure === "tests";
        for (const tab of tabs.children) tab.setAttribute("aria-pressed", String(tab.dataset.measure === measure));
        tip.hidden = true;
        tiles.hidden = keeping || rating || testing;
        prompts.view.hidden = !testing;
        errors.hidden = !rating;
        keeps.hidden = !keeping;
        compareLabel.hidden = !rating && !keeping;
        testAll.hidden = keeping || rating || testing || !testAll.textContent;
        if (keeping || rating || testing) {
            taskLabel.hidden = charts.hidden = true;
            if (keeping) drawKept(); else if (rating) drawErrors(); else note.textContent = "";
            return;
        }
        const pondering = measure === "think", sizing = measure === "words";
        const kinds = pondering ? ["Light", "Medium", "Heavy", "Cram session"].filter(level => rows.some(row => row.thoughts?.some(({kind}) => kind === level))) :
            [...new Set(rows.flatMap(row => (row.speeds ?? []).map(speed => speed.kind)))].sort();
        taskName.textContent = task.ariaLabel = pondering ? "Level" : "Task";
        setOptions(task, kinds.map(kind => [kind, kind]));
        task.value = kinds.includes(picked) ? picked : kinds.includes("Speed test") ? "Speed test" : kinds.includes("Text") ? "Text" : kinds.includes("Medium") ? "Medium" : kinds[0] ?? "";
        taskLabel.hidden = measure === "load" || sizing || !kinds.length;
        const items = entries(measure, task.value), writing = entries("rate", task.value);
        const best = [["Fastest writer", writing[0], "rate", "lightning", "refine"], ["Fastest that sees images", writing.find(item => item.row.vision === "ready"), "rate", "eye", "direct"],
            ["Quickest to load", entries("load")[0], "load", "download-simple", "keep"]].filter(([, item]) => item);
        tiles.replaceChildren(...best.map(([label, item, by, name, kind]) => {
            const tile = button("", pick(item.row));
            tile.append(element("small", {}, icon(name, kind), label), element("strong", {textContent:show(item.value, by)}), element("span", {textContent:short(item.row.name)}));
            return tile;
        }));
        const uneven = !pondering && !sizing && measure !== "load" && task.value !== "Speed test";
        note.textContent = !items.length && sizing ? "No reply lengths yet. They fill in as models finish replies." : !items.length && pondering ? "No think times yet. They fill in as models with Thinking on finish replies." : !items.length ? kinds.length ? "No results for this measure yet. Run a speed test to add them." : "Nothing measured yet. Test these models, or generate with them, to fill the charts." :
            uneven ? "These replies had different lengths, so times mostly reflect how much each model wrote. Speed tests compare models fairly." : "";
        const uncounted = measure === "rate" ? entries("seconds", task.value).length - items.length : 0;
        if (uncounted) note.textContent += " " + uncounted + (uncounted === 1 ? " result has" : " results have") + " no token count, so a speed test is needed to place " + (uncounted === 1 ? "it." : "them.");
        charts.hidden = !items.length;
        if (!items.length) return;
        title.textContent = measures[measure].label;
        hint.textContent = (sizing ? "Longest first, counting only the answer. Your instructions affect length too." : pondering ? "Shorter means less waiting." : measures[measure].higher ? "Longer is faster." : "Shorter is faster.") + " Double-click a model for its details." + (items.some(item => item.recent.length > 1) ? " Lines mark recent runs." : "");
        const used = Object.keys(places).filter(place => items.some(item => item.place === place));
        key.replaceChildren(...used.map(place => {
            const swatch = element("i");
            swatch.style.setProperty("--mark", `var(${places[place]})`);
            return element("span", {}, swatch, place);
        }));
        scatterTitle.textContent = measures[measure].axis + " by file size";
        scatterHint.textContent = sizing ? "Whether bigger models write more." : measures[measure].higher ? "Best is top left: fast and small." : "Best is bottom left: fast and small.";
        drawBars(items);
        drawScatter(items);
    }

    return {
        view, reload:prompts.load,
        draw(found, chosen, untested, testing, busy, embedders) {
            rows = found;
            current = chosen;
            if (testing) setLabel(testAll, "stop", "Stop testing");
            else if (untested) setLabel(testAll, "play", "Test " + untested + (untested === 1 ? " model" : " models"));
            else testAll.replaceChildren();
            testAll.disabled = busy && !testing;
            prompts.draw(found, embedders, chosen, testing, busy);
            paint();
        },
    };
}
