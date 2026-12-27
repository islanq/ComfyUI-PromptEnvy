// The open wildcard list and its draft. Keep DOM code in wildcard_panel.js.
const hints = {
    ".txt": "One option per line. # starts a comment.",
    ".csv": "First column or a text, prompt, value or option header. Optional weight column.",
    ".json": "Use a JSON array of strings.",
    ".yaml": "Use a YAML sequence of strings.",
    ".yml": "Use a YAML sequence of strings.",
    ".md": "Use a bulleted or numbered list.",
    ".markdown": "Use a bulleted or numbered list.",
};

export async function wildcardNames(api, options) {
    const response = await api.fetchApi("/promptenvy/wildcards", options);
    if (!response.ok) throw new Error();
    return response.json();
}

// Lists changed since a version, and the revision of the named list. An empty version returns every list.
export async function wildcardChanges(api, {version = "", name = ""}, signal) {
    const response = await api.fetchApi("/promptenvy/wildcards/watch?" + new URLSearchParams({version, name}), {cache: "no-store", signal});
    if (!response.ok) throw Error();
    return response.json();
}

export function wildcardStore(api, seed) {
    return {
        name:undefined, suffix:undefined, revision:null, readOnly:false,
        dirty:false, conflict:false, pending:true,
        get editable() { return !this.pending && !!this.revision; },
        get savable() { return this.editable && !this.conflict && !this.readOnly; },
        select(name) {
            Object.assign(this, {name, revision:null, dirty:false, conflict:false});
        },
        // Read, test or save the open list. Returns a status message and, after a read, the text.
        async run(action, text) {
            const response = await api.fetchApi("/promptenvy/list", {
                method: "POST", headers: {"Content-Type": "application/json"},
                body: JSON.stringify({name:this.name, action, text, revision:this.revision, seed}),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error);
            if (action === "test") {
                const message = "Seed " + seed + " · " + result.sample;
                seed = (seed + 1) % (2 ** 53);
                return {message};
            }
            this.revision = result.revision;
            this.dirty = false;
            if (action === "save") return {message:"Saved to " + result.location + ". Resolve again to refresh the preview."};
            this.readOnly = Boolean(result.external);
            this.suffix = result.suffix || ".txt";
            return {text:result.text, message:(this.readOnly ? "External · Read-only · " : "") + this.name + this.suffix + " · " + hints[this.suffix]};
        },
        // Compare with the files on disk. An unsaved draft is never replaced.
        sync(files, diskRevision) {
            const removed = !!this.name && !files.includes(this.name);
            const changed = !!diskRevision && diskRevision !== this.revision;
            const options = removed && this.dirty ? [this.name, ...files] : files;
            if (this.dirty && (removed || diskRevision !== this.revision)) {
                this.conflict = true;
                return {options, reload:!removed, message:removed ? "File removed. Copy your draft before closing." :
                    "File changed on disk. Your draft is preserved. Copy it or reload from disk."};
            }
            if (this.conflict && diskRevision === this.revision) {
                this.conflict = false;
                return {options, message:"File restored. Your draft is preserved."};
            }
            if (!files.length) {
                this.name = this.revision = null;
                return {options, empty:true, message:"No lists found in the wildcards folder."};
            }
            return {options, open:!this.name || removed || changed};
        },
    };
}
