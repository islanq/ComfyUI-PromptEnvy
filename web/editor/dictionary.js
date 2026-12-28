const bundled = new URL("../autocomplete.txt", import.meta.url);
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

export const personalId = "PromptEnvy.Autocomplete.PersonalWords";
let personal = new Map();
let preloaded;

export function uniqueWords(value) {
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

export function personalWords() {
    return [...personal.values()];
}

export async function bundledTags() {
    return preloaded ??= await read(bundled, AbortSignal.timeout(15000));
}

// The first dozen bundled tags that match, most used first.
export function* searchTags(tags, query) {
    let count = 0;
    for (const group of query.length >= 2 ? [tags.get(query.slice(0, 2)) ?? []] : tags.values()) {
        for (const entry of group) {
            if (!entry.key.startsWith(query)) continue;
            yield entry;
            if (++count === 12) return;
        }
    }
}

export async function saveWords(settings, words) {
    if ([...words.values()].some(tag => tag.length > 160 || /[<>|{}]|__/.test(tag)))
        throw new RangeError("Use plain tags of up to 160 characters without wildcard or markup syntax.");
    const value = [...words.values()].join(", ");
    if (settings.setSettingValueAsync) await settings.setSettingValueAsync(personalId, value);
    else await settings.setSettingValue(personalId, value);
    updateWords(value);
}
