"""Immutable branch plans. Only materialize weights when a loader consumes a plan."""
from dataclasses import dataclass, replace

from .loras import ApplyLoRAs

TYPE = "PROMPTENVY_ADAPTER"


@dataclass(frozen=True, eq=False)
class Adapter:
    model: object
    clip: object = None
    stack: tuple = ()
    positive: str | None = None
    negative: str | None = None


def bind(adapter, stack, positive, negative=None):
    if adapter is None:
        return None
    return replace(adapter, stack=adapter.stack + tuple(stack), positive=positive, negative=negative)


class EnvyLoadAdapter:
    CATEGORY = "PromptEnvy"
    FUNCTION = "load"
    RETURN_TYPES = (TYPE,)
    RETURN_NAMES = ("adapter",)
    DESCRIPTION = "Supply a base model and optional CLIP. Chaining keeps earlier LoRAs and inherits CLIP unless replaced."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"model": ("MODEL",)},
                "optional": {"clip": ("CLIP",), "adapter": (TYPE,)}}

    def load(self, model, clip=None, adapter=None):
        if adapter is None:
            return (Adapter(model, clip),)
        return (replace(adapter, model=model, clip=clip if clip is not None else adapter.clip),)


class EnvyAdaptationLoader:
    CATEGORY = "PromptEnvy"
    FUNCTION = "unpack"
    RETURN_TYPES = ("MODEL", "CLIP", "CONDITIONING")
    RETURN_NAMES = ("model", "clip", "condition")
    DESCRIPTION = "Apply the branch LoRAs and encode clean text. Clients always use their single prompt."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"adapter": (TYPE,)},
                "optional": {"side": (["positive", "negative"],), "display_loras": ("PROMPTENVY_LOG_LORAS",)},
                "hidden": {"unique_id": "UNIQUE_ID"}}

    def unpack(self, adapter, side="positive", unique_id=None, display_loras=False):
        if adapter is None:
            raise ValueError("Connect EnvyLoad Adapter to this prompt or its broadcasting Director.")
        text = adapter.negative if side == "negative" and adapter.negative is not None else adapter.positive
        applied = ApplyLoRAs().apply_stack(adapter.model, adapter.stack, adapter.clip, unique_id, display_loras)
        ui = {}
        if isinstance(applied, dict):
            ui = applied["ui"]
            applied = applied["result"]
        model, clip = applied
        condition = None
        if clip is not None and text is not None:
            from nodes import CLIPTextEncode
            condition, = CLIPTextEncode().encode(clip, text)
        result = model, clip, condition
        return {"ui": ui, "result": result} if ui else result
