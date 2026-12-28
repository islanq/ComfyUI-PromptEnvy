"""Edit a person or scene from reference images with the Krea 2 Identity Edit LoRAs.

The LoRAs expect each image as clean tokens lined up with the output, plus the same image in the prompt.
ComfyUI adds the tokens. This module sizes the images and sets where and how strongly they are read.
The geometry and fidelity follow comfyui-krea2edit by lbouaraba (Apache-2.0), which the LoRAs were trained to match.
"""
from dataclasses import dataclass, replace
import math

from .adapters import TYPE

MATCH, FREE = "match layout", "restage freely"
NEAR_MATCH = 0.08  # Crop slightly rather than leave a thin empty margin.


@dataclass(frozen=True, eq=False)
class Edit:
    vae: object
    size: tuple
    fidelity: float = 2.0
    scene_fidelity: float = 1.0
    placement: str = MATCH


def fit(image, height, width):
    """Scale a ComfyUI image to the output's pixel density without stretching it."""
    import torch.nn.functional as F
    rows, columns = image.shape[1:3]
    scale = min(height / rows, width / columns)
    if rows * scale >= height * (1 - NEAR_MATCH) and columns * scale >= width * (1 - NEAR_MATCH):
        scale = max(height / rows, width / columns)
        size = height, width
    else:
        size = tuple(min(max(16, int(side * scale) // 16 * 16), max(16, limit // 16 * 16))
                     for side, limit in ((rows, height), (columns, width)))
    crop = [min(side, max(1, round(target / scale))) for side, target in zip((rows, columns), size)]
    top, left = (rows - crop[0]) // 2, (columns - crop[1]) // 2
    pixels = image[:, top:top + crop[0], left:left + crop[1], :3].movedim(-1, 1).float()
    return F.interpolate(pixels, size=size, mode="bicubic", antialias=True).movedim(1, -1).clamp(0, 1)


def _spans(counts, start):
    for count in counts:
        yield start, start + count
        start += count


def patch(model, edit):
    """Line references up with the output and weight how strongly the output reads them."""
    import torch

    def place(args):
        counts = args["transformer_options"].get("reference_image_num_tokens")
        if not counts:
            return args
        ids = args["img_ids"].clone()
        target = ids[:, :ids.shape[1] - sum(counts)]
        height, width = (target[0, :, axis].max() + 1 for axis in (1, 2))
        for number, (start, end) in enumerate(_spans(counts, target.shape[1]), 1):
            reference = ids[:, start:end]
            for axis, side in ((1, height), (2, width)):
                reference[..., axis] += ((side - reference[0, :, axis].max() - 1) / 2).clamp(min=0)
            if number == len(counts) and edit.placement == FREE:
                reference[..., 2] += width - reference[..., 2].min()
        return dict(args, img_ids=ids)

    biases = {}

    def weigh(q, k, v, pe=None, attn_mask=None, extra_options=None):
        counts = extra_options.get("reference_image_num_tokens")
        if not counts:
            return {}
        text, total = extra_options["img_slice"]
        key = text, total, tuple(counts), q.device, q.dtype
        if key not in biases:
            output = slice(text, total - sum(counts))
            bias = torch.zeros(1, 1, total, total, device=q.device, dtype=q.dtype)
            strengths = [edit.scene_fidelity] * (len(counts) - 1) + [edit.fidelity]
            for strength, (start, end) in zip(strengths, _spans(counts, output.stop)):
                bias[:, :, output, start:end] = math.log(max(strength, 1e-4))
            biases.clear()  # The table is large, so keep only the current size.
            biases[key] = bias
        return {"attn_mask": biases[key] if attn_mask is None else attn_mask + biases[key]}

    model = model.clone()
    model.set_model_patch(place, "post_input")
    if (edit.fidelity, edit.scene_fidelity) != (1, 1):
        model.set_model_patch(weigh, "attn1_patch")
    return model


class EnvyIdentityEdit:
    CATEGORY = "PromptEnvy"
    FUNCTION = "edit"
    RETURN_TYPES = (TYPE,)
    RETURN_NAMES = ("adapter",)
    DESCRIPTION = ("Edit the image connected to PromptEnvy with a Krea 2 Identity Edit LoRA. Place this between PromptEnvy and "
                   "Envy Adaptation Loader, and write the change you want as the prompt.")

    @classmethod
    def INPUT_TYPES(cls):
        strength = {"min": 0.0, "max": 20.0, "step": 0.1}
        return {"required": {
            "adapter": (TYPE,),
            "vae": ("VAE",),
            "latent": ("LATENT", {"tooltip": "Connect the same empty latent as the sampler, so the image is fitted to the output size."}),
            "fidelity": ("FLOAT", {"default": 2.0, **strength, "tooltip": "How closely to follow the person, or the only image. "
                                   "Try 2 for Identity Edit and 4 for General Edit. High values resist changes."}),
            "scene_fidelity": ("FLOAT", {"default": 1.0, **strength, "tooltip": "The same for the scene when two images are connected."}),
            "placement": ([MATCH, FREE], {"tooltip": "Match layout keeps the person where they are. Restage freely lets the pose and position "
                                          "change, and suits placing a person into a scene."}),
        }}

    def edit(self, adapter, vae, latent, fidelity=2.0, scene_fidelity=1.0, placement=MATCH):
        if adapter is None:
            raise ValueError("Connect the adapter output of PromptEnvy, with Envy Load Adapter before it.")
        scale = latent.get("downscale_ratio_spacial") or 8
        size = tuple(side * scale for side in latent["samples"].shape[-2:])
        return (replace(adapter, edit=Edit(vae, size, fidelity, scene_fidelity, placement)),)
