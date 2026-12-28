// Broadcasting in Resolve & Preview: the clients that follow a director, with its variables and LoRA mappings.
import { api } from "../../../scripts/api.js";
import { app } from "../../../scripts/app.js";
import { autocomplete } from "../editor/autocomplete.js";
import { iconButton } from "../shared/components.js";
import { copyDirectorRows, directorClients, directorName, resolveClients } from "./director_store.js";
import { mappingsPanel } from "./director_mappings.js";
import { variablesPanel } from "./director_variables.js";
import { widget } from "../nodes/prompt_node.js";
import { broadcastValue, externalSeed, needsSeedJob } from "../nodes/seeds.js";
import { seedEditor } from "../editor/seed_editor.js";

export function attachDirector(dialog, node, button, getSeed, getPositive, splitRow, signal, onChange) {
    const toggle = button("broadcast"), fetchClients = button("fetch");
    const setting = widget(node, "broadcast");
    const main = dialog.querySelector("main");
    const message = dialog.querySelector(".pe-client-status"), clientBar = dialog.querySelector(".pe-client-bar");
    const value = (n, key) => widget(n, key)?.value;
    let enabled = !!setting?.value, rows = [], revision = 0, timer;
    const variables = variablesPanel(node.properties.promptEnvyVariables, changed);
    const mappings = mappingsPanel(node.properties.promptEnvyMappings, node.properties.promptEnvyFamily, changed, preview);

    // The prompts can use variables and mappings too, so refresh them along with the clients.
    function changed() {
        preview(250);
        onChange();
    }
    const config = () => enabled ? {definitions:variables.items, mappings:mappings.items, family:mappings.family()} : [];
    // Resolve every client's template after a delay. Only the newest request is shown.
    function preview(delay = 0) {
        clearTimeout(timer);
        const current = ++revision;
        variables.notice.textContent = "";
        mappings.notice.textContent = "";
        if (!enabled || (!rows.length && !variables.items.length && !mappings.items.length)) return;
        variables.showLoading();
        for (const row of rows) row.output.value = "Resolving…";
        timer = setTimeout(() => dialog.open && resolve(current), delay);
    }
    async function resolve(current) {
        const clients = rows.map(({client, input, target}) => ({family:target.value.trim(), name:value(client, "name"), template:input.value,
            seed_mode:externalSeed(client) ? "fixed" : value(client, "seed_mode"), seed_value:broadcastValue(client) ?? value(client, "seed_value")}));
        try {
            const result = await resolveClients(api, {
                seed:getSeed(), clients, variables:config(), director:directorName(node), director_prompt:getPositive(),
            }, signal);
            if (current !== revision) return;
            variables.showValues(result.values);
            rows.forEach((row, i) => showClient(row, result.clients[i]));
        } catch (error) {
            if (current !== revision) return;
            variables.notice.textContent = mappings.notice.textContent = error.message;
            for (const row of rows) row.output.value = error.message;
        }
    }
    function showClient({client, output, panel}, result) {
        const summary = panel.querySelector("small");
        if (needsSeedJob(client) && broadcastValue(client) == null) {
            summary.textContent = "External Seed: pending";
            output.value = "Click Resolve to read the connected seed.";
            return;
        }
        output.value = result.error ?? result.text;
        summary.textContent = result.error ? "Check client" :
            (externalSeed(client) ? "External" : value(client, "seed_mode")) + " · Seed " + result.seed;
        panel.toggleAttribute("data-error", !!result.error);
    }
    // Find the clients that follow this director, keeping text that was edited but not applied.
    function discover() {
        const clients = directorClients(node);
        const previous = new Map(rows.map(row => [row.client, row]));
        for (const row of rows) row.panel.remove();
        rows = (clients ?? []).map(client => clientRow(client, previous.get(client)));
        message.textContent = !clients ? "Choose one active director per name." : !rows.length ?
            "No Envyous Clients found for “" + directorName(node) + "”." :
            directorName(node) + " · " + rows.length + (rows.length === 1 ? " client" : " clients");
        preview();
    }
    // One client: its target family, template and resolved preview. old is the row it replaces.
    function clientRow(client, old) {
        const panel = document.createElement("details");
        panel.className = "pe-client";
        panel.innerHTML = `<summary><b></b><small></small></summary>
                <div class="pe-vars"><div>Target family <input list="pe-family-options" placeholder="Use default"></div></div>
                <section><label><span class="pe-client-caption">Template </span><textarea></textarea></label>
                <label><span class="pe-client-caption">Resolved preview</span><textarea readonly></textarea></label></section>`;
        const name = value(client, "name");
        panel.querySelector("b").textContent = name || "Unnamed client";
        const [input, output] = panel.querySelectorAll("textarea");
        const target = panel.querySelector("input");
        target.setAttribute("aria-label", name + " target family");
        target.value = old?.target.value ?? value(client, "family") ?? "";
        target.oninput = () => preview(250);
        const original = value(client, "template");
        input.value = old && old.input.value !== old.original ? old.input.value : original;
        panel.open = !!old?.panel.open;
        input.setAttribute("aria-label", name + " client template");
        input.title = ["prompt", "text", "loras"].map(field => "{{" + directorName(node) + "." + field + "}}").join(" · ");
        panel.querySelector(".pe-client-caption").append(
            iconButton("stack-plus", "Add LoRA to " + name, null, {className:"pe-lora-add", kind:"direct"}));
        autocomplete(input, client, "positive", null, true);
        output.setAttribute("aria-label", name + " client preview");
        input.oninput = () => preview(300);
        seedEditor(client, panel, () => preview());
        splitRow(panel.querySelector("section"));
        main.append(panel);
        return {client, panel, input, output, original, target};
    }
    // Show or hide everything that belongs to broadcasting.
    function sync() {
        toggle.setAttribute("aria-checked", String(enabled));
        if (enabled) main.append(variables.panel, mappings.panel);
        else { variables.panel.remove(); mappings.panel.remove(); }
        clientBar.hidden = !enabled;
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
    // Write the panels and edited clients back to their nodes.
    function save() {
        if (!enabled) return;
        node.properties.promptEnvyVariables = copyDirectorRows(variables.items);
        node.properties.promptEnvyMappings = copyDirectorRows(mappings.items);
        node.properties.promptEnvyFamily = mappings.family();
        const edited = rows.filter(row => row.input.value !== row.original ||
            row.target.value.trim() !== (value(row.client, "family") || ""));
        if (!edited.length) return;
        node.graph?.beforeChange?.();
        for (const {client, input, target} of edited) {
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
    }
    return {preview, save, clients:() => enabled ? rows.map(row => row.client) : [], definitions:config, restoreVariables:variables.restore};
}
