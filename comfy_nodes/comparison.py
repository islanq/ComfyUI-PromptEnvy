"""List-based prompt comparisons and contact sheets for ComfyUI."""
import json
from ..shared import script_settings
import math
import textwrap

from .png_metadata import parse_record
from ..prompts.wildcard_readers import wildcard_signature
from ..prompts.engine import WILDCARDS, resolve, read_list, TOKEN, weighted_option

MAX_SEED = 2**53 - 1
TEXT = {"multiline": True, "dynamicPrompts": False}


class Sweep:
    CATEGORY = "PromptEnvy"
    FUNCTION = "generate"
    RETURN_TYPES = ("STRING", "STRING", "INT", "STRING", "INT", "STRING")
    RETURN_NAMES = ("positive", "negative", "sampler_seed", "labels", "prompt_seeds", "metadata")
    OUTPUT_IS_LIST = (True, True, False, True, True, True)

    @classmethod
    def INPUT_TYPES(cls):
        return {"hidden": {"script_scope": "ENVY_SCRIPT_SCOPE"}, "required": {
            "mode": (["wildcard", "values", "A/B", "variations"],),
            "positive": ("STRING", {**TEXT, "default": "a {red|blue} bicycle, __lighting__"}),
            "negative": ("STRING", TEXT),
            "prompt_seed": ("INT", {"default": 0, "min": 0, "max": MAX_SEED}),
            "sampler_seed": ("INT", {"default": 42, "min": 0, "max": MAX_SEED}),
            "count": ("INT", {"default": 4, "min": 1, "max": 32}),
            "wildcard": ("STRING", {"default": "lighting"}),
            "values": ("STRING", {**TEXT, "default": "watercolor\noil painting"}),
        }}

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        return wildcard_signature(WILDCARDS)

    @script_settings.scoped
    def generate(self, mode, positive, negative, prompt_seed, sampler_seed, count, wildcard, values):
        if not 1 <= count <= 32:
            raise ValueError("Choose a count between 1 and 32")
        templates = {"positive": positive, "negative": negative}
        key = "variant"
        marker = "{{variant}}"
        if mode == "wildcard":
            name = wildcard.strip()
            token = f"__{name}__"
            if not TOKEN.fullmatch(token) or not (token in positive or token in negative):
                raise ValueError(f"Include {token} in a prompt template")
            # Resolve nested options separately so their draws don't shift other choices.
            rows = []
            for line in read_list(WILDCARDS.resolve(), name):
                if weighted_option(line)[1] > 0:
                    rows.append(resolve(token, prompt_seed, {}, overrides={name: [line]}))
                    if len(rows) == count:
                        break
            if not rows:
                raise ValueError("No positive-weight wildcard entries")
            while "{{" + key + "}}" in positive + negative:
                key += "_"
            positive = positive.replace(token, "{{" + key + "}}")
            negative = negative.replace(token, "{{" + key + "}}")
        elif mode in ("values", "A/B"):
            if marker not in positive and marker not in negative:
                raise ValueError("Include {{variant}} in a prompt template")
            rows = [line.strip() for line in values.splitlines() if line.strip()]
            if mode == "A/B" and len(rows) != 2:
                raise ValueError("A/B requires exactly two nonempty lines")
            if not rows:
                raise ValueError("Enter at least one value")
            if mode == "values":
                rows = rows[:count]
            rows = [resolve(row, prompt_seed, {}) for row in rows]
        elif mode == "variations":
            rows = [""] * count
        else:
            raise ValueError("Unknown sweep mode")

        pos, neg, labels, seeds = [], [], [], []
        for i, row in enumerate(rows):
            seed = (prompt_seed + i) & MAX_SEED if mode == "variations" else prompt_seed
            inputs = {} if mode == "variations" else {key: row}
            pos.append(resolve(positive, seed, inputs))
            neg.append(resolve(negative, seed + 2**53, inputs))
            seeds.append(seed)
            label = f"Prompt seed {seed}" if mode == "variations" else row
            labels.append(f"{'AB'[i]} · {label}" if mode == "A/B" else label)
        records = [json.dumps({
            "templates": templates, "positive": pos[i], "negative": neg[i],
            "seed": seeds[i], "sampler_seed": sampler_seed,
            "mode": mode, "row": i + 1, "label": label,
        }, ensure_ascii=False) for i, label in enumerate(labels)]
        return pos, neg, sampler_seed, labels, seeds, records


class ComparisonGrid:
    CATEGORY = "PromptEnvy"
    FUNCTION = "assemble"
    INPUT_IS_LIST = True
    RETURN_TYPES = ("IMAGE", "IMAGE", "STRING", "STRING", "STRING")
    RETURN_NAMES = ("grid", "selected_image", "selected_label", "grid_metadata", "selected_metadata")

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "images": ("IMAGE",),
            "columns": ("INT", {"default": 0, "min": 0, "max": 8}),
            "tile_size": ("INT", {"default": 384, "min": 128, "max": 768}),
            "select": ("INT", {"default": 1, "min": 1, "max": 64}),
        }, "optional": {
            "labels": ("STRING", {"forceInput": True}),
            "metadata": ("STRING", {"forceInput": True}),
        }}

    def assemble(self, images, columns, tile_size, select, labels=None, metadata=None):
        import numpy as np
        import torch
        from PIL import Image, ImageDraw, ImageFont

        n = sum(len(batch) for batch in images)
        if not 1 <= n <= 64:
            raise ValueError("A grid needs 1 to 64 images")
        if labels is None:
            labels = [str(i + 1) for i in range(n)]
        if len(labels) != n:
            raise ValueError("Expected one label per image. Set latent batch size to 1 for sweeps.")
        index = select[0] - 1
        if not 0 <= index < n:
            raise ValueError(f"Select an image from 1 to {n}")
        cols = min(n, columns[0] or math.ceil(math.sqrt(n)))
        size = tile_size[0]
        if not 1 <= cols <= 8 or not 128 <= size <= 768:
            raise ValueError("Invalid grid dimensions")
        width, height = size + 8, size + 52
        grid_metadata = selected_metadata = ""
        if metadata is not None:
            if len(metadata) != n:
                raise ValueError("Connect one metadata record per grid image")
            tiles = [parse_record(item) for item in metadata]
            grid_metadata = json.dumps({"columns": cols, "tiles": tiles}, ensure_ascii=False)
            selected_metadata = metadata[index]
        sheet = Image.new("RGB", (cols * width, math.ceil(n / cols) * height), "#181a1c")
        try:
            font = ImageFont.truetype("DejaVuSans.ttf", 15)
        except OSError:
            font = ImageFont.load_default()

        frames = [frame for batch in images for frame in batch]
        for i, frame in enumerate(frames):
            x, y = (i % cols) * width + 4, (i // cols) * height + 4
            pixels = frame.detach().cpu().float().clamp(0, 1).mul(255).round().byte().numpy()
            tile = Image.fromarray(pixels).convert("RGB")
            tile.thumbnail((size, size), Image.Resampling.LANCZOS)
            sheet.paste(tile, (x + (size - tile.width) // 2, y + (size - tile.height) // 2))
            caption = Image.new("RGB", (size, 44), "#181a1c")
            pen = ImageDraw.Draw(caption)
            title = f"{i+1}. {labels[i]}" if labels[i] != str(i+1) else labels[i]
            lines = textwrap.wrap(title, size // 9, max_lines=2, placeholder="...")
            for j, line in enumerate(lines):
                try:
                    pen.text((0, 2 + 20*j), line, font=font, fill="white")
                except UnicodeEncodeError:
                    pen.text((0, 2 + 20*j), line.encode("ascii", "replace").decode(), font=font, fill="white")
            sheet.paste(caption, (x, y + size))
        grid = torch.from_numpy(np.array(sheet)).float().div_(255).unsqueeze(0)
        return grid, frames[index].unsqueeze(0), labels[index], grid_metadata, selected_metadata
