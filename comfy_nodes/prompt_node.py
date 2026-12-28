"""The PromptEnvy node, which turns the two templates into finished prompts."""
import json
import re
import uuid

from . import adapters
from ..lora import loras
from ..prompts import recipes
from ..shared import script_settings
from .director import map_loras, mapping_table, resolve_variables
from ..prompts.engine import WILDCARDS, resolve
from .inputs import merge
from ..prompts.snippets import decode, expand
from ..prompts.wildcard_readers import wildcard_signature


class PromptEnvy:
    CATEGORY = "PromptEnvy"
    FUNCTION = "generate"
    RETURN_TYPES = ("STRING", "STRING", "STRING", "LORA_STACK", "STRING", "STRING", adapters.TYPE, "ENVY_INFO")
    RETURN_NAMES = ("positive", "negative", "metadata", "lora_stack", "positive_clean", "negative_clean", "adapter", "info")

    @classmethod
    def INPUT_TYPES(cls):
        def editor(default=""):
            return ("STRING", {"multiline": True, "dynamicPrompts": False, "default": default})

        return {
            "required": {
                "positive": editor("a {red|blue} bicycle, __lighting__"),
                "negative": editor(),
                "seed": ("INT", {"default": 0, "min": 0, "max": 2**53 - 1,
                                 "control_after_generate": True,
                                 "tooltip": "Repeat prompt choices with a fixed seed, or change it for a new variation."}),
                "cleanup": ("BOOLEAN", {"default": False}),
                "locked": ("BOOLEAN", {"default": False, "tooltip": "Use the current text literally. Restore templates in Resolve / Preview to recover the original prompts."}),
            },
            "hidden": {"api_snapshot": "ENVY_API_SNAPSHOT", "unique_id": "UNIQUE_ID", "script_scope": "ENVY_SCRIPT_SCOPE"},
            "optional": {
                "input_1": ("STRING", {"forceInput": True}),
                "caption": ("STRING", {"forceInput": True}),
                "inputs": ("PROMPTENVY_INPUTS",),
                "recipe": ("PROMPTENVY_RECIPE",),
                "broadcast": ("BOOLEAN", {"default": False, "tooltip": "Share the seed, variables and base adapter with Envyous Clients using this Director name."}),
                "director": ("STRING", {"default": "Main", "tooltip": "Enter the same name on each client. Enable only one broadcaster per name."}),
                "macros": ("PROMPTENVY_LIBRARY", {"tooltip": "Save or insert reusable text and macros for either prompt."}),
                "variables": ("PROMPTENVY_VARIABLES",),
                "adapter": (adapters.TYPE,),
                "seed_source": ("PROMPTENVY_SEED_SOURCE",),
                "image": ("IMAGE", {"tooltip": "Krea 2 reference for the positive prompt. Needs the adapter route. Refer to it as Picture 1."}),
                "image_2": ("IMAGE", {"tooltip": "A second Krea 2 reference. Refer to it as Picture 2, or Picture 1 when used alone."}),
            },
        }

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        # Wildcard files can change independently of the graph.
        if kwargs["locked"]:
            return True
        # Recompute native TextGen calls and their consumers on each queue.
        for key in ("positive", "negative", "macros", "variables"):
            text = kwargs.get(key)
            if isinstance(text, str) and re.search(r"\blocal\.textGen\s*\(", text):
                return float("nan")
        return wildcard_signature(WILDCARDS)

    @script_settings.scoped
    def generate(self, positive, negative, seed, cleanup, locked, input_1="", caption="", inputs=(), unique_id=None, macros="{}", recipe="", trace=None, director="Main", broadcast=False, variables="[]", adapter=None, seed_source="", api_snapshot=None, image=None, image_2=None):
        direct = {"input_1": input_1, "caption": caption}
        pos, neg = positive, negative
        sources = json.loads(api_snapshot) if locked and api_snapshot else []
        picks = {"positive": [], "negative": []}
        state = {}
        # Locked prompts bypass expansion, but queued Director values can still drive switches.
        if locked and broadcast and variables:
            captured = json.loads(variables)
            if isinstance(captured, dict) and "values" in captured:
                state = captured
        if not locked:
            if broadcast and variables:
                state = json.loads(variables)
                if not isinstance(state, dict) or "values" not in state:
                    state = resolve_variables(state, seed)
                values = state["values"]
                if any(binding.name in values for binding in inputs):
                    raise ValueError("Named inputs and variables must have distinct names")
                direct.update(values)
            definitions = decode(macros)
            pos, pos_vars = merge(expand(positive, definitions), "positive", inputs, direct)
            neg, neg_vars = merge(expand(negative, definitions), "negative", inputs, direct)
            pos = resolve(pos, seed, pos_vars, cleanup and not recipe, picks=picks["positive"], sources=sources)
            positive_count = len(sources)
            neg = resolve(neg, seed + 2**53, neg_vars, cleanup and not recipe, picks=picks["negative"], sources=sources)
            for index, source in enumerate(sources):
                source["side"] = "positive" if index < positive_count else "negative"
            if broadcast:
                table = mapping_table(state)
                pos = map_loras(pos, table, state.get("family", ""))
                neg = map_loras(neg, table, state.get("family", ""))
            if cleanup and recipe:
                plan = recipes.parse(recipe)
                pos = recipes.run(pos, plan["positive"], trace["positive"] if trace else None)
                neg = recipes.run(neg, plan["negative"], trace["negative"] if trace else None)
        metadata = json.dumps({
            "seed": seed, "locked": locked, "cleanup": cleanup,
            "recipe": recipe, "picks": picks, "variables": state.get("values", {}),
            "family": state.get("family", ""),
            "templates": {"positive": positive, "negative": negative},
            "positive": pos, "negative": neg,
        }, ensure_ascii=False)
        stack, positive_clean, negative_clean = loras.extract(pos, neg)
        images = [picture for picture in (image, image_2) if picture is not None]
        plan = adapters.bind(adapter, stack, positive_clean, negative_clean, images)
        extra = {"api_sources": sources} if sources else {}
        if plan is not None and adapter.stack:
            extra["adapter_loras"] = plan.stack
        info = json.dumps({**json.loads(metadata), **extra}, ensure_ascii=False) if extra else metadata
        result = (pos, neg, metadata, stack, positive_clean, negative_clean, plan, info)
        if unique_id is not None:
            return {"ui": {"promptenvy": [metadata], "promptenvy_picks": [picks], "promptenvy_run": [uuid.uuid4().hex]}, "result": result}
        return result


class SeedPreview(PromptEnvy):
    """Transient output for a preview queue containing only prompt dependencies."""
    CATEGORY = "_promptenvy"
    OUTPUT_NODE = True
    RETURN_TYPES = ()
    RETURN_NAMES = ()
    FUNCTION = "preview_branch"

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        return float("nan")

    def preview_branch(self, **kwargs):
        kwargs.pop("unique_id", None)
        pos, neg, *_, metadata = self.generate(**kwargs)
        return {"ui": {"envy_preview": [metadata]}, "result": ()}
