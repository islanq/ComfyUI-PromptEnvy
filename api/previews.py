"""What the editor shows before anything is queued."""
import json

from ..comfy_nodes import conditions
from ..comfy_nodes.director import resolve_variables
from ..comfy_nodes.prompt_node import PromptEnvy


def preview(data):
    if not isinstance(data, dict) or not all(isinstance(data.get(k), str)
                                             for k in ("positive", "negative")):
        raise ValueError("Expected positive and negative text")
    seed = data.get("seed")
    if type(seed) is not int or not 0 <= seed < 2**53:
        raise ValueError("Invalid seed")
    if type(data.get("cleanup")) is not bool:
        raise ValueError("Invalid cleanup setting")
    trace = {"positive": [], "negative": []} if data.get("dryRun") else None
    pos, neg, *_, metadata = PromptEnvy().generate(data["positive"], data["negative"], seed,
                                       data["cleanup"], False, macros=data.get("macros", "{}"),
                                       recipe=data.get("recipe", ""), trace=trace, broadcast=True,
                                       variables=json.dumps(data.get("variables", [])))
    result = {"positive": pos, "negative": neg, **({"trace": trace} if trace else {})}
    if data.get("includePicks"):
        info = json.loads(metadata)
        result["picks"] = info["picks"]
        if info.get("api_sources"):
            result["api_sources"] = info["api_sources"]
    return result


def test_condition(data):
    if not isinstance(data, dict) or not isinstance(data.get("rule"), dict):
        raise ValueError("Expected a condition")
    rule = data["rule"].copy()
    if "upstream" in data:
        source = data["upstream"]
        if not isinstance(source, dict) or type(source.get("locked")) is not bool:
            raise ValueError("Invalid upstream prompt")
        if type(source.get("seed")) is not int or not 0 <= source["seed"] < 2**53:
            raise ValueError("Invalid seed")
        if source["locked"] and source.get("broadcast"):
            source = dict(source, variables=json.dumps(resolve_variables(source["variables"], source["seed"])))
        outputs = PromptEnvy().generate(**{key: source[key] for key in (
            "positive", "negative", "seed", "cleanup", "locked", "macros", "recipe", "broadcast", "variables")})
        for key, slot in data.get("links", {}).items():
            if key not in ("metadata", "lora_stack", "text") or slot not in (0, 1, 2, 3, 4, 5):
                raise ValueError("Invalid condition link")
            rule[key] = outputs[slot]
    return conditions.evaluate(**rule)
