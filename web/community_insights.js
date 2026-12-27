// Plain-language analytics for a trained collection, and a box to try the balance on any text.
import { element, field } from "./components.js";

const offered = 6, compared = 8;
const percent = value => value > 0 && value < .01 ? "<1%" : Math.round(value * 100) + "%";

// How a prompt's suggestions change from only the history to the current balance.
export function compareBalance(personal, embedding, text, balance) {
    const before = personal.goesWith(text, offered).map(row => row.text.toLowerCase());
    const rows = personal.goesWith(text, offered, {embedding, balance});
    const names = rows.map(row => row.text.toLowerCase());
    const most = Math.max(...rows.map(row => row.score));
    return {
        rows:rows.map((row, i) => {
            const community = (row.community ?? 0) / most, was = before.indexOf(names[i]);
            return {text:row.text, partner:row.partner, community, yours:row.score / most - community,
                move:was < 0 ? "New" : was === i ? "" : "was #" + (was + 1)};
        }),
        dropped:before.filter(name => !names.includes(name)),
    };
}

// Where the community's wording and yours differ most, as shares of each one's prompts.
export function compareWording(personal, embedding) {
    const total = personal.texts.length;
    const rows = embedding.names.slice(0, 1000).map((name, i) => ({name, words:embedding.words[i], community:embedding.share[i],
        yours:total ? personal.owning(embedding.words[i]).size / total : 0}));
    const top = side => {
        const used = new Set(), chosen = [], gap = row => (side === "community" ? 1 : -1) * (row.community - row.yours) * Math.sqrt(row.words.length);
        for (const row of rows.filter(row => gap(row) > .005).sort((a, b) => gap(b) - gap(a))) {
            if (row.words.some(word => used.has(word))) continue;
            for (const word of row.words) used.add(word);
            if (chosen.push(row) === compared) break;
        }
        return chosen;
    };
    const common = rows.slice(0, 200);
    return {community:top("community"), yours:top("yours"), unused:common.filter(row => !row.yours).length / common.length};
}

const legend = () => element("p", {className:"pe-insight-legend"}, element("i", {className:"pe-yours"}), "Your history", element("i", {className:"pe-theirs"}), "Community");
const bar = (kind, width) => {
    const el = element("i", {className:kind});
    el.style.width = 100 * width + "%";
    return el;
};

// Suggestions that glide to their new places. A row that rises or appears flashes green, one that sinks flashes red.
function movingList() {
    const view = element("ol"), items = new Map();
    let order;
    function create(row) {
        const arrow = element("b", {ariaHidden:"true"}), yours = bar("pe-yours", 0), theirs = bar("pe-theirs", 0);
        const bars = element("span", {className:"pe-insight-bar", role:"img"}, yours, theirs), move = element("small");
        return {arrow, yours, theirs, bars, move, el:element("li", {}, element("span", {}, row.text + " ", arrow), bars, move)};
    }
    function flash(item, up) {
        for (const animation of item.flashes ?? []) animation.cancel();
        item.arrow.textContent = up ? "▲" : "▼";
        item.arrow.style.color = up ? "#5fd39f" : "#ff7b7b";
        item.flashes = [
            item.el.animate([{backgroundColor:up ? "#2f9e7899" : "#c9434a99"}, {backgroundColor:"transparent"}], {duration:1800, easing:"ease-out"}),
            item.arrow.animate([{opacity:1}, {opacity:1, offset:.6}, {opacity:0}], {duration:2600, fill:"forwards"}),
        ];
    }
    function show(rows) {
        const names = rows.map(row => row.text.toLowerCase()), before = order;
        const tops = new Map([...items].map(([name, item]) => [name, item.el.getBoundingClientRect().top]));
        for (const name of [...items.keys()]) if (!names.includes(name)) items.delete(name);
        rows.forEach((row, i) => { if (!items.has(names[i])) items.set(names[i], create(row)); });
        const shown = names.map(name => items.get(name));
        for (const {slide} of shown) slide?.cancel();
        // Moving an element ends its transitions, so leave the list alone while the order holds.
        if (names.join() !== before?.join()) view.replaceChildren(...shown.map(item => item.el));
        shown.forEach((item, i) => {
            const row = rows[i], was = before?.indexOf(names[i]) ?? i;
            const from = tops.has(names[i]) ? tops.get(names[i]) - item.el.getBoundingClientRect().top : 0;
            if (from && !matchMedia("(prefers-reduced-motion: reduce)").matches)
                item.slide = item.el.animate([{transform:"translateY(" + from + "px)"}, {transform:"none"}], {duration:450, easing:"ease-out"});
            if (was !== i) flash(item, was < 0 || was > i);
            item.yours.style.width = 100 * row.yours + "%";
            item.theirs.style.width = 100 * row.community + "%";
            item.bars.ariaLabel = "Your history " + percent(row.yours) + ", community " + percent(row.community);
            item.el.title = "Goes with “" + row.partner + "”";
            item.move.textContent = row.move;
            item.move.title = row.move === "New" ? "Not suggested by your history alone" : row.move && "Its place with your history alone";
        });
        order = names;
    }
    return {view, show};
}

export function mountInsights({set, embedding, personal, inUse, slider}) {
    const {score, common, prompts, phrases} = set.trained, wording = compareWording(personal, embedding), known = personal.texts.length;
    const normal = set.prompts - set.promoted - set.downvoted - set.omitted;
    const steered = 3 * (set.promoted + set.extra), weight = steered + normal + set.downvoted / 4;
    const tile = (value, label, detail) => {
        const number = element("strong", {textContent:value});
        return {number, view:element("div", {}, number, element("b", {textContent:label}), element("small", {textContent:detail}))};
    };
    const say = tile("", "say in your suggestions", inUse ? "In use now. The rest comes from your history." : "Preview only. Click Use for suggestions to turn it on.");
    const tiles = element("div", {className:"pe-insight-tiles"},
        tile(prompts.toLocaleString(), "prompts studied", "By " + set.creators.toLocaleString() + " creators. The busiest made " + percent(set.busiest) + ".").view,
        tile(percent(weight ? steered / weight : 0), "steered by your favorites", steered ? "Promoted and vault prompts count three times." : "Promote prompts or add a vault to steer it.").view,
        tile(phrases.toLocaleString(), "words and phrases learned", known ? percent(wording.unused) + " of its 200 most common are new to you." : "Compared with your history once you record prompts.").view,
        say.view);

    const text = field("textarea", "Try a phrase or prompt", {rows:2, placeholder:"Type part of a prompt", value:embedding.names[embedding.words.findIndex(words => words.length > 1)] ?? embedding.names[0]});
    const summary = element("p", {role:"status"}), dropped = element("small"), list = movingList();
    function update() {
        const balance = Number(slider.value) / 100;
        say.number.textContent = slider.value + "%";
        const {rows, dropped:gone} = compareBalance(personal, embedding, text.value, balance);
        const theirs = rows.filter(row => row.community > row.yours).length;
        summary.textContent = !text.value.trim() ? "Type something to see what would be suggested next." :
            !rows.length ? "Neither side knows wording that goes with this yet. Try a more common phrase." :
            "At " + slider.value + "% community, " + theirs + " of " + rows.length + " suggestions come mostly from the community and " + (rows.length - theirs) + " from your history.";
        list.show(rows);
        dropped.textContent = gone.length ? "Pushed out by the community: " + gone.join(", ") : "";
    }
    text.oninput = update;
    slider.addEventListener("input", function moved() {
        if (tiles.isConnected) update();
        else slider.removeEventListener("input", moved);
    });

    const lead = common ? score / common - 1 : 0;
    const guess = (label, value, kind) => element("li", {}, element("span", {textContent:label}),
        element("span", {className:"pe-insight-bar"}, bar(kind, value / offered)), element("small", {textContent:value + " of " + offered}));
    const difference = (title, rows, empty) => element("section", {}, element("b", {textContent:title}), rows.length ? element("ol", {}, ...rows.map(row => {
        const widest = Math.max(...rows.flatMap(({yours, community}) => [yours, community]));
        return element("li", {}, element("span", {textContent:row.name}), element("span", {className:"pe-insight-pair"},
            bar("pe-yours", row.yours / widest), element("small", {textContent:percent(row.yours)}),
            bar("pe-theirs", row.community / widest), element("small", {textContent:percent(row.community)})));
    })) : element("p", {textContent:empty}));
    update();
    return element("div", {className:"pe-insights"}, tiles,
        element("section", {},
            element("b", {textContent:"Try it: what would be suggested next?"}), text,
            element("p", {textContent:"Move the balance slider at the top and watch the list change. Longer bars rank higher."}),
            legend(), summary, list.view, dropped),
        element("section", {},
            element("b", {textContent:"Is it any good?"}),
            element("p", {textContent:score === null ? "Too few creators to test fairly. Collect more prompts to get a score." :
                (lead > .05 ? "Yes. It guesses " + percent(lead) + " better than always offering the most common wording." :
                    lead < -.05 ? "Not yet. Always offering the most common wording does better. Collect more prompts or use fewer tags." :
                    "About as well as always offering the most common wording. More prompts or fewer tags may help.")}),
            score === null ? "" : element("ol", {}, guess("This embedding", score, "pe-theirs"), guess("Most common wording", common, "pe-neutral")),
            score === null ? "" : element("small", {textContent:"Tested on creators it had never seen: given half of a prompt, how many of its 6 suggestions did they really use in the rest?"})),
        known ? element("section", {}, element("b", {textContent:"How your style differs"}),
            element("p", {textContent:"The share of prompts using each phrase, in your " + known.toLocaleString() + " recorded prompts and in this training."}), legend(),
            element("div", {className:"pe-insight-columns"},
                difference("The community uses these more", wording.community, "Nothing stands out."),
                difference("You use these more", wording.yours, "Nothing stands out."))) : "");
}
