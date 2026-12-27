import { addElement as add, button, element, field, setOptions, toolbar } from "./components.js";
import { historyImageUrl, request, wordingCounts, wordingOptions } from "./history_store.js";
import { progress } from "./predictions.js";
import { createModal, loadUIStyles, openModal } from "./ui.js";
import { openVocabulary, preferenceButtons } from "./vocabulary.js";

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
    setOptions(side, [["Positive prompts", "positive"], ["Negative prompts", "negative"]]);
    const order = field("select", "Rank by", {onchange:load});
    setOptions(order, [["Most used", "uses"], ["Most liked", "likes"]]);
    const input = field("textarea", "Wording draft", {maxLength:8192, value:drafts.positive,
        placeholder:"Enter plain comma-separated tags or phrases", oninput:invalidate});
    const results = element("div", {className:"pe-results", ariaLive:"polite"});
    const status = element("p", {role:"status"});
    const pages = {Overview:element("main"), Words:element("main"), Learning:element("main"), Setup:element("main")};
    const wording = element("section", {className:"pe-wording"});
    const tabs = [...Object.keys(pages), "Try wording"].map(label => button(label, () => showPage(label)));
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

    const dialog = createModal("Prompt dashboard", "pe-history pe-dashboard pe-pages", "Close prompt dashboard");
    dialog.append(element("div", {className:"pe-history-bar"}, dialog.querySelector("header"),
        element("div", {className:"controls"}, days, side, order, button("Refresh", load)),
        toolbar("Dashboard pages", {Pages:tabs})),
    wording, status, ...Object.values(pages));
    wording.append(element("p", {textContent:"Finds repeated tags, and phrases you use in similar prompts that could replace each other. Changes stay in this draft."}), input,
        button("Find alternatives", analyze), " ", copy, " ",
        button("Vocabulary", () => openVocabulary(api, enableDragging, side.value, invalidate)), " ",
        results);

    function showPage(label) {
        for (const tab of tabs) tab.ariaCurrent = tab.textContent === label ? "page" : "false";
        for (const [name, page] of Object.entries(pages)) page.hidden = name !== label;
        wording.hidden = label !== "Try wording";
        status.hidden = !wording.hidden;
        if (label === "Learning" && !pages.Learning.firstChild) learning();
    }

    // Ratings are optional, so mention them only where there are some.
    function counts(row) {
        return [row.uses + (row.uses === 1 ? " run" : " runs"), row.likes && row.likes + " liked",
            row.rated && (row.stars / row.rated).toFixed(1) + " ★"].filter(Boolean).join(" · ");
    }

    function ranking(title, rows, note, choose) {
        const section = element("section", {}, element("b", {textContent:title}), element("small", {textContent:note}));
        for (const row of rows) {
            const rank = element(choose ? "button" : "div", {className:"rank", title:row.label},
                element("span", {textContent:choose ? row.label : row.label.split(/[\\/]/).pop()}),
                element("small", {textContent:choose ? row[order.value] : counts(row)}), element("i"));
            rank.lastChild.style.width = 100 * row[order.value] / rows[0][order.value] + "%";
            if (choose) {
                rank.type = "button";
                rank.onclick = () => choose(row, rank);
            }
            section.append(rank);
        }
        return section;
    }

    function overview({totals, activity, activeDays, gallery}) {
        const stats = element("div", {className:"stats"}, ...Object.entries({
            Runs:totals.uses, "Different prompts":totals.prompts, "Different words":totals.words, "Days used":activeDays,
            ...totals.likes && {"Liked runs":totals.likes},
        }).map(([label, value]) => element("span", {}, label, element("b", {textContent:value.toLocaleString()}))));

        const most = Math.max(1, ...activity.map(([, count]) => count));
        const caption = element("small", {ariaLive:"polite", textContent:"Point at a day to see its runs."});
        const bars = element("div", {className:"days"}, ...activity.map(([date, count]) => {
            const label = date + " · " + count + (count === 1 ? " run" : " runs");
            const show = () => caption.textContent = label;
            const bar = element("button", {type:"button", ariaLabel:label, onclick:show, onfocus:show, onmouseenter:show}, element("i"));
            bar.firstChild.style.height = count / most * 100 + "%";
            return bar;
        }));
        const chart = element("section", {}, element("b", {textContent:"Runs per day"}), bars,
            element("div", {className:"axis"}, element("small", {textContent:activity[0][0]}), caption, element("small", {textContent:"Today (UTC)"})));

        const rated = gallery.some(item => item.rating);
        const showcase = element("section", {hidden:!gallery.length}, element("b", {textContent:rated ? "Highest-rated images" : "Latest images"}),
            element("div", {className:"pe-showcase"}, ...gallery.map(item => {
                const href = historyImageUrl(api, item.image);
                const img = element("img", {alt:item.image.filename, loading:"lazy", onerror:() => img.replaceWith("Image unavailable"), src:href});
                return element("a", {href, target:"_blank", rel:"noopener noreferrer", title:"Seed " + item.seed + " · " + item.image.filename},
                    img, element("small", {textContent:(item.rating ? item.rating + " ★ · " : "") + item.date}));
            })));
        pages.Overview.replaceChildren(stats, chart, showcase);
    }

    function words({groups}) {
        const detail = element("div", {className:"pe-word-detail", ariaLive:"polite"});
        const grid = element("div", {className:"grid"});
        function choose(row, rank) {
            for (const el of grid.querySelectorAll(".rank")) el.ariaPressed = String(el === rank);
            detail.replaceChildren(element("small", {textContent:row.next ?
                "In " + row.uses + (row.uses === 1 ? " prompt" : " prompts") + (row.likes ? " · " + row.likes + " liked" : "") : counts(row)}));
            rank.after(detail);
            if (row.next?.length) detail.append(element("p", {}, "Usually followed by ",
                ...row.next.map(([word, share]) => element("span", {className:"pe-next"}, word + " ", element("small", {textContent:Math.round(share * 100) + "%"})))));
            else if (row.next) detail.append(element("p", {textContent:"Usually ends the phrase."}));
            if (row.pairs?.length) detail.append(element("p", {}, "Often paired with ",
                ...row.pairs.map(([word, share, usual]) => element("span", {className:"pe-next",
                    title:"In " + Math.round(share * 100) + "% of prompts with " + row.label + ", and " + Math.round(usual * 100) + "% of all prompts"},
                    word + " ", element("small", {textContent:Math.round(share * 100) + "% vs " + Math.round(usual * 100) + "%"})))),
                element("small", {textContent:"Share of prompts with “" + row.label + "” vs all your prompts."}));
        }
        const unit = order.value === "likes" ? "Liked prompts" : "Prompts";
        grid.append(ranking("Phrases", groups.phrases, unit + " using each phrase", choose),
            ranking("Words", groups.words, unit + " using each word", choose),
            ranking("Tags", groups.tags, "Runs using each comma-separated part", choose));
        for (const section of grid.children) if (!section.querySelector(".rank")) section.append(element("p", {textContent:"Nothing repeated yet."}));
        pages.Words.replaceChildren(element("p", {textContent:"What your prompts are made of. Choose a word or phrase to see what usually comes next and what it is paired with."}), grid);
    }

    // Replays history to show how much better the editor guesses as more prompts are learned.
    async function learning() {
        const page = pages.Learning, ticket = version;
        page.replaceChildren(element("p", {textContent:"Testing predictions on your newest prompts…"}));
        try {
            const texts = (await request(api, "GET", {texts:1}))[side.value];
            const steps = await progress(texts);
            if (ticket !== version) return;
            if (!steps.length) {
                page.replaceChildren(element("p", {textContent:"Record at least 20 different prompts to see how predictions improve. You have " + texts.length + "."}));
                return;
            }
            const last = steps.at(-1);
            const section = element("section", {}, element("b", {textContent:"Right word offered after two letters"}),
                element("small", {textContent:"Tested on your newest prompts, which are left out of what it learns here."}));
            for (const {prompts, words, right} of steps) {
                const rank = element("div", {className:"rank"},
                    element("span", {textContent:"First " + prompts.toLocaleString() + " prompts"}),
                    element("small", {textContent:Math.round(right * 100) + "% · " + words.toLocaleString() + " words known"}), element("i"));
                rank.lastChild.style.width = right * 100 + "%";
                section.append(rank);
            }
            page.replaceChildren(element("p", {textContent:"How well predictions know your wording, using all recorded " + side.value + " prompts and templates in the latest 3,000 runs."}),
                element("div", {className:"stats"}, ...Object.entries({"Prompts learned":texts.length.toLocaleString(),
                    "Words known":last.words.toLocaleString(), "Right word offered":Math.round(last.right * 100) + "%"})
                    .map(([label, value]) => element("span", {}, label, element("b", {textContent:value})))), section);
        } catch (error) {
            if (ticket === version) page.replaceChildren(element("p", {textContent:error.message}));
        }
    }

    function setup({groups}) {
        const sections = [["Models", groups.models], ["LoRAs", groups.loras], ["Text encoders", groups.clips],
            ["Wildcard picks", groups.picks]].filter(([, rows]) => rows.length).map(([title, rows]) => ranking(title, rows, ""));
        pages.Setup.replaceChildren(sections.length ? element("div", {className:"grid"}, ...sections) :
            element("p", {textContent:"No models, LoRAs or wildcard picks recorded in this period."}));
    }

    function render(data) {
        order.hidden = !data.totals.likes && order.value === "uses";
        if (!data.totals.uses) {
            status.textContent = "No runs in this period. Try All time, or turn on Record executed prompts in History settings and queue a prompt.";
            return;
        }
        status.textContent = data.truncated ? "Showing the latest " + data.limit.toLocaleString() + " runs." : "";
        overview(data);
        words(data);
        setup(data);
        if (!pages.Learning.hidden) learning();
    }

    async function load() {
        const ticket = ++version;
        for (const page of Object.values(pages)) page.replaceChildren();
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
    showPage(entry ? "Try wording" : "Overview");
    openModal(dialog, enableDragging);
    load();
}
