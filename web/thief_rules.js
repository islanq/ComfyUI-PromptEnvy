import {createModal, loadUIStyles} from "./ui.js";

const field = (node, name) => node.widgets?.find(widget => widget.name === name);

export function widgetRules(node) {
    let config;
    try { config = JSON.parse(field(node, "rules")?.value || "{}"); } catch { config = {}; }
    return {
        regex: config?.regex === true,
        match: Array.isArray(config?.match) ? config.match.map(String) : [],
        replace: Array.isArray(config?.replace) ? config.replace.map(rule => ({
            pattern: String(rule.pattern ?? ""), replacement: String(rule.replacement ?? ""),
        })) : [],
    };
}

export async function openWidgetRules(node, changed, enableDragging) {
    await loadUIStyles();
    const config = widgetRules(node);
    const patterns = [String(field(node, "widget_name")?.value ?? ""), ...config.match];
    const dialog = createModal("Thief Widget · Regex rules", "pe-thief-rules");
    const toggle = document.createElement("label");
    toggle.className = "pe-thief-regex-toggle";
    const regex = document.createElement("input");
    regex.type = "checkbox";
    regex.checked = config.regex;
    toggle.append(regex, "Use regex for widget names");
    const help = document.createElement("p");
    help.textContent = "Match rules run top to bottom as fallbacks. The first matching rule must identify one widget. Without regex, the first field is an exact widget name. Python regex syntax.";
    const matchList = document.createElement("section");
    matchList.setAttribute("aria-label", "Widget match rules");
    const replaceList = document.createElement("section");
    replaceList.setAttribute("aria-label", "String replacement rules");
    const button = (label, action, title = label) => {
        const item = document.createElement("button");
        item.type = "button";
        item.textContent = label;
        item.title = title;
        item.onclick = action;
        return item;
    };
    const text = (value, label, change, placeholder) => {
        const input = document.createElement("input");
        input.type = "text";
        input.value = value;
        input.placeholder = placeholder;
        input.setAttribute("aria-label", label);
        input.oninput = () => change(input.value);
        return input;
    };
    const controls = (row, list, index, render) => {
        const up = button("↑", () => {
            [list[index - 1], list[index]] = [list[index], list[index - 1]];
            render();
        }, "Move rule up");
        const down = button("↓", () => {
            [list[index], list[index + 1]] = [list[index + 1], list[index]];
            render();
        }, "Move rule down");
        up.disabled = index === 0;
        down.disabled = index === list.length - 1;
        const remove = button("×", () => { list.splice(index, 1); render(); }, "Remove rule");
        remove.className = "pe-thief-rule-remove";
        remove.disabled = list === patterns && list.length === 1;
        row.append(up, down, remove);
    };
    const renderMatches = () => {
        matchList.replaceChildren();
        patterns.forEach((value, index) => {
            const row = document.createElement("div");
            row.className = "pe-thief-rule-match";
            row.append(text(value, `Widget match ${index + 1}`, value => {patterns[index] = value;}, "^.*_name$"));
            controls(row, patterns, index, renderMatches);
            matchList.append(row);
        });
    };
    const renderReplacements = () => {
        replaceList.replaceChildren();
        config.replace.forEach((rule, index) => {
            const row = document.createElement("div");
            row.className = "pe-thief-rule-replace";
            const pattern = text(rule.pattern, `Replacement pattern ${index + 1}`, value => {rule.pattern = value;}, String.raw`^.*[\\/]`);
            const replacement = text(rule.replacement, `Replacement text ${index + 1}`, value => {rule.replacement = value;}, "Empty removes matches");
            const tooltip = String.raw`Python capture groups: pattern ^(.*)\.[^.]+$ and replacement \1 keep the filename without its extension. An empty replacement deletes matches.`;
            pattern.title = replacement.title = tooltip;
            row.append(pattern, replacement);
            controls(row, config.replace, index, renderReplacements);
            replaceList.append(row);
        });
    };
    const addMatch = button("+ Match rule", () => {patterns.push("");renderMatches();});
    const addReplace = button("+ Replacement", () => {config.replace.push({pattern:"",replacement:""});renderReplacements();});
    const presets = document.createElement("div");
    presets.className = "pe-thief-rule-actions";
    presets.append(addReplace,
        button("Strip paths", () => {config.replace.push({pattern:String.raw`^.*[\\/]`,replacement:""});renderReplacements();}),
        button("Strip extension", () => {config.replace.push({pattern:String.raw`\.[^./\\]+$`,replacement:""});renderReplacements();}));
    const title = document.createElement("h3");
    title.textContent = "String replacements · applied in order · STRING outputs only";
    const footer = document.createElement("footer");
    const note = document.createElement("small");
    note.textContent = "Stored in this node; save your workflow to keep the rules.";
    const cancel = button("Cancel", () => dialog.close());
    const apply = button("Apply rules", () => {
        node.graph?.beforeChange?.();
        field(node, "widget_name").value = patterns[0];
        field(node, "rules").value = JSON.stringify({regex:regex.checked, match:patterns.slice(1), replace:config.replace});
        field(node, "widget_name").callback?.(patterns[0]);
        changed();
        node.graph?.afterChange?.();
        dialog.close();
    });
    apply.className = "pe-button-primary";
    footer.append(note, cancel, apply);
    dialog.append(toggle, help, matchList, addMatch, title, replaceList, presets, footer);
    renderMatches();
    renderReplacements();
    dialog.addEventListener("close", () => dialog.remove(), {once:true});
    document.body.append(dialog);
    enableDragging?.(dialog);
    dialog.showModal();
}
