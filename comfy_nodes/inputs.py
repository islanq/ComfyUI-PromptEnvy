"""Immutable input chains can be reused by multiple PromptEnvy nodes."""
import re
from typing import NamedTuple

from ..prompts.engine import LIMIT, clean


class Binding(NamedTuple):
    name: str
    text: str
    mode: str
    target: str


class PromptEnvyInput:
    CATEGORY = "PromptEnvy"
    FUNCTION = "bind"
    RETURN_TYPES = ("PROMPTENVY_INPUTS",)
    RETURN_NAMES = ("inputs",)

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "name": ("STRING", {"default": "subject"}),
                "text": ("STRING", {"forceInput": True}),
                "mode": (["replace", "prepend", "append"],),
                "target": (["positive", "negative", "both"],),
                "cleanup": ("BOOLEAN", {"default": False}),
            },
            "optional": {"inputs": ("PROMPTENVY_INPUTS",)},
        }

    def bind(self, name, text, mode, target, cleanup, inputs=()):
        name = name.strip()
        if not re.fullmatch(r"[A-Za-z_]\w*", name):
            raise ValueError("Use an input name such as subject_2")
        if name in {"input_1", "caption"} or any(item.name == name for item in inputs):
            raise ValueError(f"Duplicate or reserved input name: {name}")
        if len(text) > LIMIT:
            raise ValueError("Named input too long")
        return (inputs + (Binding(name, clean(text) if cleanup else text, mode, target),),)


def merge(template, target, bindings, direct):
    variables = direct.copy()
    before, after = [], []
    size = len(template)
    for item in bindings:
        if item.target not in (target, "both"):
            continue
        if item.mode == "replace":
            variables[item.name] = item.text
        elif item.text:
            size += len(item.text) + 2
            if size > LIMIT:
                raise ValueError("Combined prompt too long")
            (before if item.mode == "prepend" else after).append(item.text)
    return ", ".join(filter(None, [*before, template, *after])), variables
