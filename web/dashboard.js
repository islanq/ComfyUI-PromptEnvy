import { addElement as add, button, element, field, setOptions } from "./components.js";
import { historyImageUrl, request, wordingCounts, wordingOptions } from "./history_store.js";
import { createModal, loadUIStyles, openModal } from "./ui.js";
import { openVocabulary, preferenceButtons } from "./vocabulary.js";

const labels = {tags:"Top tags", pairs:"Tag combinations", picks:"Wildcard picks", models:"Models", clips:"CLIP / text encoders", loras:"LoRAs"};

export async function openDashboard(api, enableDragging, app, entry) {
    await loadUIStyles();
    const drafts = {positive:entry?.positive || "", negative:entry?.negative || ""};
    let version = 0, analysis = 0;
    const days = field("select", "Dashboard period", {onchange:() => { invalidate(); load(); }});
    setOptions(days, [["Last 7 days", "7"], ["Last 30 days", "30"], ["All time", "all"]]);
    days.value = "30";
    const side = field("select", "Prompt side", {onchange:() => {
        input.value = drafts[side.value];
        invalidate();
        load();
    }});
    setOptions(side, [["Positive tags", "positive"], ["Negative tags", "negative"]]);
    const order = field("select", "Rank by", {onchange:load});
    setOptions(order, [["Most used", "uses"], ["Most liked", "likes"]]);
    const input = field("textarea", "Wording draft", {maxLength:8192, value:drafts.positive,
        placeholder:"Enter plain comma-separated tags or phrases", oninput:invalidate});
    const results = element("div", {className:"pe-results", ariaLive:"polite"});
    const status = element("p", {role:"status"});
    const main = element("main");
    const copy = button("Copy draft", async () => {
        try {
            if (!input.value) return;
            await navigator.clipboard.writeText(input.value);
            copy.textContent = "Copied";
            setTimeout(() => copy.textContent = "Copy draft", 1500);
        } catch {
            input.select();
            results.textContent = "Draft selected. Use your copy shortcut.";
        }
    });

    const dialog = createModal("Prompt dashboard", "pe-history pe-dashboard", "Close prompt dashboard");
    dialog.append(element("div", {className:"pe-history-bar"}, dialog.querySelector("header"),
        element("div", {className:"controls"}, days, side, order, button("Refresh", load))),
    element("section", {className:"pe-wording"}, element("b", {textContent:"Explore wording"}),
        " · Similar contexts can have different meanings. ", input, button("Find alternatives", analyze), " ", copy, " ",
        button("Vocabulary", () => openVocabulary(api, enableDragging, side.value, invalidate)), " ",
        element("small", {textContent:"Draft only · Uses the selected side and period"}), results),
    status, main);

    function visuals(grid, data, average) {
        const {calendar, cloud, gallery, totals, longest} = data;
        const heat = add(grid, "section");
        const head = add(heat, "div", "", "pe-month");
        add(head, "b", "Activity · UTC");
        const month = add(head, "select");
        month.setAttribute("aria-label", "Activity month");
        const months = [...new Set(Object.keys(calendar).map(date => date.slice(0,7)))].sort().reverse();
        for (const key of months) month.add(new Option(key, key));
        const cells = add(heat, "div", "", "pe-calendar");
        const readout = add(heat, "small");
        readout.setAttribute("aria-live", "polite");
        const peak = Math.max(...Object.values(calendar));
        function drawMonth() {
            cells.replaceChildren();
            for (const label of ["Mo","Tu","We","Th","Fr","Sa","Su"]) add(cells, "small", label);
            const first = new Date(month.value + "-01T00:00:00Z");
            const offset = (first.getUTCDay() + 6) % 7;
            const cursor = new Date(first);
            let count = 0;
            while (cursor.getUTCMonth() === first.getUTCMonth()) {
                const date = cursor.toISOString().slice(0,10);
                const runs = calendar[date] || 0;
                count += runs;
                const day = add(cells, "button", cursor.getUTCDate());
                if (cursor.getUTCDate() === 1) day.style.gridColumnStart = offset + 1;
                day.disabled = date < data.start || date > data.end;
                day.title = date + " · " + runs + (runs === 1 ? " run" : " runs");
                day.setAttribute("aria-label", day.title);
                if (runs) day.style.background = "color-mix(in srgb, var(--accent) " +
                    (15 + 45 * Math.sqrt(runs / peak)) + "%, transparent)";
                day.onclick = day.onfocus = () => readout.textContent = day.title;
                cursor.setUTCDate(cursor.getUTCDate() + 1);
            }
            readout.textContent = count + " runs in range · Stronger green shows more activity";
        }
        month.onchange = drawMonth;
        drawMonth();

        const words = add(grid, "section");
        add(words, "b", "Tag cloud · " + side.value);
        const wrap = add(words, "div", "", "pe-cloud");
        const summary = add(words, "small", cloud.length ? "Select a tag to see its results." : "No matching tags.");
        summary.setAttribute("aria-live", "polite");
        for (const tag of cloud) {
            const chip = add(wrap, "button", tag.label);
            chip.style.fontSize = (12 + 12 * tag[order.value] / cloud[0][order.value]) + "px";
            chip.onclick = () => {
                for (const el of wrap.children) el.setAttribute("aria-pressed", String(el === chip));
                summary.textContent = tag.label + " · " + tag.uses + " used · " + tag.likes +
                    " liked · " + average(tag) + " · " + tag.rated + " rated";
            };
        }

        const milestones = add(grid, "section");
        add(milestones, "b", "Personal milestones · selected period");
        for (const [label, value, targets] of [
            ["Recorded runs", totals.uses, [10,50,100,250,500,1000]],
            ["Day streak", longest, [3,7,14,30,60,100,365]],
            ["Favorites", totals.favorites, [1,5,10,25,50,100]],
            ["A/B winners", totals.winners, [1,5,10,25,50,100]],
        ]) {
            const goal = targets.find(n => n > value) || targets.at(-1);
            const achieved = targets.filter(n => n <= value).at(-1);
            const line = add(milestones, "div", "", "pe-goal");
            add(line, "span", label + (achieved ? " · ✓ " + achieved : ""));
            add(line, "small", value >= goal ? value + " · Complete" : value + " / " + goal);
            const bar = add(line, "progress");
            bar.max = goal;
            bar.value = Math.min(value, goal);
            bar.setAttribute("aria-label", label);
        }

        const showcase = add(grid, "section");
        add(showcase, "b", "Highest-rated outputs");
        if (!gallery.length) add(showcase, "p", "Rate a run with a saved output in Prompt history to see it here.");
        const cards = add(showcase, "div", "", "pe-showcase");
        for (const item of gallery) {
            const card = add(cards, "a");
            card.href = historyImageUrl(api, item.image);
            card.target = "_blank";
            card.rel = "noopener noreferrer";
            card.title = item.date + " · Seed " + item.seed + " · " + item.image.filename;
            const img = add(card, "img");
            img.alt = item.image.filename;
            img.loading = "lazy";
            img.onerror = () => img.replaceWith("Image unavailable");
            img.src = card.href;
            add(card, "small", item.rating + " ★ · " + item.date);
        }
    }
    function render(data) {
        const {totals:t, groups, activity, truncated, activeDays, peak, longest} = data;
        if (!t.uses) {
            status.textContent = "No runs in this period. Try All time or enable Record executed prompts in History settings and queue a prompt.";
            return;
        }
        status.textContent = (truncated ? "Latest 1,000 runs only. " : "") +
            "Liked = favorite, rated 4–5 or an A/B winner. Each run counts once. Side filters tags, combinations and wildcard picks.";
        const stats = add(main, "div", "", "stats");
        const average = row => row.rated ? (row.stars / row.rated).toFixed(1) + " ★" : "Unrated";
        for (const [label, value] of Object.entries({
            Runs:t.uses, "Active days":activeDays, "Image links":t.images, Favorites:t.favorites,
            "A/B winners":t.winners, Locked:t.locked, ["Rated · " + t.rated]:average(t),
        })) add(add(stats, "span", label), "b", value);
        const grid = add(main, "div", "", "grid");
        const chart = add(grid, "section");
        add(chart, "b", "Daily runs · last " + activity.length + " days (UTC)");
        const highlight = add(chart, "div");
        highlight.style.marginTop = "12px";
        add(highlight, "small", "Busiest day · " + peak[0] + " · " + peak[1] + (peak[1] === 1 ? " run" : " runs"));
        add(highlight, "br");
        add(highlight, "small", "Longest streak · " + longest + (longest === 1 ? " day" : " days"));
        const bars = add(chart, "div", "", "days");
        const max = Math.max(1, ...activity.map(day => day[1]));
        const caption = add(chart, "small", activity[0][0] + " – " + activity.at(-1)[0] + " · Select a day");
        for (const [date, count] of activity) {
            const bar = add(bars, "button");
            bar.title = date + " · " + count + (count === 1 ? " run" : " runs");
            bar.setAttribute("aria-label", bar.title);
            bar.onclick = bar.onfocus = bar.onmouseenter = () => caption.textContent = bar.title;
            add(bar, "i").style.height = (count / max * 100) + "%";
        }
        visuals(grid, data, average);
        for (const [key, title] of Object.entries(labels)) {
            const section = add(grid, "section");
            add(section, "b", title);
            const rows = groups[key];
            if (!rows.length) {
                add(section, "p", key === "picks" && !t.withPicks ? "No recorded picks on this side." : "No matching runs.");
                continue;
            }
            for (const row of rows) {
                const rank = add(section, "div", "", "rank");
                add(rank, "span", row.label);
                add(rank, "small", row.uses + " used · " + row.likes + " liked · " + average(row));
                add(rank, "i").style.width = (100 * row[order.value] / rows[0][order.value]) + "%";
            }
        }
    }
    async function load() {
        const ticket = ++version;
        main.replaceChildren();
        status.textContent = "Reading history…";
        try {
            const result = await request(api, "GET", {dashboard:1, days:days.value, side:side.value, order:order.value});
            if (ticket === version) render(result);
        } catch (error) {
            if (ticket === version) status.textContent = error.message;
        }
    }
    function invalidate() {
        analysis++;
        results.replaceChildren();
        drafts[side.value] = input.value;
    }
    async function analyze() {
        const ticket = ++analysis;
        const text = input.value;
        results.textContent = "Checking history…";
        try {
            const options = await wordingOptions(api, text, side.value, days.value);
            if (ticket !== analysis) return;
            if (!options.length) {
                results.textContent = "No repeats or related phrases found. Try All time or a phrase from a saved prompt.";
                return;
            }
            const {family, counts} = await wordingCounts(api, app, text, options);
            if (ticket !== analysis) return;
            results.replaceChildren();
            add(results, "small", family + (counts ? " · Full prompt token counts" : " · Token counts unavailable"));
            options.map((o, i) => ({...o, tokens:counts?.[i+1]?.tokens}))
                .sort((a,b) => Number(b.kind === "prefer") - Number(a.kind === "prefer") || a.tokens - b.tokens).forEach(option => {
                    const row = add(results, "section");
                    add(row, "b", option.label);
                    if (counts) {
                        const diff = counts[0].tokens - option.tokens;
                        add(row, "span", " · " + counts[0].tokens + " → " + option.tokens +
                            (diff > 0 ? " · Save " + diff + (diff === 1 ? " token" : " tokens") : diff < 0 ? " · Costs " + -diff + " more" : " · Same count"));
                    }
                    add(row, "p", option.text);
                    add(row, "small", option.evidence);
                    preferenceButtons(api, row, option, side.value, analyze);
                    const button = add(row, "button", "Try in draft");
                    button.onclick = () => {
                        input.value = option.text;
                        invalidate();
                        input.focus();
                    };
                });
        } catch (error) {
            if (ticket === analysis) results.textContent = error.message;
        }
    }
    openModal(dialog, enableDragging);
    load();
}
