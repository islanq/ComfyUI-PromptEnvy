import { button, element, setLabel } from "./components.js";
import { icon } from "./icons.js";
import { suggestCopy } from "./lora_store.js";
import { size } from "./model_badges.js";
import { showPrompt } from "./ui.js";

const count = (n, name) => n + " " + name + (n === 1 ? "" : "s");
const listed = names => names.slice(0, 10).join("\n") + (names.length > 10 ? "\nand " + (names.length - 10) + " more" : "");

// Ask before deleting LoRA files. The button unlocks after three seconds, so a stray click can't confirm it.
export function confirmDelete({names, bytes, recycles, note, event}) {
    const what = names.length === 1 ? "This file" : "These " + names.length + " files";
    return showPrompt({title:names.length === 1 ? "Delete LoRA file?" : "Delete " + names.length + " LoRA files?", event, danger:true, wait:3,
        action:"Delete", message:listed(names) + "\n\n" + what + " (" + (size(bytes) || "0 MB") + ") will " + (recycles ?
            "move to the Recycle Bin. You can restore from there until the bin is emptied." : "be deleted permanently. This can’t be undone.") +
            "\n\n" + note});
}

// Review exact copies and delete the extra ones. about() tells how a copy is used, replaced() follows each deletion
// and finished() runs once after them. openFolder() shows a file in its folder. signal ends the work with the window.
export function copiesPanel({request, openFolder, about, replaced, finished, signal}) {
    const scan = button("Scan for duplicates", startScan, {icon:"magnifying-glass", kind:"keep"});
    const suggest = button("Select extra copies", () => {
        chosen.clear();
        for (const group of groups) {
            const keep = suggestCopy(group, about);
            for (const copy of group) if (copy !== keep) chosen.add(copy.name);
        }
        update();
    }, {icon:"list-checks", kind:"write", title:"Select every copy except the suggested one"});
    const clear = button("Clear selection", () => { chosen.clear(); update(); }, {icon:"x"});
    const remove = button("", askDelete, {className:"pe-button-danger"});
    const summary = element("p", {role:"status"});
    const result = element("p", {role:"alert", hidden:true});
    const list = element("div", {className:"pe-copy-groups"});
    const panel = element("section", {className:"pe-lora-view pe-lora-copies"},
        element("div", {className:"stack"}, scan, suggest, clear, remove), summary, result, list);
    const chosen = new Set();
    let groups = [], rows = [], recycles = false, busy = false, opened = false;

    function report(text) {
        result.textContent = text;
        result.hidden = !text;
    }
    function selected() {
        return groups.flatMap(group => {
            const kept = group.filter(copy => !chosen.has(copy.name));
            const keep = kept.length && suggestCopy(kept, about).name;
            return group.filter(copy => chosen.has(copy.name)).map(copy => ({...copy, keep}));
        });
    }
    function update() {
        rows.forEach(row => row());
        const files = selected();
        setLabel(remove, "trash", files.length ? "Delete " + count(files.length, "file") + "…" : "Delete…");
        remove.disabled = busy || !files.length;
        clear.disabled = busy || !files.length;
        suggest.disabled = busy || !groups.length;
        scan.disabled = busy;
        list.inert = busy;
    }
    function copyRow(copy, group, keep) {
        const {reasons} = about(copy.name);
        const check = element("input", {type:"checkbox", ariaLabel:"Delete " + copy.name, onchange:() => {
            chosen[check.checked ? "add" : "delete"](copy.name);
            update();
        }});
        const state = element("span", {className:"pe-copy-state"});
        rows.push(() => {
            check.checked = chosen.has(copy.name);
            // One copy of every LoRA always stays.
            check.disabled = !check.checked && group.every(other => other === copy || chosen.has(other.name));
            state.textContent = check.checked ? "Will be deleted" : check.disabled ? "Stays" : copy === keep ? "Suggested to keep" : "";
            row.toggleAttribute("data-delete", check.checked);
        });
        const row = element("label", {className:"pe-copy"}, check, element("span", {}, copy.name,
            element("small", {className:"pe-copy-folder", textContent:copy.folder}),
            element("small", {textContent:["File date " + new Date(copy.modified).toLocaleDateString(), ...reasons].join(" · ")}),
            copy.beside.length ? element("small", {textContent:"Also in this folder: " + copy.beside.join(", ")}) : ""), state,
        button("Open folder", () => openFolder(copy.name).catch(error => report(error.message)), {icon:"folder-open", ariaLabel:"Open folder of " + copy.name}));
        return row;
    }
    function draw() {
        rows = [];
        list.replaceChildren(...groups.map(group => {
            const keep = suggestCopy(group, about);
            return element("article", {}, element("header", {}, icon("copy", "keep"), element("b", {textContent:about(keep.name).label}),
                element("small", {textContent:group.length + " copies · " + (size(group[0].bytes) || "under 1 MB") + " each"})),
            ...group.map(copy => copyRow(copy, group, keep)));
        }));
        update();
    }
    async function read() {
        const data = await request({action:"lora_copies"});
        ({groups, recycles} = data);
        const names = new Set(groups.flat().map(copy => copy.name));
        for (const name of chosen) if (!names.has(name)) chosen.delete(name);
        const spare = groups.reduce((sum, group) => sum + group[0].bytes * (group.length - 1), 0);
        const waiting = data.total - data.indexed;
        summary.textContent = [groups.length ? count(groups.length, "LoRA") + " with extra copies" + (size(spare) && ", using " + size(spare) + " more than needed") + "." :
            data.indexed ? "No exact copies among " + count(data.indexed, "scanned LoRA") + "." : "",
        waiting > 0 ? count(waiting, "file") + " not scanned yet. The first scan reads every file, so it can take a while." : ""].filter(Boolean).join(" ");
        draw();
    }
    // Run one task at a time and leave the outcome under the buttons.
    async function run(task) {
        busy = true;
        report("");
        update();
        try { await task(); }
        catch (error) { if (!signal.aborted) report(error.message); }
        finally {
            busy = false;
            update();
        }
    }
    // ComfyUI can restart during a scan. Wait for it instead of giving up.
    async function reach(action) {
        const start = Date.now();
        while (true) {
            try { return await request({action}); }
            catch (error) {
                signal.throwIfAborted();
                // fetch reports a lost connection as a TypeError.
                if (!(error instanceof TypeError)) throw error;
                if (Date.now() - start > 180000) throw Error("ComfyUI isn't responding. Start it, then scan again. Files already read are remembered.");
                summary.textContent = "Waiting for ComfyUI to respond · " + Math.floor((Date.now() - start) / 1000) + "s";
                await new Promise(resolve => setTimeout(resolve, 1000));
                signal.throwIfAborted();
            }
        }
    }
    async function follow(state) {
        const start = Date.now();
        while (state.state === "running") {
            summary.textContent = "Scanning LoRA files · " + Math.floor((Date.now() - start) / 1000) + "s elapsed";
            await new Promise(resolve => setTimeout(resolve, 1000));
            signal.throwIfAborted();
            state = await reach("lora_duplicates_status");
            // A restart ends the scan. Files it already read are remembered.
            if (state.state === "idle") state = await reach("lora_duplicates");
        }
        if (state.state === "failed") report(state.error);
        await read();
    }
    function startScan() {
        return run(async () => follow(await reach("lora_duplicates")));
    }
    async function askDelete(event) {
        const files = selected();
        const sure = await confirmDelete({names:files.map(file => file.name), bytes:files.reduce((sum, file) => sum + file.bytes, 0), recycles, event,
            note:"One copy of each LoRA stays. This prompt and your stacks, favorites and notes switch to it. Other workflows that use a deleted path need changing by hand." +
                (files.some(file => file.beside.length) ? " Pictures, notes and other files beside a deleted LoRA stay in its folder." : "")});
        if (!sure) return;
        await run(async () => {
            const failed = [];
            let done = 0;
            for (const {name, keep} of files) {
                summary.textContent = "Deleting " + (done + failed.length + 1) + " of " + files.length + "…";
                try {
                    await request({action:"lora_delete", name, keep});
                    done++;
                    chosen.delete(name);
                    replaced(name, keep);
                } catch (error) {
                    signal.throwIfAborted();
                    failed.push(name + ": " + error.message);
                }
            }
            if (done) await finished([...new Set(files.map(file => file.keep))]);
            await read();
            report([done && count(done, "file") + (recycles ? " moved to the Recycle Bin." : " deleted."),
                failed.length && "Not deleted:\n" + failed.join("\n")].filter(Boolean).join("\n"));
        });
    }
    // Earlier scans are remembered, so the list opens without reading the files again.
    function open() {
        if (busy) return;
        if (opened) return draw();
        opened = true;
        return run(async () => follow(await reach("lora_duplicates_status")));
    }
    update();
    return {panel, open};
}
