import { button, element, field, iconSelect, isOn, setLabel, setOptions, setToggle } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { brokenLinks, companionKinds, copyFolders, suggestCopy } from "./lora_store.js";
import { size } from "../ai/model_badges.js";
import { showPrompt } from "../shared/ui.js";

const favorKey = "PromptEnvy.favorCopies";
const count = (n, name) => n + " " + name + (n === 1 ? "" : "s");
const listed = names => names.slice(0, 10).join("\n") + (names.length > 10 ? "\nand " + (names.length - 10) + " more" : "");

// Ask before deleting LoRA files. The button unlocks after three seconds, so a stray click can't confirm it.
export function confirmDelete({files, bytes, recycles, caution, note, event}) {
    const names = files.map(file => file.name), broken = brokenLinks(files), links = files.filter(file => file.link).length;
    caution = [caution, broken.length && "Caution: these other names lead to a file you are deleting and will stop working:\n" + listed(broken),
        links && (names.length === 1 ? "This is a link. Only the link is deleted, and the file it leads to stays." :
            count(links, "selected file") + (links === 1 ? " is a link. Only the link is deleted, and the file it leads to stays." :
                " are links. Only the links are deleted, and the files they lead to stay.")),
        (broken.length || caution) && "Files to delete:"].filter(Boolean).join("\n\n");
    const what = names.length === 1 ? "This file" : "These " + names.length + " files";
    return showPrompt({title:names.length === 1 ? "Delete LoRA file?" : "Delete " + names.length + " LoRA files?", event, danger:true, wait:3,
        action:"Delete", message:(caution ? caution + "\n\n" : "") + listed(names) + "\n\n" + what + " (" + (size(bytes) || "0 MB") + ") will " + (recycles ?
            "move to the Recycle Bin. You can restore from there until the bin is emptied." : "be deleted permanently. This can’t be undone.") +
            "\n\n" + note});
}

// Review exact copies and delete the extra ones. about() tells how a copy is used, indexing() shows the library scan, refresh() reads about() again, replaced() follows each deletion
// and finished() runs once after them. openFolder() shows a file in its folder. signal ends the work with the window.
export function copiesPanel({request, openFolder, about, replaced, finished, signal}) {
    const scan = button("Scan for duplicates", startScan, {icon:"magnifying-glass", kind:"keep"});
    const suggest = button("Select extra copies", () => {
        chosen.clear();
        for (const group of groups) {
            const {keep} = suggestCopy(group, about, favor);
            for (const copy of group) if (copy !== keep) chosen.add(copy.name);
        }
        update();
    }, {icon:"list-checks", kind:"write", title:"Select every copy except the suggested one"});
    const clear = button("Clear selection", () => { chosen.clear(); update(); }, {icon:"x"});
    const remove = button("", askDelete, {className:"pe-button-danger"});
    // What to favor when suggesting a copy.
    let favor = {folder:"", used:false, files:[]};
    try { favor = {...favor, ...JSON.parse(localStorage.getItem(favorKey))}; } catch {}
    favor.files = favor.files.filter(kind => companionKinds[kind]);
    const place = field("select", "Favor a drive or folder", {onchange:saveFavor});
    function favorToggle(label, title, on) {
        const toggle = button(label, () => { setToggle(toggle, !isOn(toggle)); saveFavor(); }, {content:true, title, ariaPressed:String(!!on)});
        return toggle;
    }
    const used = favorToggle("Most used", "Favor the copy with the most recorded runs", favor.used);
    const kinds = Object.keys(companionKinds).map(kind => favorToggle(kind, "Favor copies with " + kind + " beside them", favor.files.includes(kind)));
    const favors = element("div", {className:"stack pe-copy-favor", role:"group", ariaLabel:"Favor when suggesting"}, "Favor", iconSelect("folder", place), used, "with", ...kinds);
    const summary = element("p", {role:"status"});
    const library = element("p", {role:"status", hidden:true});
    const result = element("p", {role:"alert", hidden:true});
    const list = element("div", {className:"pe-copy-groups"});
    const panel = element("section", {className:"pe-lora-view pe-lora-copies"},
        element("div", {className:"stack"}, scan, suggest, clear, remove), favors, library, summary, result, list);
    const chosen = new Set();
    let groups = [], rows = [], recycles = false, busy = false, opened = false;
    // The file being deleted, how far that is, and the files already gone.
    let current = "", progress = "";
    const gone = new Set();

    // The library scan reads names and metadata at startup. It runs by itself and does not hold up this page.
    function indexing(progress) {
        library.hidden = !progress;
        library.textContent = progress ? "LoRA library scan in progress · " + progress.done + " of " + progress.total + ". You can still scan for duplicates." : "";
    }
    function saveFavor() {
        favor = {folder:place.value, used:isOn(used), files:kinds.filter(isOn).map(toggle => toggle.textContent)};
        try { localStorage.setItem(favorKey, JSON.stringify(favor)); } catch {}
        // The selection followed the old suggestions.
        report(chosen.size ? "The suggestions changed, so your selection was cleared." : "");
        chosen.clear();
        draw();
    }
    function report(text) {
        result.textContent = text;
        result.hidden = !text;
    }
    function selected() {
        return groups.flatMap(group => {
            const kept = group.filter(copy => !chosen.has(copy.name));
            const keep = kept.length ? suggestCopy(kept, about, favor).keep.name : undefined;
            return group.filter(copy => chosen.has(copy.name)).map(copy => ({...copy, keep}));
        });
    }
    function update() {
        rows.forEach(row => row());
        const files = selected();
        setLabel(remove, progress ? "timer" : "trash", progress ? progress : files.length ? "Delete " + count(files.length, "file") + "…" : "Delete…");
        remove.disabled = busy || !files.length;
        clear.disabled = busy || !files.length;
        suggest.disabled = busy || !groups.length;
        scan.disabled = busy;
        list.inert = favors.inert = busy;
        summary.classList.toggle("pe-working", busy);
    }
    function copyRow(copy, group, keep, why) {
        const {reasons} = about(copy.name);
        const check = element("input", {type:"checkbox", ariaLabel:"Delete " + copy.name, onchange:() => {
            chosen[check.checked ? "add" : "delete"](copy.name);
            update();
        }});
        const state = element("span", {className:"pe-copy-state"});
        rows.push(() => {
            check.checked = chosen.has(copy.name);
            const last = group.every(other => other === copy || chosen.has(other.name) || gone.has(other.name));
            state.replaceChildren(gone.has(copy.name) ? "Deleted" : current === copy.name ? "Deleting…" : check.checked ? "Will be deleted" :
                last ? "Stays" : copy === keep ? "Suggested to keep" : "",
            copy === keep && !check.checked && !gone.has(copy.name) ? element("small", {textContent:why}) : "");
            row.toggleAttribute("data-delete", check.checked);
            row.toggleAttribute("data-gone", gone.has(copy.name));
            state.classList.toggle("pe-working", current === copy.name);
            if (current === copy.name) row.scrollIntoView({block:"nearest"});
        });
        const row = element("label", {className:"pe-copy"}, check, element("span", {}, copy.name,
            element("small", {className:"pe-copy-folder", textContent:copy.folder}),
            element("small", {textContent:["File date " + new Date(copy.modified).toLocaleDateString(), ...reasons].join(" · ")}),
            copy.beside.length ? element("small", {textContent:"Also in this folder: " + copy.beside.join(", ")}) : "",
            copy.link ? element("small", {className:"pe-copy-link", textContent:"This is a link to " + copy.link}) : "",
            copy.links.length ? element("small", {className:"pe-copy-link", textContent:"Same file as: " + copy.links.map(link => link.name).join(", ")}) : ""), state,
        button("Open folder", () => openFolder(copy.name).catch(error => report(error.message)), {icon:"folder-open", ariaLabel:"Open folder of " + copy.name}));
        return row;
    }
    function draw() {
        rows = [];
        const folders = copyFolders(groups.flat());
        if (favor.folder && !folders.includes(favor.folder)) folders.unshift(favor.folder);
        setOptions(place, [["Any drive or folder", ""], ...folders.map(path => [path, path])]);
        place.value = favor.folder;
        list.replaceChildren(...groups.map(group => {
            const {keep, why} = suggestCopy(group, about, favor);
            const caution = element("p", {className:"pe-copy-caution", textContent:"Every copy is selected. You won’t have this LoRA anymore."});
            rows.push(() => { caution.hidden = !group.every(copy => chosen.has(copy.name)); });
            return element("article", {}, element("header", {}, icon("copy", "keep"), element("b", {textContent:about(keep.name).label}),
                element("small", {textContent:group.length + " copies · " + (size(group[0].bytes) || "under 1 MB") + " each"})),
            ...group.map(copy => copyRow(copy, group, keep, why)), caution);
        }));
        update();
    }
    async function read() {
        summary.textContent = "Listing copies…";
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
    async function run(task, waiting) {
        busy = true;
        if (waiting) setLabel(scan, "timer", waiting);
        report("");
        update();
        try { await task(); }
        catch (error) {
            summary.textContent = "";
            if (!signal.aborted) report(error.message);
        }
        finally {
            busy = false;
            current = progress = "";
            gone.clear();
            setLabel(scan, "magnifying-glass", "Scan for duplicates", "keep");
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
            setLabel(scan, "timer", "Scanning…");
            summary.textContent = "Scanning for duplicates · " + Math.floor((Date.now() - start) / 1000) + "s elapsed";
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
        return run(async () => follow(await reach("lora_duplicates")), "Scanning…");
    }
    async function askDelete(event) {
        const files = selected();
        const lost = groups.filter(group => group.every(copy => chosen.has(copy.name)));
        const kept = files.some(file => file.keep);
        const sure = await confirmDelete({files, bytes:files.reduce((sum, file) => sum + file.bytes, 0), recycles, event,
            caution:lost.length ? "Caution: you selected every copy of " + (lost.length === 1 ? "this LoRA" : "these " + lost.length + " LoRAs") + ". None will be left:\n" +
                listed(lost.map(group => about(group[0].name).label)) : "",
            note:(lost.length ? "Prompts, stacks and workflows that use a LoRA with no copy left will stop working. " : "") +
                (kept ? (lost.length ? "For the others, one copy stays." : "One copy of each LoRA stays.") + " This prompt and your stacks, favorites and notes switch to it. Other workflows that use a deleted path need changing by hand." : "") +
                (files.some(file => file.beside.length) ? " Pictures, notes and other files beside a deleted LoRA stay in its folder." : "")});
        if (!sure) return;
        await run(async () => {
            const failed = [];
            let done = 0;
            for (const {name, keep} of files) {
                current = name;
                progress = "Deleting " + (done + failed.length + 1) + " of " + files.length + "…";
                summary.textContent = progress + " " + name;
                update();
                try {
                    await request({action:"lora_delete", name, keep});
                    done++;
                    gone.add(name);
                    chosen.delete(name);
                    if (keep) replaced(name, keep);
                } catch (error) {
                    signal.throwIfAborted();
                    failed.push(name + ": " + error.message);
                }
            }
            current = "";
            progress = "Updating…";
            summary.textContent = "Updating your LoRA list…";
            update();
            if (done) await finished([...new Set(files.map(file => file.keep).filter(Boolean))]);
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
        summary.textContent = "Loading the last results…";
        return run(async () => follow(await reach("lora_duplicates_status")), "Loading…");
    }
    // Usage can arrive after the list.
    function refresh() {
        if (opened && !busy) draw();
    }
    update();
    return {panel, open, indexing, refresh};
}
