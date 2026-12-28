import { button, element, field, searchBox } from "../shared/components.js";

// Draw a phrase and the ones an embedding places closest. Selecting a neighbor moves to it.
export function mountTagGraph(embedding) {
    const history = [];
    let current = embedding.names[0];
    const search = field("input", "Explore a word or phrase", {type:"search", onchange:() => {
        const name = search.value.trim().toLowerCase();
        if (embedding.index.has(name)) go(name);
        else note.textContent = "“" + search.value + "” is not in this embedding. Pick one from the list.";
    }});
    const names = element("datalist", {id:"pe-embedding-names"}, ...embedding.names.slice(0, 500).map(name => new Option(name)));
    search.setAttribute("list", names.id);
    const back = button("Back", () => { current = history.pop(); draw(); }, {icon:"arrow-left"});
    const network = element("div", {className:"pe-network", role:"group"});
    network.setAttribute("aria-label", "Closest phrases");
    const note = element("p");
    function go(name) {
        if (name !== current) history.push(current);
        current = name;
        draw();
    }
    function draw() {
        back.disabled = !history.length;
        search.value = current;
        note.textContent = "In " + Math.max(1, Math.round(embedding.share[embedding.index.get(current)] * 100)) + "% of the prompts. Pick a neighbor to explore. Thicker lines are closer.";
        const links = embedding.neighbors(current);
        network.replaceChildren();
        if (!links.length) {
            network.textContent = "Nothing close to this yet.";
            return;
        }
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("aria-hidden", "true");
        network.append(svg, element("strong", {textContent:current, title:current}));
        links.forEach((link, i) => {
            const side = i % 2;
            const y = 100 * (Math.floor(i / 2) + .5) / Math.ceil((links.length - side) / 2);
            const line = document.createElementNS(svg.namespaceURI, "line");
            for (const [key, value] of Object.entries({x1:50, y1:50, x2:side ? 86 : 14, y2:y})) line.setAttribute(key, value + "%");
            line.setAttribute("stroke-width", 1 + 4 * link.cosine);
            svg.append(line);
            const neighbor = element("button", {type:"button", title:link.tag, onclick:() => { go(link.tag); back.focus({preventScroll:true}); }},
                element("span", {textContent:link.tag}), link.cosine.toFixed(2));
            neighbor.style[side ? "right" : "left"] = "1%";
            neighbor.style.top = y + "%";
            network.append(neighbor);
        });
    }
    draw();
    return element("section", {className:"pe-tag-graph"}, element("div", {}, searchBox(search), names, back), network, note);
}
