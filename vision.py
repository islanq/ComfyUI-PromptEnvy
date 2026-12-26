"""Zen reference images. Only normalized in-memory images cross the worker boundary."""
import base64
from io import BytesIO
from os.path import commonprefix
import re
import struct

MAX_IMAGES = 4
# Projector types and the model architectures they feed. Other types share the architecture's name.
PROJECTS_TO = {"qwen2vl_merger": ("qwen2vl",), "qwen2.5vl_merger": ("qwen2vl",),
               "qwen3vl_merger": ("qwen3vl", "qwen3vlmoe", "qwen35", "qwen35moe")}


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


def gguf_info(path):
    """Read (model architecture, width) or (projector type, output width) from a GGUF header."""
    formats = {0: "B", 1: "b", 2: "H", 3: "h", 4: "I", 5: "i", 6: "f", 7: "?", 10: "Q", 11: "q", 12: "d"}

    def read(fmt):
        return struct.unpack("<" + fmt, stream.read(struct.calcsize("<" + fmt)))

    def value(kind):
        if kind == 8:
            return stream.read(read("Q")[0]).decode("utf-8", "replace")
        if kind == 9:
            item, count = read("IQ")
            return [value(item) for _ in range(count)]
        return read(formats[kind])[0]

    kind = width = None
    try:
        with path.open("rb") as stream:
            if stream.read(4) != b"GGUF":
                return None, None
            _, _, count = read("IQQ")
            for _ in range(count):
                key = value(8)
                item = value(read("I")[0])
                if key == "general.architecture" and item != "clip" or key.endswith("projector_type"):
                    kind = item
                elif key == "clip.vision.projection_dim" or key == f"{kind}.embedding_length":
                    width = item
                if kind and width:
                    break
    except (OSError, struct.error, KeyError):
        return None, None
    return kind, width


def match_projector(model, projectors):
    """Pick the projector built for this model. Prefer one beside it, then the closest filename."""
    architecture, width = gguf_info(model)
    matches, unknown = [], []
    for key, path in projectors.items():
        kind, output = gguf_info(path)
        if kind and width and output == width and architecture in PROJECTS_TO.get(kind, (kind,)):
            matches.append(key)
        elif kind not in PROJECTS_TO and path.parent == model.parent:
            unknown.append(key)
    if matches:
        return max(matches, key=lambda k: (projectors[k].parent == model.parent,
                                           _shared_name(model, projectors[k])))
    # Older projectors do not declare a matching width.
    return unknown[0] if len(unknown) == 1 else None


def _shared_name(model, projector):
    names = [re.sub("mmproj|[^a-z0-9]", "", p.stem.lower()) for p in (model, projector)]
    return len(commonprefix(names))


def prepare(data, model, projectors):
    refs = data["images"]
    if not isinstance(refs, list) or not 1 <= len(refs) <= MAX_IMAGES or model.suffix.lower() != ".gguf":
        raise ValueError("Choose a vision GGUF and attach 1–4 images.")
    key = data.get("projector") or match_projector(model, projectors)
    if not isinstance(key, str) or key not in projectors:
        raise ValueError(f"No matching vision projector for {model.name}. Download the mmproj GGUF published with it into the same folder.")
    family = data.get("vision_handler", "auto")
    if family == "auto":
        name = re.sub("[^a-z0-9]", "", f"{model.stem} {gguf_info(model)[0]}".lower())
        family = next((key for marker, key in (("qwen35", "qwen35"), ("qwen3vl", "qwen3"),
                                               ("qwen25vl", "qwen25")) if marker in name), "mtmd")
    if family not in ("mtmd", "qwen3", "qwen35", "qwen25", "llava15", "llava16"):
        raise ValueError("Unknown vision handler.")
    backend = data.get("vision_backend", "auto")
    if backend not in ("auto", "default", "jamepeng"):
        raise ValueError("Unknown vision backend.")
    urls, sizes = prepare_images(data)
    return dict(projector=str(projectors[key]), handler=family, backend=backend,
                auto=data.get("vision_handler", "auto") == "auto", urls=urls, sizes=sizes)


def prepare_images(data):
    refs = data["images"]
    if not isinstance(refs, list) or not 1 <= len(refs) <= MAX_IMAGES:
        raise ValueError("Attach 1–4 reference images.")
    urls, sizes = [], []
    for ref in refs:
        if not isinstance(ref, str) or len(ref) > 8_000_000:
            raise ValueError("Reference too large. Reduce image resolution.")
        raw = base64.b64decode(ref, validate=True)
        jpeg, size = normalize(raw, data.get("image_edge", 1024))
        urls.append("data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii"))
        sizes.append(size)
    return urls, sizes


def inspect_weights(path):
    """Read just the safetensors header. Presence of vision keys is not proof of compatibility."""
    import json
    with path.open("rb") as stream:
        size = int.from_bytes(stream.read(8), "little")
        if not 2 <= size <= 32 * 1024 * 1024:
            raise ValueError("invalid or oversized header")
        header = json.loads(stream.read(size))
    if not isinstance(header, dict):
        raise ValueError("invalid tensor map")
    visual = re.compile(r"(?:^|\.)(?:visual|vision_tower|vision_model|vision_encoder|vision_transformer)(?:\.|$)")
    count = sum(bool(visual.search(key)) for key in header)
    missing = [group[0] for group in (("config.json",), ("tokenizer.json", "tokenizer.model"),
               ("preprocessor_config.json", "processor_config.json", "image_processor_config.json"))
               if not any((path.parent / name).is_file() for name in group)]
    return count, missing


if __name__ == "__main__":
    import argparse
    from pathlib import Path
    parser = argparse.ArgumentParser(description="Check local safetensors headers for common vision tensor names.")
    parser.add_argument("path", type=Path)
    root = parser.parse_args().path
    if not root.exists():
        parser.error("File or directory does not exist")
    for file in root.rglob("*.safetensors") if root.is_dir() else [root]:
        try:
            count, missing = inspect_weights(file)
            print(file, "· vision tensor names:", count, "· missing nearby:", ", ".join(missing) or "none detected")
        except (OSError, ValueError) as exc:
            print(file, "·", exc)
