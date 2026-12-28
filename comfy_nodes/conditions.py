"""Deterministic branch signals and typed lazy switches for ComfyUI."""
import json
import re

from ..prompts.engine import LIMIT
from ..lora.loras import extract

SOURCES = ["text", "active LoRA", "variable", "positive wildcard", "negative wildcard",
           "model family", "CLIP-L tokens", "history matches"]
OPERATORS = ["whole phrase", "contains", "equals", "present", "at least", "at most"]


def matches(values, operator, query):
    query = query.strip().casefold()
    if operator == "present":
        return any(value.strip() for value in values)
    if not query:
        raise ValueError("Enter a comparison value or choose present")
    if operator in ("at least", "at most"):
        if not re.fullmatch(r"-?[0-9]{1,16}", query):
            raise ValueError("Enter a whole number for the threshold")
        numbers = []
        for value in values:
            if not re.fullmatch(r"-?[0-9]{1,16}", value.strip()):
                raise ValueError("Numeric comparisons require whole numbers")
            numbers.append(int(value))
        return any(n >= int(query) if operator == "at least" else n <= int(query) for n in numbers)
    if operator == "equals":
        return any(value.strip().casefold() == query for value in values)
    if operator == "contains":
        return any(query in value.casefold() for value in values)
    if operator == "whole phrase":
        pattern = re.compile(r"(?<!\w)" + re.escape(query) + r"(?!\w)")
        return any(pattern.search(value.casefold()) for value in values)
    raise ValueError("Unknown comparison")


def evaluate(source, operator, query, key, invert, true_index, false_index,
             text="", metadata="", lora_stack=None, history_count=""):
    if (source not in SOURCES or operator not in OPERATORS or type(invert) is not bool
            or not isinstance(text, str) or len(text) > LIMIT
            or any(not isinstance(s, str) or len(s) > 1024 for s in (key, query))
            or any(type(i) is not int or not 0 <= i <= 65535 for i in (true_index, false_index))):
        raise ValueError("Invalid condition settings")
    key = key.strip()
    if source == "history matches":
        if not isinstance(history_count, str) or not re.fullmatch(r"[0-9]{1,16}", history_count):
            raise ValueError("Expected a queued history count")
        if operator not in ("equals", "at least", "at most"):
            raise ValueError("Use equals, at least or at most for history matches")
        values = [history_count]
    elif source in ("text", "CLIP-L tokens"):
        clean = extract(text, "")[1]
        if source == "CLIP-L tokens":
            from ..prompts.counter import counts
            values = [str(counts([clean])[0]["tokens"])]
        else:
            values = [clean]
    elif source == "active LoRA":
        stack = extract(text, "")[0] if lora_stack is None else lora_stack
        values = [path.replace("\\", "/") for path, model, clip in stack if model or clip]
        query = query.replace("\\", "/")
    else:
        if not isinstance(metadata, str) or not metadata:
            raise ValueError("Connect the PromptEnvy metadata output")
        data = json.loads(metadata)
        if not isinstance(data, dict):
            raise ValueError("Expected PromptEnvy metadata")
        if source == "variable":
            variables = data.get("variables", {})
            if not isinstance(variables, dict) or key not in variables:
                raise ValueError("Unknown Director variable. Enter its exact name in key.")
            values = [variables[key]]
        elif source == "model family":
            values = [data.get("family", "")]
        else:
            side = source.split()[0]
            picks = data.get("picks")
            if not isinstance(picks, dict) or not isinstance(picks.get(side), list):
                raise ValueError("Missing wildcard picks in metadata")
            values = [value for name, value in picks[side] if not key or name == key]
    if not all(isinstance(v, str) for v in values):
        raise ValueError("Invalid condition values")
    matched = matches(values, operator, query) != invert
    index = true_index if matched else false_index
    label = f"{'True' if matched else 'False'} · Index {index} · {source}"
    if source in ("CLIP-L tokens", "history matches"):
        label += " " + values[0]
    return matched, index, label


class Condition:
    CATEGORY = "PromptEnvy"
    FUNCTION = "check"
    RETURN_TYPES = ("BOOLEAN", "INT", "STRING")
    RETURN_NAMES = ("matched", "index", "branch")

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "source": (SOURCES,), "operator": (OPERATORS,),
            "query": ("STRING", {"default": "portrait", "dynamicPrompts": False}),
            "key": ("STRING", {"default": "", "tooltip": "Variable name or optional wildcard list name."}),
            "invert": ("BOOLEAN", {"default": False}),
            "true_index": ("INT", {"default": 1, "min": 0, "max": 65535}),
            "false_index": ("INT", {"default": 0, "min": 0, "max": 65535}),
            "text": ("STRING", {"default": "", "multiline": True, "dynamicPrompts": False}),
        }, "optional": {"metadata": ("STRING", {"forceInput": True}), "lora_stack": ("LORA_STACK",),
                        "history_count": ("PROMPTENVY_HISTORY_COUNT",)}}

    def check(self, **kwargs):
        result = evaluate(**kwargs)
        return {"ui": {"promptenvy_branch": [result[2]]}, "result": result}


class LazySwitch:
    CATEGORY = "PromptEnvy/Switches"
    FUNCTION = "select"
    RETURN_NAMES = ("selected",)

    @classmethod
    def INPUT_TYPES(cls):
        kind = cls.RETURN_TYPES[0]
        return {"required": {
            "matched": ("BOOLEAN", {"forceInput": True}),
            "if_true": (kind, {"lazy": True, "forceInput": True}),
            "if_false": (kind, {"lazy": True, "forceInput": True}),
        }}

    def check_lazy_status(self, matched, if_true=None, if_false=None):
        if matched:
            return ["if_true"] if if_true is None else []
        return ["if_false"] if if_false is None else []

    def select(self, matched, if_true=None, if_false=None):
        return (if_true if matched else if_false,)


def register(classes, labels):
    classes["PromptEnvyCondition"] = Condition
    labels["PromptEnvyCondition"] = "PromptEnvy Condition"
    for kind in ("IMAGE", "LATENT", "CONDITIONING", "MODEL", "CLIP", "STRING", "LORA_STACK"):
        name = "PromptEnvySwitch" + kind
        classes[name] = type(name, (LazySwitch,), {"RETURN_TYPES": (kind,)})
        labels[name] = "PromptEnvy Switch · " + kind
