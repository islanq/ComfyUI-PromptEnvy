"""Save the connected run's metadata without changing other output nodes."""
import json


def parse_record(metadata):
    try:
        record = json.loads(metadata)
    except (ValueError, TypeError):
        raise ValueError("Connect the matching PromptEnvy metadata output") from None
    if not isinstance(record, dict) or not (
        isinstance(record.get("tiles"), list) or
        all(key in record for key in ("templates", "positive", "negative", "seed"))
    ):
        raise ValueError("Expected PromptEnvy run or grid metadata")
    return record


class SaveImage:
    CATEGORY = "PromptEnvy"
    FUNCTION = "save"
    OUTPUT_NODE = True
    RETURN_TYPES = ()

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "images": ("IMAGE",),
                "metadata": ("STRING", {"forceInput": True}),
                "filename_prefix": ("STRING", {"default": "PromptEnvy"}),
            },
            "optional": {"sampler_seed": ("INT", {"forceInput": True})},
            "hidden": {"prompt": "PROMPT", "extra_pnginfo": "EXTRA_PNGINFO"},
        }

    def save(self, images, metadata, filename_prefix, sampler_seed=None,
             prompt=None, extra_pnginfo=None):
        from nodes import SaveImage as ComfySaveImage

        record = parse_record(metadata)
        if sampler_seed is not None:
            record["sampler_seed"] = sampler_seed
        info = dict(extra_pnginfo or {})
        info["promptenvy"] = record
        saved = ComfySaveImage().save_images(images, filename_prefix, prompt, info)
        return {"ui": saved["ui"]}
