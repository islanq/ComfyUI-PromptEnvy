// One completed snapshot per Comfy server and user. A dialog never owns the scan.
import { postJSON } from "../shared/requests.js";

let current, pending, running, forced, restored;
const listeners = new Set();
const day = 86400000;

async function storage(api, snapshot) {
    if (!globalThis.indexedDB) return;
    const key = JSON.stringify([api.apiURL("/models/loras"), api.user || "default"]);
    const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("PromptEnvy.catalog", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("catalog");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    try {
        return await new Promise((resolve, reject) => {
            const tx = db.transaction("catalog", snapshot ? "readwrite" : "readonly");
            const store = tx.objectStore("catalog");
            const request = snapshot ? store.put(snapshot, key) : store.get(key);
            tx.oncomplete = () => resolve(request.result);
            tx.onabort = () => reject(tx.error);
        });
    } finally { db.close(); }
}

function publish(snapshot) {
    for (const fn of listeners) fn(snapshot);
}

export function watchCatalog(fn) {
    listeners.add(fn);
    if (current || pending) fn(current || pending);
    return () => listeners.delete(fn);
}

// Follow a running scan, including one that refreshes a finished catalog. fn gets {done, total}, or null when none runs.
let progress = null;
const followers = new Set();
export function watchScan(fn) {
    followers.add(fn);
    fn(progress);
    return () => followers.delete(fn);
}
function track(value) {
    progress = value;
    for (const fn of followers) fn(progress);
}

// Name, picture and trigger words of one LoRA. Reads the file only when the catalog has not.
const cards = new Map();
export async function loraCard(api, name) {
    const known = current?.metadata.get(name);
    if (known) return known;
    if (!cards.has(name)) cards.set(name, postJSON(api, "/promptenvy/history", {action:"lora_catalog", names:[name]}).then(async response => {
        if (!response.ok) throw Error("LoRA information unavailable");
        return (await response.json()).items[0];
    }).catch(error => { cards.delete(name); throw error; }));
    return cards.get(name);
}

export function editCatalog(api, name, changes) {
    cards.delete(name);
    const meta = current?.metadata.get(name);
    if (!meta) return;
    Object.assign(meta, changes);
    storage(api, current).catch(() => {});
    publish(current);
}

async function scan(api, getIndex, force) {
    restored ??= storage(api).catch(() => null);
    const saved = await restored;
    restored = Promise.resolve(null);
    if (!current && saved?.metadata instanceof Map) {
        current = saved;
        publish(current);
    }
    const paths = await getIndex();
    const rebuild = force || !current || Date.now() - current.time > day;
    const metadata = new Map();
    const todo = [];
    for (const {path} of paths) {
        if (!rebuild && current.metadata.has(path)) metadata.set(path, current.metadata.get(path));
        else todo.push(path);
    }
    if (!rebuild && !todo.length && paths.length === current.paths.length) return;
    if (!current) {
        pending = {paths, metadata, pending:true};
        publish(pending);
    }
    track({done:metadata.size, total:paths.length});
    // Bounded parallel requests, retaining the last complete snapshot on failure.
    for (let i = 0; i < todo.length; i += 144) {
        const batches = [];
        for (let j = i; j < i + 144 && j < todo.length; j += 48) {
            const names = todo.slice(j, j + 48);
            batches.push(postJSON(api, "/promptenvy/history", {action:"lora_catalog", names},
                {signal:AbortSignal.timeout(90000)}).then(async response => {
                if (!response.ok) throw Error("Could not index LoRAs. Try Refresh.");
                const data = await response.json();
                for (const item of data.items) metadata.set(item.name, item);
            }));
        }
        await Promise.all(batches);
        track({done:metadata.size, total:paths.length});
        if (!current && i + 144 < todo.length) publish(pending);
    }
    pending = null;
    current = {paths, metadata, time:rebuild ? Date.now() : current.time};
    publish(current);
    storage(api, current).catch(() => {});
}

export function populateCatalog(api, getIndex, force = false) {
    if (running) {
        if (force && !forced) return running.then(() => populateCatalog(api, getIndex, true));
        return running;
    }
    forced = force;
    running = scan(api, getIndex, force).finally(() => { running = null; track(null); });
    return running;
}
