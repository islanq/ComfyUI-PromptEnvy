import { api } from "../../scripts/api.js";
import { app } from "../../scripts/app.js";
import { autocomplete } from "./autocomplete.js";
import { loraIndex } from "./lora_store.js";
import { widget } from "./prompt_node.js";
import { broadcastValue, externalSeed, needsSeedJob, seedEditor } from "./seeds.js";

function copyDirectorRows(rows) {
    // ComfyUI can wrap workflow properties in proxies. Copy the flat settings
    // records into plain objects so the editor can edit them independently.
    return Array.isArray(rows) ? rows.map(row => ({...row})) : [];
}

export function attachDirector(dialog, node, button, getSeed, getPositive, splitRow, signal, onChange) {
    const toggle = button("broadcast"), fetchClients = button("fetch");
    const setting = widget(node, "broadcast");
    const main = dialog.querySelector("main");
    const message = dialog.querySelector(".pe-client-status");
    const value = (n, key) => widget(n, key)?.value;
    const group = n => String(value(n, "director") ?? "Main").trim();
    const active = () => (node.graph?._nodes ?? []).filter(n =>
        ["PromptEnvy", "EnvyousClient"].includes(n.comfyClass) && ![2, 4].includes(n.mode) &&
        group(n) === group(node));
    let enabled = !!setting?.value, rows = [], revision = 0, timer;
    const variables = copyDirectorRows(node.properties.promptEnvyVariables);
    const panel = document.createElement("details");
    panel.className = "pe-variables";
    panel.innerHTML = `<summary title="Define shared values once and reuse them in prompts and clients with {{Name}}.">Variables</summary><div class="pe-vars"></div>
        <button type="button">+ Add variable</button> <small role="status"></small>`;
    main.append(panel);
    const list = panel.querySelector(".pe-vars"), notice = panel.querySelector("small");
    let currentValues = {};
    function changed() {
        preview(250);
        onChange();
    }
    function draw() {
        list.replaceChildren();
        for (const item of variables) {
            const line = document.createElement("div");
            line.innerHTML = `<input aria-label="Variable name" placeholder="Hair" maxlength="64">
                <input aria-label="Variable template" placeholder="{silver|black} or __lighting__">
                <span></span><button>Lock</button><button>Reroll</button><button aria-label="Remove variable">×</button>`;
            const [name, template] = line.querySelectorAll("input");
            const [lock, roll, remove] = line.querySelectorAll("button");
            name.value = item.name;
            template.value = item.template;
            name.oninput = () => { item.name = name.value.trim(); changed(); };
            template.oninput = () => { item.template = template.value; changed(); };
            const locked = Object.hasOwn(item, "locked");
            lock.textContent = locked ? "Unlock" : "Lock";
            lock.disabled = !locked;
            template.disabled = roll.disabled = locked;
            lock.onclick = () => {
                if (locked) delete item.locked;
                else item.locked = currentValues[item.name];
                draw();
                changed();
            };
            roll.onclick = () => { item.roll = (item.roll || 0) + 1; changed(); };
            remove.onclick = () => { variables.splice(variables.indexOf(item), 1); draw(); changed(); };
            list.append(line);
        }
        panel.querySelector(":scope > button").disabled = variables.length >= 64;
    }
    panel.querySelector("button").onclick = () => {
        variables.push({name:"", template:""});
        draw();
        list.lastElementChild.querySelector("input").focus();
        changed();
    };
    draw();
    const mappings = copyDirectorRows(node.properties.promptEnvyMappings).map(row => ({source:"", ...row}));
    const mappingPanel = document.createElement("details");
    mappingPanel.className = "pe-variables pe-mappings";
    mappingPanel.innerHTML = `<summary>LoRA mappings</summary>
        <div class="pe-vars"><div>Default family
        <input list="pe-family-options" aria-label="Default family" placeholder="SDXL">
        <datalist id="pe-family-options"></datalist></div></div>
        <div>Replace a LoRA in the client prompt when its target family matches.</div>
        <div class="pe-vars pe-mapping-rows"></div>
        <button>+ Add mapping</button> <small role="status"></small>`;
    const defaultFamily = mappingPanel.querySelector("input");
    defaultFamily.value = node.properties.promptEnvyFamily || "";
    const mappingRows = mappingPanel.querySelector(".pe-mapping-rows");
    const addMapping = mappingPanel.querySelector("button");
    const mappingNotice = mappingPanel.querySelector("small");
    const familyOptions = mappingPanel.querySelector("datalist");
    function families() {
        const options = new Set(["SDXL","Krea2","Krea2 Raw","Krea2 Turbo","Flux","SD1.5","MOSS",defaultFamily.value.trim(),
            ...mappings.map(m => m.family.trim())]);
        familyOptions.replaceChildren(...[...options].filter(Boolean).map(name => new Option(name, name)));
    }
    defaultFamily.oninput = () => { families(); changed(); };
    const hasAlias = item => !item.source && /^[A-Za-z_][\w-]{0,63}$/.test(item.name) &&
        item.family && (item.disabled || item.path);
    function drawMappings() {
        mappingRows.replaceChildren();
        mappings.forEach((item, i) => {
            const line = document.createElement("div");
            line.innerHTML = `<input aria-label="Rule name" placeholder="Rule name" maxlength="100">
                <input aria-label="Mapping family" list="pe-family-options" placeholder="Family">
                <div class="pe-mapping-file">
                    <input aria-label="Source LoRA" placeholder="Source LoRA" autocomplete="off">
                    <select aria-label="Source LoRA matches" hidden></select>
                </div>
                <b aria-hidden="true">→</b>
                <div class="pe-mapping-file">
                    <input aria-label="Replacement LoRA" placeholder="Replacement LoRA" autocomplete="off">
                    <select aria-label="Replacement LoRA matches" hidden></select>
                </div>
                <input type="number" aria-label="Mapping weight" placeholder="1" step="any" min="-1000" max="1000">
                <label title="Omit the source LoRA from the matching client"><input type="checkbox"> Disabled</label>
                <button aria-label="Remove mapping">×</button>`;
            const [name, family, source, path, weight, disabled] = line.querySelectorAll("input");
            const [sourceMatches, pathMatches] = line.querySelectorAll("select");
            name.value = item.name;
            family.value = item.family;
            source.value = item.source;
            source.title = "Use a filename or relative path. Leave blank to keep an existing {{LoRA.Name}} reference.";
            path.value = item.path;
            weight.value = item.weight;
            disabled.checked = item.disabled;
            path.disabled = weight.disabled = item.disabled;
            function update(key, value) {
                const wasAlias = hasAlias(item);
                item[key] = value;
                if (wasAlias || hasAlias(item)) changed();
                else preview(250);
            }
            name.oninput = () => update("name", name.value.trim());
            family.oninput = () => { update("family", family.value.trim()); families(); };
            weight.oninput = () => update("weight", weight.value === "" ? null : weight.valueAsNumber);
            disabled.onchange = () => {
                path.disabled = weight.disabled = disabled.checked;
                pathMatches.hidden = true;
                update("disabled", disabled.checked);
            };
            function searchFile(input, matches, key) {
                async function suggest() {
                    const query = input.value;
                    try {
                        const paths = await loraIndex(api);
                        if (!line.isConnected || input.disabled || input.value !== query) return;
                        const terms = query.toLowerCase().split(/[\s\\/]+/).filter(Boolean);
                        const results = paths.filter(p => terms.every(t => p.key.includes(t))).slice(0,30);
                        matches.replaceChildren(new Option(results.length ? "Choose a match…" : "No matches", ""),
                            ...results.map(p => new Option(p.path, p.path)));
                        matches.hidden = false;
                    } catch { mappingNotice.textContent = "LoRA list unavailable. Enter a relative path."; }
                }
                input.onfocus = suggest;
                input.oninput = () => { update(key, input.value.trim()); suggest(); };
                matches.onchange = () => {
                    if (!matches.value) return;
                    input.value = matches.value;
                    matches.hidden = true;
                    update(key, input.value);
                };
            }
            searchFile(source, sourceMatches, "source");
            searchFile(path, pathMatches, "path");
            line.querySelector("button").onclick = () => {
                mappings.splice(i,1);
                drawMappings();
                if (hasAlias(item)) changed();
                else preview();
            };
            mappingRows.append(line);
        });
        addMapping.disabled = mappings.length >= 256;
        families();
    }
    addMapping.onclick = () => {
        mappings.push({name:"", family:defaultFamily.value.trim(), source:"", path:"", weight:1, disabled:false});
        drawMappings();
        mappingRows.lastElementChild.querySelector("input").focus();
        preview();
    };
    drawMappings();
    const config = () => enabled ? {definitions:variables, mappings, family:defaultFamily.value.trim()} : [];
    function preview(delay = 0) {
        clearTimeout(timer);
        const current = ++revision;
        notice.textContent = "";
        mappingNotice.textContent = "";
        if (!enabled || (!rows.length && !variables.length && !mappings.length)) return;
        for (const line of list.children) {
            line.querySelector("span").textContent = "…";
            const lock = line.querySelector("button");
            lock.disabled = lock.textContent === "Lock";
        }
        for (const row of rows) row.output.value = "Resolving…";
        timer = setTimeout(async () => {
            if (!dialog.open) return;
            const clients = rows.map(({client, input, target}) => ({family:target.value.trim(), name:value(client, "name"), template:input.value,
                seed_mode:externalSeed(client) ? "fixed" : value(client, "seed_mode"), seed_value:broadcastValue(client) ?? value(client, "seed_value")}));
            try {
                const response = await api.fetchApi("/promptenvy/director", {method:"POST",
                    signal:AbortSignal.any([signal, AbortSignal.timeout(30000)]),
                    headers:{"Content-Type":"application/json"}, body:JSON.stringify({
                        seed:getSeed(), clients, variables:config(), director:group(node), director_prompt:getPositive(),
                    })});
                const result = await response.json();
                if (current !== revision) return;
                if (!response.ok) throw new Error(result.error);
                const data = result.clients;
                currentValues = result.values;
                variables.forEach((item, i) => {
                    const line = list.children[i];
                    line.querySelector("span").textContent = currentValues[item.name];
                    line.querySelector("button").disabled = false;
                });
                rows.forEach(({output, panel}, i) => {
                    const client = rows[i].client;
                    if (needsSeedJob(client) && broadcastValue(client) == null) {
                        panel.querySelector("small").textContent = "External Seed: pending";
                        output.value = "Click Resolve to read the connected seed.";
                        return;
                    }
                    output.value = data[i].error ?? data[i].text;
                    panel.querySelector("small").textContent = data[i].error ? "Check client" :
                        (externalSeed(rows[i].client) ? "External" : value(rows[i].client, "seed_mode")) + " · Seed " + data[i].seed;
                    panel.toggleAttribute("data-error", !!data[i].error);
                });
            } catch (error) {
                if (current !== revision) return;
                notice.textContent = mappingNotice.textContent = error.message;
                for (const row of rows) row.output.value = error.message;
            }
        }, delay);
    }
    function discover() {
        const nodes = active();
        const unique = group(node) && nodes.filter(n => n.comfyClass === "PromptEnvy" &&
            (n === node || value(n, "broadcast"))).length === 1;
        const clients = unique ? nodes.filter(n => n.comfyClass === "EnvyousClient" &&
            value(n, "mode") === "Envyous Client") : [];
        const previous = new Map(rows.map(row => [row.client, row]));
        for (const row of rows) row.panel.remove();
        rows = clients.map(client => {
            const panel = document.createElement("details");
            panel.className = "pe-client";
            panel.innerHTML = `<summary><b></b><small></small></summary>
                <div class="pe-vars"><div>Target family <input list="pe-family-options" placeholder="Use default"></div></div>
                <section><label><span class="pe-client-caption">Template <button type="button" class="pe-check pe-lora-add">+ LoRA</button></span><textarea></textarea></label>
                <label>Resolved preview<textarea readonly></textarea></label></section>`;
            const name = value(client, "name");
            panel.querySelector("b").textContent = name || "Unnamed client";
            const [input, output] = panel.querySelectorAll("textarea");
            const old = previous.get(client);
            const target = panel.querySelector("input");
            target.setAttribute("aria-label", name + " target family");
            target.value = old?.target.value ?? value(client, "family") ?? "";
            target.oninput = () => preview(250);
            const original = value(client, "template");
            input.value = old && old.input.value !== old.original ? old.input.value : original;
            panel.open = !!old?.panel.open;
            input.setAttribute("aria-label", name + " client template");
            input.title = ["prompt", "text", "loras"].map(field => "{{" + group(node) + "." + field + "}}").join(" · ");
            panel.querySelector(".pe-lora-add").setAttribute("aria-label", "Add LoRA to " + name);
            autocomplete(input, client, "positive", null, true);
            output.setAttribute("aria-label", name + " client preview");
            input.oninput = () => preview(300);
            seedEditor(client, panel, () => preview());
            splitRow(panel.querySelector("section"));
            main.append(panel);
            return {client, panel, input, output, original, target};
        });
        message.textContent = !unique ? "Choose one active director per name." : !rows.length ?
            "No Envyous Clients found for “" + group(node) + "”." :
            group(node) + " · " + rows.length + (rows.length === 1 ? " client" : " clients");
        preview();
    }
    function sync() {
        toggle.setAttribute("aria-checked", String(enabled));
        if (enabled) main.append(panel, mappingPanel);
        else { panel.remove(); mappingPanel.remove(); }
        fetchClients.hidden = message.hidden = !enabled;
        for (const row of rows) row.panel.hidden = !enabled;
        if (enabled) discover();
        else preview();
    }
    toggle.onclick = () => {
        enabled = !enabled;
        node.graph?.beforeChange?.();
        setting.value = enabled;
        setting.callback?.(enabled, app.canvas, node);
        node.graph?.afterChange?.();
        node.setDirtyCanvas(true, true);
        sync();
        onChange();
    };
    fetchClients.onclick = discover;
    sync();
    return {preview, clients: () => enabled ? rows.map(row => row.client) : [], definitions: config, restoreVariables(items) {
        variables.splice(0, variables.length, ...copyDirectorRows(items));
        draw();
        panel.open = true;
        changed();
    }, save() {
        if (!enabled) return;
        node.properties.promptEnvyVariables = copyDirectorRows(variables);
        node.properties.promptEnvyMappings = copyDirectorRows(mappings);
        node.properties.promptEnvyFamily = defaultFamily.value.trim();
        const changed = rows.filter(row => row.input.value !== row.original ||
            row.target.value.trim() !== (value(row.client, "family") || ""));
        if (!changed.length) return;
        node.graph?.beforeChange?.();
        for (const {client, input, target} of changed) {
            const family = widget(client, "family");
            if (family) {
                family.value = target.value.trim();
                family.callback?.(family.value, app.canvas, client);
            }
            const field = widget(client, "template");
            field.value = input.value;
            field.callback?.(field.value, app.canvas, client);
            client.setDirtyCanvas(true, true);
        }
        node.graph?.afterChange?.();
    }};
}
