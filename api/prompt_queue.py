"""Prepare each workflow as it is queued: seeds, locked API results and Director values."""
import json
import time

from ..shared import script_settings
from ..comfy_nodes.director import prepare


def bind_locked_sources(data):
    """Include matching locked records in the cache key without another lookup."""
    workflow = (data.get("extra_data") or {}).get("extra_pnginfo") or {}
    graph = workflow.get("workflow") or {}
    nodes = graph.get("nodes") if isinstance(graph, dict) else None
    props = {str(n.get("id")): n.get("properties") for n in nodes or []
             if isinstance(n, dict) and n.get("type") == "PromptEnvy"}
    for key, entry in data["prompt"].items():
        if not isinstance(entry, dict) or entry.get("class_type") != "PromptEnvy":
            continue
        fields = entry.get("inputs", {})
        fields.pop("api_snapshot", None)
        saved = props.get(str(key))
        if not fields.get("locked") or not isinstance(saved, dict):
            continue
        baseline = saved.get("promptEnvyLockedText")
        records = saved.get("promptEnvyApiSources")
        if not isinstance(baseline, dict) or not isinstance(records, list):
            continue
        matches = [r for r in records if isinstance(r, dict) and isinstance(r.get("image"), dict)
                   and r.get("side") in ("positive", "negative")
                   and baseline.get(r["side"]) == fields.get(r["side"])]
        if matches:
            fields["api_snapshot"] = json.dumps(matches, ensure_ascii=False)


def prepare_queue(data, send):
    script_settings.bind_queue(data)
    # Broadcast-only sources may have no executable output dependencies. Forward
    # the exact queue draw even when the executor never calls EnvySeed.emit.
    prompt = data.get("prompt")
    client = data.get("client_id")
    if not isinstance(prompt, dict):
        return prepare(data)
    bind_locked_sources(data)
    random_ids = [key for key, node in prompt.items() if isinstance(node, dict)
                  and node.get("class_type") == "EnvySeed" and node.get("inputs", {}).get("seed") == -1]
    stamp = time.time_ns() // 1000
    for key, node in prompt.items():
        if isinstance(node, dict) and node.get("class_type") == "EnvySeed":
            node.pop("envy_draw_time", None)
    for key in random_ids:
        prompt[key]["envy_draw_time"] = stamp
    result = prepare(data)
    if random_ids and isinstance(client, str) and client:
        draws = [{"id": str(key), "seed": prompt[key]["inputs"]["seed"],
                  "identity": prompt[key]["inputs"].get("identity")} for key in random_ids]
        send("promptenvy-seeds", {"draws": draws, "stamp": stamp}, client)
    return result
