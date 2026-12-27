// Test a condition node's rule on the server. Keep node code in promptenvy.js.
import { macroData } from "./library_store.js";
import { widget } from "./prompt_node.js";

// Matching history entries, counted when the workflow is queued or the rule is tested.
export async function conditionHistory(api, node) {
    if (widget(node, "source")?.value !== "history matches") return "";
    if (node.inputs?.some(i => ["key","source"].includes(i.name) && i.link != null))
        throw new Error("History matches requires a local source and key.");
    const q = widget(node,"key")?.value || "";
    const response = await api.fetchApi("/promptenvy/history?" + new URLSearchParams({count:"1", q}), {cache:"no-store"});
    const data = await response.json();
    if (!response.ok || !Number.isSafeInteger(data.count)) throw new Error("History count unavailable");
    return String(data.count);
}

// The rule, its links and the settings of the PromptEnvy node they come from.
async function conditionInputs(api, node) {
    const rule = Object.fromEntries(["source","operator","query","key","invert","true_index","false_index","text"]
        .map(key => [key, widget(node,key)?.value]));
    const payload = {rule, links:{}};
    let upstream;
    rule.history_count = await conditionHistory(api, node);
    for (const [slot,input] of (node.inputs || []).entries()) {
        if (input.link == null) continue;
        const parent = node.getInputNode(slot);
        const link = node.getInputLink?.(slot) ?? node.graph?.links?.[input.link];
        if (!["text","metadata","lora_stack"].includes(input.name) || parent?.comfyClass !== "PromptEnvy" ||
            !link || (upstream && upstream !== parent) || parent.inputs?.some(i => i.link != null))
            throw new Error("Queue to test connected inputs. Preview supports one direct PromptEnvy source with local settings.");
        upstream = parent;
        payload.links[input.name] = link.origin_slot;
    }
    if (upstream) {
        const values = Object.fromEntries(["positive","negative","seed","cleanup","locked","broadcast"]
            .map(key => [key, widget(upstream,key)?.value]));
        const props = upstream.properties;
        payload.upstream = {...values, macros:await macroData(api, values), recipe:props.promptEnvyRecipe || "",
            variables:JSON.stringify({definitions:props.promptEnvyVariables || [],
                family:props.promptEnvyFamily || "", mappings:props.promptEnvyMappings || []})};
    }
    return payload;
}

export async function testCondition(api, node) {
    const payload = await conditionInputs(api, node);
    const response = await api.fetchApi("/promptenvy/condition", {method:"POST",
        headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload)});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Rule test failed");
    return data;
}
