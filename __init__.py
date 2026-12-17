import json

from .engine import WILDCARDS, resolve
from .inputs import PromptEnvyInput, merge


class PromptEnvy:
    CATEGORY = "PromptEnvy"
    FUNCTION = "generate"
    RETURN_TYPES = ("STRING", "STRING", "STRING")
    RETURN_NAMES = ("positive", "negative", "metadata")

    @classmethod
    def INPUT_TYPES(cls):
        def editor(default=""):
            return ("STRING", {"multiline": True, "dynamicPrompts": False, "default": default})

        return {
            "required": {
                "positive": editor("a {red|blue} bicycle, __lighting__"),
                "negative": editor(),
                "seed": ("INT", {"default": 0, "min": 0, "max": 2**53 - 1,
                                 "control_after_generate": True}),
                "cleanup": ("BOOLEAN", {"default": False}),
                "locked": ("BOOLEAN", {"default": False}),
            },
            "optional": {
                "input_1": ("STRING", {"forceInput": True}),
                "caption": ("STRING", {"forceInput": True}),
                "inputs": ("PROMPTENVY_INPUTS",),
            },
        }

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        # Wildcard files can change independently of the graph.
        if kwargs["locked"]:
            return True
        return sorted((str(path), path.stat().st_mtime_ns, path.stat().st_size)
                      for path in WILDCARDS.rglob("*.txt") if path.is_file())

    def generate(self, positive, negative, seed, cleanup, locked, input_1="", caption="", inputs=()):
        direct = {"input_1": input_1, "caption": caption}
        pos, neg = positive, negative
        if not locked:
            pos, pos_vars = merge(positive, "positive", inputs, direct)
            neg, neg_vars = merge(negative, "negative", inputs, direct)
            pos = resolve(pos, seed, pos_vars, cleanup)
            neg = resolve(neg, seed + 2**53, neg_vars, cleanup)
        metadata = json.dumps({
            "seed": seed, "locked": locked, "cleanup": cleanup,
            "templates": {"positive": positive, "negative": negative},
            "positive": pos, "negative": neg,
        }, ensure_ascii=False)
        return pos, neg, metadata


NODE_CLASS_MAPPINGS = {"PromptEnvy": PromptEnvy, "PromptEnvyInput": PromptEnvyInput}
NODE_DISPLAY_NAME_MAPPINGS = {"PromptEnvy": "PromptEnvy", "PromptEnvyInput": "PromptEnvy Input"}
