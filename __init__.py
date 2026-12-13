import json

from .engine import WILDCARDS, resolve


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
            },
        }

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        # Wildcard files can change independently of the graph.
        if kwargs["locked"]:
            return True
        return sorted((str(path), path.stat().st_mtime_ns, path.stat().st_size)
                      for path in WILDCARDS.rglob("*.txt") if path.is_file())

    def generate(self, positive, negative, seed, cleanup, locked, input_1="", caption=""):
        inputs = {"input_1": input_1, "caption": caption}
        pos, neg = positive, negative
        if not locked:
            pos = resolve(positive, seed, inputs, cleanup)
            neg = resolve(negative, seed + 2**53, inputs, cleanup)
        metadata = json.dumps({
            "seed": seed, "locked": locked, "cleanup": cleanup,
            "templates": {"positive": positive, "negative": negative},
            "positive": pos, "negative": neg,
        }, ensure_ascii=False)
        return pos, neg, metadata


NODE_CLASS_MAPPINGS = {"PromptEnvy": PromptEnvy}
NODE_DISPLAY_NAME_MAPPINGS = {"PromptEnvy": "PromptEnvy"}
