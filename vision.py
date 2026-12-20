"""Zen reference images. Only normalized in-memory images cross the worker boundary."""
import base64
from io import BytesIO
import re

MAX_IMAGES = 4


def normalize(raw, edge):
    from PIL import Image, ImageOps
    from .image_url import FORMATS, MAX_BYTES, MAX_PIXELS
    if edge not in (512, 768, 1024, 1536) or len(raw) > MAX_BYTES:
        raise ValueError("Choose a supported resolution and a file up to 32 MiB.")
    try:
        with Image.open(BytesIO(raw), formats=list(FORMATS)) as image:
            if image.width * image.height > MAX_PIXELS:
                raise ValueError("Reference exceeds 32 megapixels.")
            image.thumbnail((edge, edge))
            rgba = ImageOps.exif_transpose(image).convert("RGBA")
            rgb = Image.new("RGB", rgba.size, "white")
            rgb.paste(rgba, mask=rgba.getchannel("A"))
            output = BytesIO()
            rgb.save(output, format="JPEG", quality=90)
            return output.getvalue(), list(rgb.size)
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError("Use a valid PNG, JPEG, GIF or WebP reference.") from exc


def prepare(data, model, projectors):
    refs = data["images"]
    if not isinstance(refs, list) or not 1 <= len(refs) <= MAX_IMAGES or model.suffix.lower() != ".gguf":
        raise ValueError("Choose a vision GGUF and attach 1–4 images.")
    key = data.get("projector")
    if not key:
        nearby = [k for k, p in projectors.items() if p.parent == model.parent]
        if len(nearby) == 1:
            key = nearby[0]
    if not isinstance(key, str) or key not in projectors:
        raise ValueError("Choose the matching mmproj GGUF. Auto requires one projector beside the model.")
    family = data.get("vision_handler", "auto")
    if family == "auto":
        name = re.sub("[^a-z0-9]", "", model.stem.lower())
        family = "qwen25" if "qwen25vl" in name else "mtmd"
    if family not in ("mtmd", "qwen25", "llava15", "llava16"):
        raise ValueError("Unknown vision handler.")
    urls, sizes = [], []
    for ref in refs:
        if not isinstance(ref, str) or len(ref) > 8_000_000:
            raise ValueError("Reference too large. Reduce image resolution.")
        raw = base64.b64decode(ref, validate=True)
        jpeg, size = normalize(raw, data.get("image_edge", 1024))
        urls.append("data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii"))
        sizes.append(size)
    return dict(projector=str(projectors[key]), handler=family, urls=urls, sizes=sizes)
