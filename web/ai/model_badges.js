// Facts and ability badges shown for a model, in the list and in its details.
import { element } from "../shared/components.js";
import { icon } from "../shared/icons.js";
import { abilityKeys } from "./model_store.js";

// [key, label, tooltip, icon]. Template-based badges say what the model was trained for, not what Zen uses.
const abilityBadges = [
    ["vision", "Sees images", "Reads reference images", "eye"],
    ["projector", "Needs a projector to see images", "Add the mmproj file published with this model", "eye-slash"],
    ["thinking", "Thinking", "Can think before answering. Turn it on or off with Thinking in Zen", "brain"],
    ["reasoning", "Always reasons", "Reasons before every answer and can’t be switched off. Allow a larger Max length", "lightbulb"],
    ["tools", "Tool calling", "Trained to call tools in apps that offer them. Zen doesn’t use tools", "wrench"],
];

export const seconds = value => value == null ? "" : (value < 10 ? value.toFixed(1) : Math.round(value)) + " s";
export const size = bytes => bytes ? (bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + " GB" : Math.round(bytes / 1e6) + " MB") : "";
export const count = value => value == null ? "" : Intl.NumberFormat(undefined, {notation:"compact"}).format(value);
export const speedText = speed => speed?.rate ? Math.round(speed.rate) + " tok/s" : seconds(speed?.seconds);

export function abilitiesOf(row) {
    const keys = abilityKeys(row);
    return abilityBadges.filter(([key]) => keys.includes(key));
}

// An icon, or an icon with its label when text is on.
export function abilityBadge([key, label, title, name], text) {
    const badge = element("span", {className:"pe-model-badge pe-badge-" + key, title:text ? title : label + ". " + title + "."}, icon(name));
    if (text) badge.append(label);
    else { badge.role = "img"; badge.ariaLabel = label; }
    return badge;
}

export const defaultBadge = calls => element("span", {className:"pe-model-badge pe-badge-default",
    title:"Used by " + calls.join(" and ") + " when a script doesn’t name a model"}, icon("brackets-curly"), "Script default");

export function badges(row, calls) {
    const found = element("span", {className:"pe-model-badges"});
    const add = (props, ...children) => found.append(element("span", {className:"pe-model-badge", ...props}, ...children));
    if (calls.length) found.append(defaultBadge(calls));
    if (row.locked) add({role:"img", ariaLabel:"Locked", title:"Locked. It can’t be deleted here."}, icon("lock-simple", "refine"));
    if (row.quant) add({textContent:row.quant, title:"Quantization. Lower numbers are smaller and less precise."});
    if (row.mtp) add({textContent:"MTP", title:"Includes multi-token prediction layers, which speed up apps that support them."});
    found.append(...abilitiesOf(row).map(ability => abilityBadge(ability)));
    return found;
}
