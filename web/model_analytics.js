import { button, element, field, setOptions } from "./components.js";

const measures = {
    rate:{label:"Writing speed", axis:"Tokens per second", unit:" tok/s", higher:true},
    seconds:{label:"Reply time", axis:"Seconds per reply", unit:" s"},
    load:{label:"Loading time", axis:"Seconds to load", unit:" s"},
};
// Color shows where a model ran, so it never changes with rank or filters.
const places = {GPU:"--gpu", ComfyUI:"--comfyui", "CPU or partial GPU":"--cpu"};
const placeOf = device => places[device] ? device : "CPU or partial GPU";
const short = name => name.replace(/\.(?:gguf|safetensors|sft)$/i, "");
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
export function modelAnalytics({choose, test, size}) {
    let measure = "rate", rows = [], current, picked;
    const task = field("select", "Task", {onchange:() => { picked = task.value; paint(); }});
    const tabs = element("div", {role:"group", ariaLabel:"Measure"}, ...Object.entries(measures).map(([key, {label}]) => {
        const tab = button(label, () => { measure = key; paint(); });
        tab.dataset.measure = key;
        return tab;
    }));
    const taskLabel = element("label", {}, "Task ", task);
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
    const view = element("div", {className:"pe-analytics", role:"region", ariaLabel:"Analytics", hidden:true},
        element("div", {className:"pe-analytics-controls"}, tabs, taskLabel, testAll), tiles, note, charts, tip);

    // One entry per model and device. Loading doesn't depend on the task, so it combines them all.
    function entries(by, kind) {
        return rows.flatMap(row => {
            const speeds = (row.speeds ?? []).filter(speed => by === "load" ? speed.loads : speed.kind === kind && speed[by]);
            return [...Map.groupBy(speeds, speed => speed.device)].map(([device, group]) => {
                const weight = speed => by === "load" ? speed.loads : speed.runs;
                const runs = group.reduce((sum, speed) => sum + weight(speed), 0);
                return {row, device, runs, id:row.id + device, place:placeOf(device),
                    value:group.reduce((sum, speed) => sum + speed[by] * weight(speed), 0) / runs,
                    recent:group.flatMap(speed => speed.recent ?? []).map(run => run[by]).filter(Boolean)};
            });
        }).sort((a, b) => measures[by].higher ? b.value - a.value : a.value - b.value);
    }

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
            const bar = button("", () => choose(item.row));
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
            point.addEventListener("click", () => choose(item.row));
            chart.append(interactive(point, item));
        }
        const name = short(named.row.name), end = x(named.row.bytes / 1e9) > width / 2;
        chart.append(svg("text", {x:x(named.row.bytes / 1e9) + (end ? -11 : 11), y:y(named.value) + 4, "text-anchor":end ? "end" : "start", "pointer-events":"none"},
            name.length > 30 ? name.slice(0, 29) + "…" : name));
        scatter.replaceChildren(chart);
    }

    function paint() {
        const kinds = [...new Set(rows.flatMap(row => (row.speeds ?? []).map(speed => speed.kind)))].sort();
        setOptions(task, kinds.map(kind => [kind, kind]));
        task.value = kinds.includes(picked) ? picked : kinds.includes("Speed test") ? "Speed test" : kinds.includes("Text") ? "Text" : kinds[0] ?? "";
        for (const tab of tabs.children) tab.setAttribute("aria-pressed", String(tab.dataset.measure === measure));
        taskLabel.hidden = measure === "load" || !kinds.length;
        tip.hidden = true;
        const items = entries(measure, task.value), writing = entries("rate", task.value);
        const best = [["Fastest writer", writing[0], "rate"], ["Fastest that sees images", writing.find(item => item.row.vision === "ready"), "rate"],
            ["Quickest to load", entries("load")[0], "load"]].filter(([, item]) => item);
        tiles.replaceChildren(...best.map(([label, item, by]) => {
            const tile = button("", () => choose(item.row));
            tile.append(element("small", {textContent:label}), element("strong", {textContent:show(item.value, by)}), element("span", {textContent:short(item.row.name)}));
            return tile;
        }));
        const uneven = measure !== "load" && task.value !== "Speed test";
        note.textContent = !items.length ? kinds.length ? "No results for this measure yet. Run a speed test to add them." : "Nothing measured yet. Test these models, or generate with them, to fill the charts." :
            uneven ? "These replies had different lengths, so times mostly reflect how much each model wrote. Speed tests compare models fairly." : "";
        const uncounted = measure === "rate" ? entries("seconds", task.value).length - items.length : 0;
        if (uncounted) note.textContent += " " + uncounted + (uncounted === 1 ? " result has" : " results have") + " no token count, so a speed test is needed to place " + (uncounted === 1 ? "it." : "them.");
        charts.hidden = !items.length;
        if (!items.length) return;
        title.textContent = measures[measure].label;
        hint.textContent = (measures[measure].higher ? "Longer is faster." : "Shorter is faster.") + (items.some(item => item.recent.length > 1) ? " Lines mark recent runs." : "");
        const used = Object.keys(places).filter(place => items.some(item => item.place === place));
        key.replaceChildren(...used.map(place => {
            const swatch = element("i");
            swatch.style.setProperty("--mark", `var(${places[place]})`);
            return element("span", {}, swatch, place);
        }));
        scatterTitle.textContent = measures[measure].axis + " by file size";
        scatterHint.textContent = measures[measure].higher ? "Best is top left: fast and small." : "Best is bottom left: fast and small.";
        drawBars(items);
        drawScatter(items);
    }

    return {
        view,
        draw(found, chosen, untested, testing, busy) {
            rows = found;
            current = chosen;
            testAll.textContent = testing ? "Stop testing" : "Test " + untested + (untested === 1 ? " model" : " models");
            testAll.hidden = !testing && !untested;
            testAll.disabled = busy && !testing;
            paint();
        },
    };
}
