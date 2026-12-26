// Draw a tag and its strongest associations. Selecting a neighbor moves the picker to it.
export function mountTagGraph(picker, lab) {
    const graph = document.createElement("section");
    graph.className = "pe-tag-graph";
    graph.innerHTML = `<div><strong>Tag graph</strong>
        <select aria-label="Graph connections"><option>Overlap</option><option>Learned</option></select>
        <button type="button">Back</button></div>
        <div class="pe-network" role="group" aria-label="Connected tags"></div>
        <p>Pick a neighbor to explore. Thicker lines mean higher cosine similarity.</p>`;
    picker.after(graph);
    const mode = graph.querySelector("select");
    mode.options[1].disabled = !lab.trained;
    mode.selectedIndex = lab.trained ? 1 : 0;
    const back = graph.querySelector("button");
    const network = graph.querySelector(".pe-network");
    const history = [];
    let current = picker.selectedIndex;
    function draw() {
        back.disabled = !history.length;
        const term = lab.terms[current];
        const learned = mode.selectedIndex === 1;
        const links = learned ? lab.trained.neighbors[term.tag] : term.neighbors;
        network.replaceChildren();
        network.style.setProperty("--accent", learned ? "#af9cf6" : "#63d7ac");
        if (!links.length) {
            network.textContent = learned ? "No learned neighbors. Try Overlap." : "No recurring pairs for this tag yet.";
            return;
        }
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("aria-hidden", "true");
        const center = document.createElement("strong");
        center.textContent = center.title = term.tag;
        network.append(svg, center);
        links.forEach((link, i) => {
            const side = i % 2;
            const rows = Math.ceil((links.length - side) / 2);
            const y = 100 * (Math.floor(i / 2) + .5) / rows;
            const line = document.createElementNS(svg.namespaceURI, "line");
            for (const [key, value] of Object.entries({x1:50, y1:50, x2:side ? 86 : 14, y2:y}))
                line.setAttribute(key, value + "%");
            line.setAttribute("stroke-width", 1 + 4 * link.cosine);
            svg.append(line);
            const button = document.createElement("button");
            button.type = "button";
            button.style[side ? "right" : "left"] = "1%";
            button.style.top = y + "%";
            const label = document.createElement("span");
            label.textContent = link.tag;
            button.append(label, link.cosine.toFixed(2));
            button.title = link.tag + " · " + link.shared + " shared tag sets";
            button.onclick = () => {
                picker.selectedIndex = lab.terms.findIndex(t => t.tag === link.tag);
                picker.onchange();
                back.focus({preventScroll:true});
            };
            network.append(button);
        });
    }
    const updateLists = picker.onchange;
    picker.onchange = () => {
        if (current !== picker.selectedIndex) history.push(current);
        current = picker.selectedIndex;
        updateLists();
        draw();
    };
    back.onclick = () => {
        current = history.pop();
        picker.selectedIndex = current;
        picker.onchange();
    };
    mode.onchange = draw;
    draw();
}
