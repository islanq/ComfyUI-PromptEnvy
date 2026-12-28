// Work the model dashboard does one at a time: lookups, tests, locking and deleting.
// picker is the shared object from model_picker.js.
import { speedText } from "./model_badges.js";
import { runTestJobs, speedOf, testModel, untestedModels } from "./model_store.js";

export function modelJobs(picker) {
    const {api, ask, note} = picker;
    const about = (row, action, extra) => ask({provider:row.provider, model:row.model, action, ...extra});
    const failed = (label, failures) => failures.length ? " " + label + ": " + failures.join("; ") : "";

    // Run a task unless another is running, then show its outcome.
    async function work(message, task) {
        if (picker.busy) return;
        setBusy(true);
        note.textContent = message;
        picker.render();
        try { note.textContent = await task() ?? ""; }
        catch (error) { note.textContent = error.message; }
        setBusy(false);
        picker.render();
    }
    function setBusy(busy) {
        picker.busy = picker.rescan.disabled = picker.lookupAll.disabled = busy;
    }
    // Run a test that its own button can stop. picker.testing is set until it ends.
    function runTest(message, task) {
        if (picker.testing) return picker.testing.abort();
        if (picker.busy) return;
        const {signal} = picker.testing = new AbortController();
        work(message, async () => {
            try { return await task(signal); }
            finally { picker.testing = null; }
        });
    }

    async function identify(row) {
        Object.assign(row, await about(row, "lookup"));
        return row.card.missing ? "No exact match found for " + row.name + "." : "Matched " + row.card.repo + ".";
    }
    function lookupMissing() {
        const missing = picker.rows.filter(row => !row.card && ["native", "comfy"].includes(row.provider));
        work("Looking up models…", async () => {
            const failures = [];
            for (const [index, row] of missing.entries()) {
                if (picker.box.hidden) return "Lookup paused. " + index + " of " + missing.length + " checked.";
                note.textContent = "Looking up " + (index + 1) + " of " + missing.length + " · " + row.name;
                try { await identify(row); }
                catch (error) { failures.push(row.name + " · " + error.message); }
                picker.render();
            }
            const matched = picker.rows.filter(row => row.card?.repo).length;
            return matched + " of " + picker.rows.length + " models matched." + failed("Not checked", failures);
        });
    }

    const reply = (row, body, signal) => testModel(api, row, body, signal, picker.comfy.encoder_types);
    async function measure(row, signal) {
        row.speeds = (await reply(row, {action:"speed"}, signal)).speeds;
    }
    function testMissing(found) {
        const waiting = untestedModels(found);
        runTest("Testing models…", async signal => {
            const failures = [];
            let tested = 0;
            for (const row of waiting) {
                if (picker.box.hidden || signal.aborted) break;
                note.textContent = "Testing " + (tested + failures.length + 1) + " of " + waiting.length + " · " + row.name;
                try { await measure(row, signal); tested++; }
                catch (error) { if (!signal.aborted) failures.push(row.name + " · " + error.message); }
                picker.render();
            }
            return tested + " of " + waiting.length + " models tested." + failed("Failed", failures);
        });
    }
    // Score replies saved earlier, then run and score new ones.
    function runPrompts(jobs, embedder, saved = []) {
        runTest("Running prompt tests…", async signal => {
            const score = async (ids, failures) => {
                note.textContent = "Scoring " + ids.length + " replies…";
                try { await ask({provider:"native", model:embedder, action:"score", ids}); }
                catch (error) { failures.push("Scoring · " + error.message); }
                await picker.analytics.reload();
            };
            const early = [];
            if (saved.length) await score(saved, early);
            const {finished, failures:later} = await runTestJobs(jobs, {
                score, signal, hidden:() => picker.box.hidden,
                reply:({row, body}) => reply(row, {...body, action:"evaluate"}, signal),
                progress(tried, {row, name}) { note.textContent = "Reply " + tried + " of " + jobs.length + " · " + row.name + " · " + name; },
            });
            return (jobs.length ? finished + " of " + jobs.length + " replies finished." : "Saved replies scored.") + failed("Failed", [...early, ...later]);
        });
    }

    // Record or remove a reply that ignored its instructions.
    async function ding(body) {
        const result = await ask({...body, action:"ding"});
        const row = picker.rows.find(row => row.id === body.provider + ":" + body.model);
        if (row) row.dings = result.dings;
        return result;
    }

    // Count a generation whose reply went into the prompt. Zen is already closed, so a failure only reaches the console.
    async function keep(body) {
        try {
            const {outcomes} = await ask({...body, action:"keep"});
            const row = picker.rows.find(row => row.id === body.provider + ":" + body.model);
            if (row) row.outcomes = outcomes;
        } catch (error) { console.warn("PromptEnvy could not count the kept reply.", error); }
    }

    return {
        ding, keep, lookupMissing, runPrompts, testMissing,
        lookup:row => work("Checking the file and searching Hugging Face…", () => identify(row)),
        testSpeed:row => work("Testing " + row.name + "…", async () => {
            await measure(row, new AbortController().signal);
            return row.name + " · " + speedText(speedOf(row));
        }),
        forget:(row, id) => work("", async () => {
            await ding({provider:row.provider, model:row.model, id});
            return "Record removed.";
        }),
        toggleLock:row => work("", async () => {
            Object.assign(row, await about(row, "lock", {locked:!row.locked}));
            return row.name + (row.locked ? " is locked." : " is unlocked.");
        }),
        remove:row => work("Deleting " + row.name + "…", async () => {
            const {recycled} = await about(row, "delete");
            await picker.load(true);
            picker.list.search.focus();
            return row.name + (recycled ? " moved to the Recycle Bin." : " deleted.");
        }),
    };
}
