import { app } from "../../../scripts/app.js";
import { api } from "../../../scripts/api.js";
import { autocomplete } from "./autocomplete.js";
import { button, element, field, searchBox, setOptions } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { confirmClose, createModal, loadUIStyles, openModal } from "../shared/ui.js";
import { wildcardMatches } from "./wildcard_search.js";
import { wildcardChanges, wildcardNames, wildcardStore } from "./wildcard_store.js";
import { enableDragging } from "../shared/windows.js";

export const watchId = "PromptEnvy.Wildcards.Watch";

export function watchWildcards(editor, status) {
    if (!app.ui.settings.getSettingValue(watchId)) return;
    let version = "", lists, timer;
    const controller = new AbortController();
    async function poll() {
        try {
            if (document.hidden || !editor.open) return;
            const panel = editor.querySelector(".pe-wildcards[open]");
            const name = panel?.querySelector("select").value || "";
            const state = await wildcardChanges(api, {version, name}, controller.signal);
            if (!editor.open || !state.version) return;
            if (state.names) {
                if (version) status.textContent = "Wildcard files changed. Resolve again or queue to use the latest lists.";
                version = state.version;
                lists = state.names;
                for (const field of editor.querySelectorAll("textarea")) {
                    field.dispatchEvent(new CustomEvent("pe-wildcards", {detail:lists}));
                }
            }
            if (panel?.open && lists) panel.syncFiles?.(lists, name, state.revision);
        } catch {
            if (editor.open) status.textContent = "Wildcard check failed. Retrying automatically.";
        } finally {
            if (editor.open) timer = setTimeout(poll, 3000);
        }
    }
    editor.addEventListener("close", () => {
        clearTimeout(timer);
        controller.abort();
    }, {once:true});
    poll();
}

export async function browseLists(editor, seed) {
    await loadUIStyles();
    if (!editor.open) return;
    const store = wildcardStore(api, seed);
    const search = field("input", "Search wildcards", {type:"search", placeholder:"Search lists",
        title:"The start of each word is enough, such as at d brigh",
        oninput:filterLists, onkeydown:searchKeys});
    const select = field("select", "Wildcard list", {size:4, onchange:() => {
        if (discard()) open(select.value);
        else select.value = store.name;
    }});
    const results = field("select", "Wildcard matches", {size:4, hidden:true, onchange:() => openMatch(results.value)});
    const text = field("textarea", "List contents", {spellcheck:false, placeholder:"One option per line",
        oninput:() => { store.dirty = true; }});
    const status = element("p", {role:"status"});
    const test = button("Test draft", () => run("test"), {icon:"dice-three", kind:"direct"});
    const save = button("Save shared list", () => {
        if (confirm("Replace " + store.name + store.suffix + " for all users of this ComfyUI server?")) run("save");
    }, {icon:"floppy-disk", className:"pe-button-accept"});
    const reload = button("Reload from disk", () => { if (discard()) open(select.value); }, {icon:"arrows-clockwise", kind:"refine", hidden:true});

    const panel = createModal("Wildcard lists", "pe-panel pe-panel-small pe-wildcards", "Close Wildcard lists");
    panel.dataset.layout = "PromptEnvy.pe-editor.pe-lists.pe-wildcards.layout.v1";
    panel.querySelector("header").prepend(icon("asterisk", "refine"));
    panel.append(element("main", {}, element("nav", {}, searchBox(search), select, results), text), status, element("footer", {}, test, save, reload));
    const discard = () => !store.dirty || confirm("Discard unsaved list edits?");
    confirmClose(panel, discard);
    panel.oninput = event => event.stopPropagation();

    function filterLists() {
        const query = search.value.trim();
        results.hidden = !query;
        select.hidden = !!query;
        if (!query) return;
        const matches = wildcardMatches(Array.from(select.options, item => item.value), query);
        setOptions(results, [[matches.length ? matches.length + (matches.length === 1 ? " match" : " matches") + " · Enter opens first" : "No matching wildcards", ""],
            ...matches.map(match => [match, match])]);
        results.disabled = !matches.length || store.pending;
    }
    function openMatch(value) {
        if (!value || store.pending) return;
        search.value = "";
        filterLists();
        if (value !== store.name) {
            select.value = value;
            select.onchange();
        }
    }
    function searchKeys(event) {
        if (event.key === "Enter") {
            event.preventDefault();
            if (!results.hidden) openMatch(results.options[1]?.value);
        } else if (event.key === "ArrowDown" && !results.hidden && !results.disabled) {
            event.preventDefault();
            results.focus();
        }
    }
    // Loading disables the focused control. Give focus back afterwards.
    let focused = search;
    function busy(value) {
        if (value && panel.contains(document.activeElement)) focused = document.activeElement;
        store.pending = value;
        search.disabled = select.disabled = reload.disabled = value;
        results.disabled = value || results.length < 2;
        text.disabled = test.disabled = !store.editable;
        save.disabled = !store.savable;
        if (!value && document.activeElement === document.body) focused.focus();
    }
    async function run(action) {
        busy(true);
        status.textContent = "Working…";
        try {
            const result = await store.run(action, text.value);
            if (action === "read") {
                text.value = result.text;
                text.readOnly = store.readOnly;
            }
            status.textContent = result.message;
        } catch (error) { status.textContent = error.message; }
        finally { busy(false); }
    }
    function open(name) {
        store.select(name);
        reload.hidden = true;
        text.value = "";
        run("read");
    }
    panel.syncFiles = (files, requested, diskRevision) => {
        if (store.pending || requested !== (store.name || "")) return;
        const current = store.name;
        const change = store.sync(files, diskRevision);
        if (change.options.length !== select.length || change.options.some((item,i) => item !== select.options[i].value)) {
            setOptions(select, change.options.map(item => [item, item]));
            // A list box starts with nothing selected.
            select.selectedIndex = Math.max(0, change.options.indexOf(current));
            filterLists();
        }
        if (change.message) {
            reload.hidden = !change.reload;
            status.textContent = change.message;
            if (change.empty) text.value = "";
            busy(false);
        } else if (change.open) open(select.value);
    };

    openModal(panel, enableDragging, editor);
    autocomplete(text, null, null, null, true);
    busy(true);
    try {
        const names = await wildcardNames(api);
        setOptions(select, names.map(name => [name, name]));
        select.selectedIndex = 0;
        if (names.length) open(select.value);
        else { busy(false); status.textContent = "No lists found in the wildcards folder."; }
    } catch { busy(false); status.textContent = "Could not load wildcard lists."; }
}
