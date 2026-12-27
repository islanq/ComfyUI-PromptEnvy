"""Encode a prompt together with reference images for Krea 2.

Krea 2's text encoder is a vision model, so it can read images placed in the prompt. Reference LoRAs
trained with ai-toolkit also expect each image as a clean latent, which ComfyUI adds to the model input.
"""
import math

VISION_EDGE = 768  # Longest side when the encoder is the only path for the image.
TRAINED_VISION_PIXELS = 384 * 384  # Sizes the reference LoRAs were trained with.
TRAINED_LATENT_PIXELS = 1024 * 1024


def _resize(image, scale, step=1):
    """Shrink a ComfyUI image, never enlarging it, with sides in multiples of step."""
    import comfy.utils
    height, width = image.shape[1:3]
    scale = min(1, scale)
    size = [max(round(side * scale / step) * step, step) for side in (width, height)]
    if size == [width, height]:
        return image
    return comfy.utils.common_upscale(image.movedim(-1, 1), *size, "area", "disabled").movedim(1, -1)


def _fit(image, pixels, step=1):
    return _resize(image, math.sqrt(pixels / (image.shape[1] * image.shape[2])), step)


def _check(clip, vae):
    try:
        from comfy.ldm.krea2.model import SingleStreamDiT
        from comfy.text_encoders.krea2 import KREA2_TEMPLATE, Krea2Tokenizer
    except ImportError as exc:
        raise ValueError("Update ComfyUI to use reference images with Krea 2.") from exc
    if not isinstance(getattr(clip, "tokenizer", None), Krea2Tokenizer):
        raise ValueError("Reference images need a Krea 2 CLIP. Load a Qwen3-VL 4B encoder that includes vision with type krea2.")
    if vae is not None and "default_ref_method" not in SingleStreamDiT.__init__.__code__.co_varnames:
        raise ValueError("Update ComfyUI to use reference LoRAs with Krea 2, or disconnect the VAE from EnvyLoad Adapter.")
    return KREA2_TEMPLATE


def encode(clip, text, images, vae=None):
    template = _check(clip, vae)
    images = [image[:1, :, :, :3] for image in images]
    if vae is None:
        seen = [_resize(image, VISION_EDGE / max(image.shape[1:3])) for image in images]
    else:
        seen = [_fit(image, TRAINED_VISION_PIXELS) for image in images]
    pictures = "".join(f"Picture {number}: <|vision_start|><|image_pad|><|vision_end|>" for number in range(1, len(images) + 1))
    condition = clip.encode_from_tokens_scheduled(clip.tokenize(pictures + text, images=seen, llama_template=template))
    if vae is None:
        return condition
    from node_helpers import conditioning_set_values
    latents = [vae.encode(_fit(image, TRAINED_LATENT_PIXELS, 16)) for image in images]
    # Krea 2 ignores reference latents unless a method is named. This is the one the LoRAs were trained with.
    return conditioning_set_values(condition, {"reference_latents": latents, "reference_latents_method": "index_timestep_zero"})
