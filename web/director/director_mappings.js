// The LoRA mappings panel in Resolve & Preview: which LoRA each model family gets in place of another.
import { api } from "../../../scripts/api.js";
import { setIcon } from "../shared/components.js";
import { copyDirectorRows, familyNames, hasAlias, matchPaths } from "./director_store.js";
import { loraIndex } from "../lora/lora_store.js";

// items is the live list, saved on the node by director.js. preview resolves the clients again. changed also
// refreshes the prompt, which only needs it when a named rule, used as {{LoRA.Name}}, is involved.
export function mappingsPanel(saved, savedFamily, changed, preview) {
    const items = copyDirectorRows(saved).map(row => ({source:"", ...row}));
    const panel = document.createElement("details");
    panel.className = "pe-variables pe-mappings";
    panel.innerHTML = `<summary>LoRA mappings</summary>
        <div class="pe-vars"><div>Default family
        <input list="pe-family-options" aria-label="Default family" placeholder="SDXL">
        <datalist id="pe-family-options"></datalist></div></div>
        <div>Replace a LoRA in the client prompt when its target family matches.</div>
        <div class="pe-vars pe-mapping-rows"></div>
        <button>+ Add mapping</button> <small role="status"></small>`;
    const defaultFamily = panel.querySelector("input");
    defaultFamily.value = savedFamily || "";
    const rows = panel.querySelector(".pe-mapping-rows");
    const add = panel.querySelector("button");
    const notice = panel.querySelector("small");
    const familyOptions = panel.querySelector("datalist");

    function families() {
        familyOptions.replaceChildren(...familyNames(defaultFamily.value, items).map(name => new Option(name, name)));
    }
    function draw() {
        rows.replaceChildren(...items.map(mappingRow));
        add.disabled = items.length >= 256;
        families();
    }
    function mappingRow(item) {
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
                <button type="button" class="pe-icon-button"></button>`;
        const [name, family, source, path, weight, disabled] = line.querySelectorAll("input");
        const [sourceMatches, pathMatches] = line.querySelectorAll("select");
        const remove = line.querySelector("button");
        setIcon(remove, "x", "Remove mapping");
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
        searchFile(source, sourceMatches, notice, value => update("source", value));
        searchFile(path, pathMatches, notice, value => update("path", value));
        remove.onclick = () => {
            items.splice(items.indexOf(item), 1);
            draw();
            if (hasAlias(item)) changed();
            else preview();
        };
        return line;
    }
    defaultFamily.oninput = () => { families(); changed(); };
    add.onclick = () => {
        items.push({name:"", family:defaultFamily.value.trim(), source:"", path:"", weight:1, disabled:false});
        draw();
        rows.lastElementChild.querySelector("input").focus();
        preview();
    };
    draw();
    return {panel, items, notice, family:() => defaultFamily.value.trim()};
}

// Offer the LoRA files that match what is typed in input. update receives the typed text or the chosen file.
function searchFile(input, matches, notice, update) {
    async function suggest() {
        const query = input.value;
        try {
            const paths = await loraIndex(api);
            if (!input.isConnected || input.disabled || input.value !== query) return;
            const results = matchPaths(paths, query);
            matches.replaceChildren(new Option(results.length ? "Choose a match…" : "No matches", ""),
                ...results.map(p => new Option(p.path, p.path)));
            matches.hidden = false;
        } catch { notice.textContent = "LoRA list unavailable. Enter a relative path."; }
    }
    input.onfocus = suggest;
    input.oninput = () => { update(input.value.trim()); suggest(); };
    matches.onchange = () => {
        if (!matches.value) return;
        input.value = matches.value;
        matches.hidden = true;
        update(input.value);
    };
}
