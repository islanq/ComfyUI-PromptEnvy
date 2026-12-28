"""Turn a reference image into named inputs, such as {{style}} and {{people}}, for PromptEnvy."""
import base64
from io import BytesIO
import re

from .inputs import Binding

CONNECTED = "Connected CLIP"
MAX_EDGE = 1024
TRAITS = {
    "people": (True, "how many people or human-like characters are visible, drawn or real. Write no people if there are none"),
    "subject": (False, "the main subject and its action"),
    "style": (True, "art medium and rendering style, without naming what is depicted"),
    "theme": (True, "genre and mood in a few words"),
    "setting": (False, "place, time and surroundings, without people"),
    "lighting": (False, "light sources, direction and quality"),
    "colors": (False, "main colors and palette"),
    "composition": (False, "framing, camera angle and depth of field"),
}

OTHER_LABEL = re.compile(r"\n\W*[a-z][\w /-]{0,30}[*_\"'` ]*:(?=\s|$)", re.I)
NOBODY = re.compile(r"(0|zero|none|nobody|no one|no people)\b", re.I)
ONE = re.compile(r"(1|one)(?=,|$)", re.I)
SEVERAL = re.compile(r"(\d+|two|three|four|five|six|a few|few|several|many|multiple)( or more)?(?=,|$)", re.I)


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
    # Brackets keep the model from copying a description as its answer.
    lines = "\n".join(f"{name}: [{TRAITS[name][1]}]" for name in names)
    count = "1 line" if len(names) == 1 else f"{len(names)} lines"
    # Some encoders ignore the system message, so the request carries every instruction.
    return [dict(role="system", content="You describe reference images for image generation prompts."),
            dict(role="user", content=f"Describe the attached image. Reply with exactly {count}. "
                 "Start each line with its label and a colon, then a short comma-separated phrase. "
                 f"Describe only what is visible. Add no other lines or labels.\n\n{lines}")]


def _count_people(value):
    """Make a bare count read well inside a prompt."""
    if NOBODY.match(value):
        return "no people"
    for count, words in ((ONE, "one person"), (SEVERAL, r"\g<0> people")):
        if count.match(value):
            return count.sub(words, value, count=1)
    return value


def parse(reply, names):
    """Read each labeled trait, tolerating bullets, bold labels, JSON, wrapped lines and labels nobody asked for."""
    labels = list(re.finditer(rf"^\W*({'|'.join(names)})\b[*_\"'` ]*:", reply, re.I | re.M))
    ends = [label.start() for label in labels[1:]] + [len(reply)]
    found = {}
    for label, end in zip(labels, ends):
        # The prompt expands inserted text, so remove characters that would act as template syntax.
        text = OTHER_LABEL.split(reply[label.end():end], maxsplit=1)[0]
        value = " ".join(re.sub(r"[][{}<>|*`\"]|_{2,}", " ", text).split()).strip(" ,.;")
        if value and label[1].lower() == "people":
            value = _count_people(value)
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
