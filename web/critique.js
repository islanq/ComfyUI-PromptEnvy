// Exact tag matches keep suggestions conservative for prose and prompt syntax.
const tagPairs = [
    ["Opposing tags", "day|daytime", "night|nighttime"],
    ["Opposing tags", "indoors|indoor", "outdoors|outdoor"],
    ["Opposing tags", "eyes open|open eyes", "eyes closed|closed eyes"],
    ["Opposing tags", "open mouth|mouth open", "closed mouth|mouth closed"],
    ["Opposing tags", "full body|full body shot", "close up|close-up|extreme close-up"],
    ["Opposing tags", "front view|from front", "back view|from behind"],
    ["Opposing tags", "solo|one person", "crowd|group photo|multiple people"],
    ["Opposing tags", "monochrome|grayscale|black and white", "full color|vibrant colors|colorful"],
    ["Mixed styles", "photorealistic|photorealism", "anime|cartoon|pixel art"],
    ["Similar wording", "black and white", "monochrome|grayscale"],
    ["Similar wording", "highly detailed", "very detailed|extremely detailed"],
    ["Similar wording", "close-up", "close up"],
    ["Similar wording", "photorealism", "photorealistic"],
];

function* critiqueTags(text, side) {
    let start = 0, depth = 0;
    for (let i = 0; i <= text.length; i++) {
        const ch = text[i];
        if (ch === "\\") { i++; continue; }
        if ("([{<".includes(ch)) depth++;
        if (")]}>".includes(ch)) depth = Math.max(0, depth - 1);
        if (depth || (i < text.length && ch !== "," && ch !== "\n")) continue;
        const fragment = text.slice(start, i);
        const raw = fragment.trim();
        const offset = start + fragment.indexOf(raw);
        start = i + 1;
        if (!raw || raw.startsWith("#") || /[{}]|__.+?__/.test(raw)) continue;
        // Both sides feed one LoRA stack. An omitted CLIP strength inherits the model weight.
        if (raw.includes("<")) {
            const pattern = /<lora:([^:<>\r\n]+):([+-]?(?:\d+(?:\.\d*)?|\.\d+))(?::([+-]?(?:\d+(?:\.\d*)?|\.\d+)))?>/gi;
            for (const match of raw.matchAll(pattern)) {
                const model = Number(match[2]), clip = Number(match[3] ?? match[2]);
                if (model === 0 && clip === 0) continue;
                const start = offset + match.index;
                yield {side, raw:match[0], start, end:start + match[0].length, lora:true,
                    key:match[1].replaceAll("\\", "/"), weight:model + "/" + clip};
            }
            continue;
        }
        if (/[>\[\]]/.test(raw)) continue;
        let body = raw, weight = 1;
        if (body.startsWith("(") && body.endsWith(")")) {
            body = body.slice(1, -1);
            const amount = /:([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*$/.exec(body);
            weight = amount ? Number(amount[1]) : 1.1;
            if (amount) body = body.slice(0, amount.index);
        }
        if (/[()|:]/.test(body) || !Number.isFinite(weight)) continue;
        const key = body.toLowerCase().replace(/[_\s]+/g, " ").trim();
        if (key) yield {side, raw, key, weight, start:offset, end:offset + raw.length};
    }
}

export function critiquePrompts(positive, negative) {
    const findings = [];
    const seen = new Map(), loras = new Map();
    for (const [side, text] of [["positive", positive], ["negative", negative]]) {
        const tags = new Map();
        for (const tag of critiqueTags(text, side)) {
            if (tag.lora) {
                const earlier = loras.get(tag.key);
                if (earlier) findings.push({title:earlier.weight === tag.weight ?
                    "Repeated LoRA" : "Different LoRA strengths", hits:[earlier, tag]});
                else loras.set(tag.key, tag);
                continue;
            }
            const previous = tags.get(tag.key);
            if (previous) {
                const title = previous.weight === tag.weight ? "Repeated tag" : "Different weights";
                findings.push({title, hits:[previous, tag]});
                continue;
            }
            tags.set(tag.key, tag);
            if (side === "positive") seen.set(tag.key, tag);
            else if (seen.has(tag.key)) findings.push({title:"Both positive and negative", hits:[seen.get(tag.key), tag]});
            const repeated = /\b([a-z]{3,}) +\1\b/.exec(tag.key);
            if (repeated) findings.push({title:"Repeated word", hits:[tag]});
        }
        for (const [title, left, right] of tagPairs) {
            // Excluding both endpoints of a range can be intentional.
            if (side === "negative" && title !== "Similar wording") continue;
            const find = group => group.split("|").map(key => tags.get(key)).find(Boolean);
            const a = find(left), b = find(right);
            if (a && b) findings.push({title, hits:[a, b]});
        }
    }
    return findings;
}

export function attachCritique(editor, templates, previews, current, drag) {
    const button = editor.querySelector('[data-action="critique"]');
    let timer;
    function scan() {
        const resolved = current();
        const fields = resolved ? previews : templates;
        const findings = critiquePrompts(fields.positive.value, fields.negative.value);
        button.textContent = "Check prompts · " + findings.length;
        button.title = resolved ? "Review editable previews" : "Review template text";
        return {fields, findings, resolved};
    }
    function schedule() {
        clearTimeout(timer);
        timer = setTimeout(scan, 180);
    }
    for (const field of [...Object.values(templates), ...Object.values(previews)]) {
        field.addEventListener("input", schedule);
    }
    editor.addEventListener("close", () => clearTimeout(timer), {once:true});
    button.onclick = () => {
        const {fields, findings, resolved} = scan();
        const panel = document.createElement("dialog");
        panel.className = "pe-editor pe-lists pe-critique";
        panel.innerHTML = `<header><strong>Prompt check</strong><button>Done</button></header>
            <p></p><div style="overflow:auto;min-height:0"></div>`;
        const status = panel.querySelector("p"), list = panel.querySelector("div");
        const source = resolved ? "Editable previews" : "Templates · Unresolved expressions skipped";
        status.textContent = source + (findings.length ? " · Select a phrase to review it. Intentional combinations are fine." :
            " · No matching issues found.");
        if (findings.length > 100) status.textContent += " Showing the first 100.";
        for (const {title, hits} of findings.slice(0,100)) {
            const row = document.createElement("div");
            const heading = document.createElement("strong");
            heading.textContent = title;
            row.append(heading, document.createElement("br"));
            for (const hit of hits) {
                const jump = document.createElement("button");
                jump.textContent = hit.side + " · " + (hit.raw.length > 80 ? hit.raw.slice(0,77) + "…" : hit.raw);
                jump.style.cssText = "max-width:100%;white-space:normal;overflow-wrap:anywhere;margin:4px 5px 12px 0";
                jump.onclick = () => {
                    const target = fields[hit.side];
                    if (current() !== resolved || target.disabled || target.value.slice(hit.start, hit.end) !== hit.raw) {
                        status.textContent = "Prompt changed. Close and check again.";
                        return;
                    }
                    panel.close();
                    target.closest("details").open = true;
                    target.focus();
                    target.setSelectionRange(hit.start, hit.end);
                };
                row.append(jump);
            }
            list.append(row);
        }
        panel.querySelector("button").onclick = () => panel.close();
        panel.onclose = () => panel.remove();
        document.body.append(panel);
        panel.showModal();
        drag(panel);
    };
    return schedule;
}
