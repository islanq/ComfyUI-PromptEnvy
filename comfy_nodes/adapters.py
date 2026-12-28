"""Immutable branch plans. Only materialize weights when a loader consumes a plan."""
from dataclasses import dataclass, replace
import re

from ..lora.loras import ApplyLoRAs
from ..shared.console_output import caution

TYPE = "PROMPTENVY_ADAPTER"
# LoRA files say nothing about needing a VAE, so go by the name.
STYLE_REFERENCE = re.compile(r"style[ _-]?ref", re.I)


@dataclass(frozen=True, eq=False)
class Adapter:
    model: object
    clip: object = None
    stack: tuple = ()
    positive: str | None = None
    negative: str | None = None
    vae: object = None
    images: tuple = ()
    edit: object = None


def bind(adapter, stack, positive, negative=None, images=()):
    if adapter is None:
        if images:
            raise ValueError("Connect Envy Load Adapter to this prompt and use Envy Adaptation Loader for the condition. A text output cannot carry images.")
        return None
    return replace(adapter, stack=adapter.stack + tuple(stack), positive=positive, negative=negative,
                   images=tuple(images) or adapter.images)


class EnvyLoadAdapter:
    CATEGORY = "PromptEnvy"
    FUNCTION = "load"
    RETURN_TYPES = (TYPE,)
    RETURN_NAMES = ("adapter",)
    DESCRIPTION = ("Supply a base model and optional CLIP. Chaining keeps earlier LoRAs and inherits anything left empty. "
                   "On an Envyous Client, a model or CLIP left empty comes from its Director.")

    @classmethod
    def INPUT_TYPES(cls):
        return {"optional": {"model": ("MODEL",), "clip": ("CLIP",), "adapter": (TYPE,),
                             "vae": ("VAE", {"tooltip": "Connect only with a Krea 2 reference LoRA, such as the style reference LoRA. "
                                                        "Without one, leave this empty."})}}

    def load(self, model=None, clip=None, adapter=None, vae=None):
        if adapter is None:
            if model is None:
                raise ValueError("Connect a model to Envy Load Adapter, or use it on an Envyous Client whose Director has one.")
            return (Adapter(model, clip, vae=vae),)
        return (replace(adapter, model=model if model is not None else adapter.model,
                        clip=clip if clip is not None else adapter.clip,
                        vae=vae if vae is not None else adapter.vae),)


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
            raise ValueError("Connect Envy Load Adapter to this prompt or its broadcasting Director.")
        negative = side == "negative" and adapter.negative is not None
        text = adapter.negative if negative else adapter.positive
        applied = ApplyLoRAs().apply_stack(adapter.model, adapter.stack, adapter.clip, unique_id, display_loras)
        ui = {}
        if isinstance(applied, dict):
            ui = applied["ui"]
            applied = applied["result"]
        model, clip = applied
        condition = None
        if clip is not None and text is not None:
            if adapter.images and adapter.edit:
                from .identity_edit import patch
                from .references import encode_edit
                condition = encode_edit(clip, text, adapter.images, adapter.edit)
                model = patch(model, adapter.edit)
            elif adapter.images and not negative:
                from .references import encode
                condition = encode(clip, text, adapter.images, adapter.vae)
                missing = [name for name, *_ in adapter.stack if STYLE_REFERENCE.search(name)]
                if missing and adapter.vae is None:
                    warning = f"{missing[0]} works best with a VAE. Connect one to Envy Load Adapter's vae input."
                    caution(warning)
                    ui = {**ui, "promptenvy_warnings": [warning]}
            else:
                from nodes import CLIPTextEncode
                condition, = CLIPTextEncode().encode(clip, text)
        result = model, clip, condition
        return {"ui": ui, "result": result} if ui and unique_id is not None else result
