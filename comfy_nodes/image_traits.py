"""Turn a reference image into named inputs, such as {{style}} and {{people}}, for PromptEnvy."""
import base64
from io import BytesIO
import re

from .inputs import Binding

CONNECTED = "Connected CLIP"
MAX_EDGE = 1024
TRAITS = {
    "people": (True, "how many people are visible, such as two people. Write no people if there are none"),
    "subject": (False, "the main subject and what it is doing"),
    "style": (True, "the medium, technique and rendering style. Do not mention what is depicted"),
    "theme": (True, "the genre, theme and mood in a few words"),
    "setting": (False, "the place, time and surroundings. Do not mention people"),
    "lighting": (False, "the light sources, direction and quality"),
    "colors": (False, "the main colors and overall palette"),
    "composition": (False, "the framing, camera angle and depth of field"),
}


def _vision_encoders():
    """Installed ComfyUI encoders that can see images, using the same check as Zen."""
    from pathlib import Path
    from ..ai.comfy_ai import discover
    from ..ai.vision import encoder_abilities
    try:
        paths = discover()["paths"]
    except (ImportError, ValueError):
        return []
    return [name for name, path in paths.items() if path and encoder_abilities(Path(path))["vision"] == "ready"]


def _messages(names):
    lines = "\n".join(f"{name}: {TRAITS[name][1]}" for name in names)
    # Some encoders ignore the system message, so the request carries every instruction.
    return [dict(role="system", content="You describe reference images for image generation prompts."),
            dict(role="user", content="Describe the attached image. Reply with exactly these labels, one per line, "
                 "each followed by a colon and a short comma-separated phrase. Describe only what is visible. "
                 f"Add no other text.\n\n{lines}")]


def parse(reply, names):
    """Read each labeled trait, tolerating bullets, bold labels, JSON and wrapped lines."""
    labels = list(re.finditer(rf"^\W*({'|'.join(names)})\b[*_\"'` ]*:", reply, re.I | re.M))
    ends = [label.start() for label in labels[1:]] + [len(reply)]
    found = {}
    for label, end in zip(labels, ends):
        # The prompt expands inserted text, so remove characters that would act as template syntax.
        value = re.sub(r"[{}<>|*`\"]|_{2,}", " ", reply[label.end():end])
        value = " ".join(value.split()).strip(" ,.;")
        if value:
            found.setdefault(label[1].lower(), value)
    missing = [name for name in names if name not in found]
    if missing:
        raise ValueError(f"The model did not describe {', '.join(missing)}. Queue again with fewer traits or another vision model.")
    return found


def _picture(image):
    """The first image of a ComfyUI batch, reduced for the vision model."""
    import numpy as np
    from PIL import Image
    pixels = (image[0].cpu().numpy()[..., :3] * 255).clip(0, 255).astype(np.uint8)
    picture = Image.fromarray(pixels)
    picture.thumbnail((MAX_EDGE, MAX_EDGE))
    return picture


class EnvyImageTraits:
    CATEGORY = "PromptEnvy"
    FUNCTION = "describe"
    RETURN_TYPES = ("PROMPTENVY_INPUTS", "STRING")
    RETURN_NAMES = ("inputs", "text")
    DESCRIPTION = ("Describe a reference image, then use the selected traits in PromptEnvy as {{people}}, {{style}} and so on. "
                   "The image is read again only when it or these settings change.")

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "image": ("IMAGE", {"tooltip": "Only the first image of a batch is used."}),
                "model": ([CONNECTED, *_vision_encoders()], {
                    "tooltip": "Use the connected CLIP, or load an installed text encoder that can see images."}),
                **{name: ("BOOLEAN", {"default": default, "tooltip": "Insert with {{" + name + "}}."})
                   for name, (default, _) in TRAITS.items()},
            },
            "optional": {
                "clip": ("CLIP", {"tooltip": "For Krea 2, connect the CLIP your workflow already loads. Used only when model is Connected CLIP."}),
                "inputs": ("PROMPTENVY_INPUTS",),
            },
        }

    def describe(self, image, model, clip=None, inputs=(), **selected):
        names = [name for name in TRAITS if selected.get(name)]
        if not names:
            raise ValueError("Turn on at least one image trait.")
        duplicates = [item.name for item in inputs if item.name in names]
        if duplicates:
            raise ValueError(f"Duplicate input name: {', '.join(duplicates)}. Turn the trait off in one of the connected nodes.")
        if model == CONNECTED and clip is None:
            raise ValueError("Connect a CLIP that can see images, or choose a model.")

        from ..ai import comfy_ai
        picture, messages = _picture(image), _messages(names)
        options = comfy_ai.sampling({"sampling": {"do_sample": False}})
        if model == CONNECTED:
            import numpy as np
            import torch
            pixels = torch.from_numpy(np.array(picture)).float().div_(255).unsqueeze(0)
            reply, _ = comfy_ai._generate(clip, {}, messages, options, images=[pixels])
        else:
            types = comfy_ai.discover()["encoder_types"]
            stream = BytesIO()
            picture.save(stream, format="PNG")
            data = dict(model=model, encoder_type="krea2" if "krea2" in types else types[0],
                        images=[base64.b64encode(stream.getvalue()).decode("ascii")], image_edge=MAX_EDGE)
            reply, _ = comfy_ai.infer(data, messages, options, queued=True)
        found = parse(reply, names)
        bindings = tuple(Binding(name, found[name], "replace", "both") for name in names)
        return inputs + bindings, "\n".join(f"{name}: {found[name]}" for name in names)
