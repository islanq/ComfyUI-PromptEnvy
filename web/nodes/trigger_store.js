// The part of a queued prompt that one trigger needs. Keep node and canvas code in trigger.js.
export function triggerBranch(output, id) {
    const target = output[id];
    if (!["EnvyTrigger", "EnvyGo"].includes(target?.class_type) || !Array.isArray(target.inputs.source))
        throw Error("Connect an enabled node output to Envy Trigger first.");
    const branch = Object.create(null);
    function include(key) {
        if (branch[key]) return;
        const node = output[key];
        if (!node) throw Error("Missing trigger dependency #" + key);
        branch[key] = node;
        for (const input of Object.values(node.inputs)) {
            if (Array.isArray(input) && input.length === 2 && Number.isInteger(input[1])) include(input[0]);
        }
        const seed = node.class_type === "EnvySeedRepeater" ? node.inputs.source : node.inputs.seed_source;
        if (output[seed]?.class_type === "EnvySeed") include(seed);
        if (node.class_type === "EnvyousClient" && node.inputs.mode === "Envyous Client") {
            // These nodes participate in the Director snapshot without visible wires.
            const group = fields => String(fields.director ?? "Main").trim();
            const names = new Set(Array.from((typeof node.inputs.template === "string" ? node.inputs.template : "")
                .replace(/^[ \t]*#[^\n]*/gm, "").matchAll(/\{\{([A-Za-z_][\p{L}\p{N}_]*)\}\}/gu), match => match[1]));
            for (const [id, {class_type, inputs}] of Object.entries(output)) {
                if (!inputs || group(inputs) !== group(node.inputs)) continue;
                const director = class_type === "PromptEnvy" && (inputs.broadcast ?? true) === true;
                const peer = class_type === "EnvyousClient" && inputs.mode === "Envyous Client" &&
                    typeof inputs.name === "string" && names.has(inputs.name.trim());
                if (director || peer) include(id);
            }
        }
    }
    include(id);
    branch[id] = {...target, class_type:"EnvyTriggerOutput"};
    return branch;
}
