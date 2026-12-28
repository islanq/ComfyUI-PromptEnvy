import { button, element, field as labeled, iconButton, panelSection } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { createModal, loadUIStyles, openModal } from "../shared/ui.js";
import { field, widgetRules } from "./thief_store.js";

export async function openWidgetRules(node, changed, enableDragging) {
    await loadUIStyles();
    const config = widgetRules(node);
    const patterns = [String(field(node, "widget_name")?.value ?? ""), ...config.match];
    const dialog = createModal("Thief Widget · Regex rules", "pe-thief-rules");
    const regex = element("input", {type:"checkbox", checked:config.regex});
    const toggle = element("label", {className:"pe-thief-regex-toggle"}, regex, "Use regex for widget names");
    const help = element("p", {textContent:"Match rules run top to bottom as fallbacks. The first matching rule must identify one widget. Without regex, the first field is an exact widget name. Python regex syntax."});
    const matchList = labeled("div", "Widget match rules", {role:"group", className:"pe-thief-rule-list"});
    const replaceList = labeled("div", "String replacement rules", {role:"group", className:"pe-thief-rule-list"});
    const text = (value, label, change, placeholder) => {
        const input = labeled("input", label, {type:"text", value, placeholder, oninput:() => change(input.value)});
        return input;
    };
    const controls = (row, list, index, render) => {
        const up = iconButton("arrow-fat-up", "Move rule up", () => {
            [list[index - 1], list[index]] = [list[index], list[index - 1]];
            render();
        }, {disabled:index === 0});
        const down = iconButton("arrow-fat-down", "Move rule down", () => {
            [list[index], list[index + 1]] = [list[index + 1], list[index]];
            render();
        }, {disabled:index === list.length - 1});
        const remove = iconButton("trash", "Remove rule", () => { list.splice(index, 1); render(); }, {kind:"remove", disabled:list === patterns && list.length === 1});
        row.append(up, down, remove);
    };
    const renderMatches = () => {
        matchList.replaceChildren();
        patterns.forEach((value, index) => {
            const row = element("div", {className:"pe-thief-rule-match"}, text(value, `Widget match ${index + 1}`, value => {patterns[index] = value;}, "^.*_name$"));
            controls(row, patterns, index, renderMatches);
            matchList.append(row);
        });
    };
    const renderReplacements = () => {
        replaceList.replaceChildren();
        config.replace.forEach((rule, index) => {
            const pattern = text(rule.pattern, `Replacement pattern ${index + 1}`, value => {rule.pattern = value;}, String.raw`^.*[\\/]`);
            const replacement = text(rule.replacement, `Replacement text ${index + 1}`, value => {rule.replacement = value;}, "Empty removes matches");
            const tooltip = String.raw`Python capture groups: pattern ^(.*)\.[^.]+$ and replacement \1 keep the filename without its extension. An empty replacement deletes matches.`;
            pattern.title = replacement.title = tooltip;
            const row = element("div", {className:"pe-thief-rule-replace"}, pattern, replacement);
            controls(row, config.replace, index, renderReplacements);
            replaceList.append(row);
        });
    };
    const addMatch = button("Match rule", () => {patterns.push("");renderMatches();}, {icon:"plus-circle", kind:"write"});
    const addReplace = button("Replacement", () => {config.replace.push({pattern:"",replacement:""});renderReplacements();}, {icon:"plus-circle", kind:"write"});
    const presets = element("div", {className:"pe-thief-rule-actions"}, addReplace,
        button("Strip paths", () => {config.replace.push({pattern:String.raw`^.*[\\/]`,replacement:""});renderReplacements();}, {icon:"folder", kind:"refine"}),
        button("Strip extension", () => {config.replace.push({pattern:String.raw`\.[^./\\]+$`,replacement:""});renderReplacements();}, {icon:"broom", kind:"refine"}));
    const order = element("small", {textContent:"Applied in order. STRING outputs only."});
    const cancel = button("Cancel", () => dialog.close());
    const apply = button("Apply rules", () => {
        node.graph?.beforeChange?.();
        field(node, "widget_name").value = patterns[0];
        field(node, "rules").value = JSON.stringify({regex:regex.checked, match:patterns.slice(1), replace:config.replace});
        field(node, "widget_name").callback?.(patterns[0]);
        changed();
        node.graph?.afterChange?.();
        dialog.close();
    }, {icon:"check-circle", className:"pe-button-accept"});
    const footer = element("footer", {}, element("small", {textContent:"Stored in this node; save your workflow to keep the rules."}), cancel, apply);
    dialog.querySelector("header").prepend(icon("funnel", "direct"));
    dialog.append(
        panelSection("Find the widget", "magnifying-glass", "keep", toggle, help, matchList, addMatch),
        panelSection("Replace text", "swap", "refine", order, replaceList, presets), footer);
    renderMatches();
    renderReplacements();
    openModal(dialog, enableDragging);
}
