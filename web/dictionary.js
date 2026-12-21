import { createModal, loadUIStyles } from "./ui.js";
import { savedAt } from "./save_notice.js";
const bundled = new URL("./autocomplete.txt", import.meta.url);
const limit = 8 * 1024 * 1024;
let active = new Map();
let request;
let source;

export const normalize = value => value.toLowerCase().replaceAll("_", " ");

function parse(text) {
    if (/^\s*[<{[]/.test(text)) throw new Error("Expected plain text");
    const entries = [];
    for (const line of text.split("\n")) {
        const [raw, count, extra] = line.trim().split(",");
        const tag = raw.trim();
        if (!tag || tag.length > 160 || extra !== undefined ||
            (count !== undefined && !/^\d+$/.test(count.trim())) ||
            /[\x00-\x1f<>|{}]/.test(tag) || tag.includes("__")) continue;
        entries.push({tag, key: normalize(tag), count: Number(count || 0)});
        if (entries.length > 250000) throw new Error("Too many tags");
    }
    if (!entries.length) throw new Error("Empty dictionary");
    const buckets = new Map();
    for (const entry of entries.sort((a, b) => b.count - a.count)) {
        const prefix = entry.key.slice(0, 2);
        if (!buckets.has(prefix)) buckets.set(prefix, []);
        buckets.get(prefix).push(entry);
    }
    return buckets;
}

async function read(url, signal) {
    const remote = url !== bundled;
    const response = await fetch(url, {
        signal, credentials: remote ? "omit" : "same-origin", referrerPolicy: "no-referrer",
    });
    if (!response.ok || !response.body) throw new Error("Download failed");
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", {fatal: true});
    let bytes = 0, text = "";
    while (true) {
        const {value, done} = await reader.read();
        if (done) break;
        bytes += value.length;
        if (bytes > limit) {
            await reader.cancel();
            throw new Error("Dictionary too large");
        }
        text += decoder.decode(value, {stream: true});
    }
    return parse(text + decoder.decode());
}

export async function configure(value, notify) {
    const next = (value ?? "").trim();
    if (source === next) return;
    source = next;
    request?.abort();
    const controller = request = new AbortController();
    const download = async url => {
        const timeout = AbortSignal.timeout(15000);
        return read(url, AbortSignal.any([timeout, controller.signal]));
    };
    active = new Map();
    try {
        if (next) {
            try {
                const url = new URL(next);
                if (!["https:", "http:"].includes(url.protocol) || url.username || url.password)
                    throw new Error("Invalid URL");
                active = await download(url);
                return;
            } catch {
                if (controller.signal.aborted) return;
                notify("Remote dictionary unavailable. Trying bundled tags. Check the URL and CORS.");
            }
        }
        active = preloaded ??= await download(bundled);
    } catch {
        if (!controller.signal.aborted) notify("Dictionary unavailable. Using basic suggestions.");
    } finally {
        if (!controller.signal.aborted) document.dispatchEvent(new Event("promptenvy-dictionary"));
    }
}

export function* matches(query) {
    if (query.length < 2) return;
    for (const entry of active.get(query.slice(0, 2)) ?? []) {
        if (entry.key.startsWith(query)) yield entry;
    }
}

const personalId = "PromptEnvy.Autocomplete.PersonalWords";
let personal = new Map();
let preloaded;

function uniqueWords(value) {
    const words = new Map();
    for (const raw of value.split(/[,\n]/)) {
        const tag = raw.trim();
        const key = normalize(tag);
        if (tag && !words.has(key)) words.set(key, tag);
    }
    return words;
}

function updateWords(value) {
    personal = uniqueWords(value || "");
    document.dispatchEvent(new Event("promptenvy-dictionary"));
}

export function setupWords(settings) {
    settings.addSetting({
        id: personalId, name: "Personal dictionary", type: "text", defaultValue: "",
        tooltip: "Comma-separated tags and phrases. Use Dictionary in Resolve / Preview to add bundled tags.",
        onChange: updateWords,
    });
    updateWords(settings.getSettingValue(personalId));
}

export function* personalMatches(query) {
    for (const [key, tag] of personal) {
        if (key.startsWith(query) && key !== query) yield {key, tag};
    }
}

export async function editWords(settings, enableDragging, format) {
    loadUIStyles();
    const dialog = createModal("Personal dictionary", "pe-editor pe-lists pe-dictionary", "Close Personal dictionary");
    dialog.insertAdjacentHTML("beforeend", `
        <input type="search" aria-label="Search bundled tags" placeholder="Search bundled tags…">
        <div class="pe-picks" style="display:flex;flex-wrap:wrap;gap:5px;max-height:120px;overflow:auto"></div>
        <label for="pe-words">Your words · one per line or comma-separated</label>
        <textarea id="pe-words" spellcheck="false" placeholder="Add a word or phrase"></textarea>
        <p role="status"></p>
        <footer><button class="pe-button-primary">Save dictionary</button></footer>`);
    const search = dialog.querySelector("input");
    const picks = dialog.querySelector(".pe-picks");
    const field = dialog.querySelector("textarea");
    const status = dialog.querySelector("p");
    const [close, save] = dialog.querySelectorAll("button");
    const initial = field.value = Array.from(personal.values()).join("\n");
    const discard = () => field.value === initial || confirm("Discard dictionary changes?");
    close.onclick = () => { if (discard()) dialog.close(); };
    dialog.oncancel = event => { if (!discard()) event.preventDefault(); };
    dialog.onclose = () => dialog.remove();
    function render() {
        const words = uniqueWords(field.value);
        status.textContent = words.size + " personal terms · Select a bundled tag to add it.";
        if (!preloaded) return;
        const query = normalize(search.value.trim());
        picks.replaceChildren();
        const candidates = query.length >= 2 ? [preloaded.get(query.slice(0, 2)) ?? []] : preloaded.values();
        for (const group of candidates) {
            for (const {key, tag} of group) {
                if (!key.startsWith(query)) continue;
                const button = document.createElement("button");
                button.textContent = format(tag);
                button.disabled = words.has(key);
                button.onclick = () => {
                    field.value = [field.value.trim(), tag].filter(Boolean).join("\n");
                    field.scrollTop = field.scrollHeight;
                    render();
                };
                picks.append(button);
                if (picks.childElementCount === 12) return;
            }
        }
        if (!picks.childElementCount) picks.textContent = "No matching bundled tags.";
    }
    search.oninput = field.oninput = render;
    save.onclick = async () => {
        const words = uniqueWords(field.value);
        if (Array.from(words.values()).some(tag => tag.length > 160 || /[<>|{}]|__/.test(tag))) {
            status.textContent = "Use plain tags of up to 160 characters without wildcard or markup syntax.";
            return;
        }
        const value = Array.from(words.values()).join(", ");
        try {
            if (settings.setSettingValueAsync) await settings.setSettingValueAsync(personalId, value);
            else await settings.setSettingValue(personalId, value);
            updateWords(value);
            savedAt("Saved in the active ComfyUI profile · comfy.settings.json · " + personalId);
            dialog.close();
        } catch {
            status.textContent = "Could not save the dictionary. Your changes are still here.";
        }
    };
    document.body.append(dialog);
    dialog.showModal();
    enableDragging(dialog);
    render();
    if (!preloaded) {
        picks.textContent = "Loading bundled tags…";
        try {
            preloaded = await read(bundled, AbortSignal.timeout(15000));
            render();
        } catch {
            picks.textContent = "Bundled tags unavailable. You can still add your own words.";
        }
    }
}
