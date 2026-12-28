import { element, panelSection } from "../shared/components.js";
import { pathKey } from "./lora_store.js";

const percent = (part, whole) => Math.round(100 * part / whole) + "%";
const fileTitle = path => pathKey(path).split("/").pop().replace(/\.[^.]+$/, "");

// How one LoRA was used in the last 1000 recorded runs.
export function loraStats({stats}) {
    const section = panelSection("Your stats", "chart-bar", "keep");
    section.className = "pe-lora-stats";
    if (!stats.runs) {
        section.append(element("small", {textContent:"No recorded runs use this LoRA yet."}));
        return section;
    }
    const tile = (label, value, title = "") => element("div", {title}, element("b", {textContent:value}), element("small", {textContent:label}));
    const tiles = element("div", {className:"pe-lora-tiles"},
        tile("runs", stats.runs, percent(stats.runs, stats.total) + " of your last " + stats.total + " runs with a LoRA"));
    if (stats.average != null) tiles.append(tile("average weight", stats.average),
        tile("weight range", stats.lowest === stats.highest ? stats.lowest : stats.lowest + " to " + stats.highest));
    tiles.append(tile("last used", new Date(stats.last.replace(" ", "T") + "Z").toLocaleDateString()));
    if (stats.rated) tiles.append(tile("liked", percent(stats.liked, stats.rated), stats.liked + " of " + stats.rated + " rated runs"));
    section.append(tiles);
    const list = (label, rows) => {
        if (rows.length) section.append(element("p", {}, element("small", {textContent:label}),
            ...rows.map(([name, count, title = name]) => element("span", {title}, name + " ", element("small", {textContent:percent(count, stats.runs)})))));
    };
    list("Usual weights", stats.weights);
    list("Models", stats.models.map(([name, count]) => [fileTitle(name), count, name]));
    return section;
}
