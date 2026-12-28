"""Zen reference images. Only normalized in-memory images cross the worker boundary."""
import base64
from functools import lru_cache
from io import BytesIO
import json
from os.path import commonprefix
import re
import struct

MAX_IMAGES = 4
VISUAL = re.compile(r"(?:^|\.)(?:visual|vision_tower|vision_model|vision_encoder|vision_transformer)(?:\.|$)")
FINAL_NORM = re.compile(r"(?:^|\.)(?:model|language_model)\.norm\.weight$")
QUERY_BIAS = re.compile(r"(?:^|\.)(?:model|language_model)\.layers\.\d+\.self_attn\.q_proj\.bias$")
# Projector types and the model architectures they feed. Other types share the architecture's name.
PROJECTS_TO = {"qwen2vl_merger": ("qwen2vl",), "qwen2.5vl_merger": ("qwen2vl",),
               "qwen3vl_merger": ("qwen3vl", "qwen3vlmoe"), "qwen35_merger": ("qwen35", "qwen35moe")}


def normalize(raw, edge):
    from PIL import Image, ImageOps
    from ..comfy_nodes.image_url import FORMATS, MAX_BYTES, MAX_PIXELS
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


def gguf_fields(path):
    """Yield each key and value in a GGUF header. Stops quietly where a file is damaged or not GGUF."""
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

    try:
        with path.open("rb") as stream:
            if stream.read(4) != b"GGUF":
                return
            _, _, count = read("IQQ")
            for _ in range(count):
                yield value(8), value(read("I")[0])
    except (OSError, struct.error, KeyError):
        return


def gguf_info(path):
    """Read (model architecture, width) or (projector type, output width) from a GGUF header."""
    kind = width = deepstack = None
    for key, item in gguf_fields(path):
        if key == "general.architecture" and item != "clip" or key.endswith("projector_type"):
            kind = item
        elif key == "clip.vision.projection_dim" or key == f"{kind}.embedding_length":
            width = item
        elif key.endswith("is_deepstack_layers"):
            deepstack = any(item)
        if kind and width and not kind.endswith("_merger"):
            break
    if kind == "qwen3vl_merger" and deepstack is False:
        # Qwen3.5 projectors declare the Qwen3-VL type, but have no deepstack layers.
        kind = "qwen35_merger"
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


def _named_vision(names):
    return sum("visual" in name.lower() or "vision" in name.lower() for name in names)


@lru_cache(maxsize=512)
def _vision_tensors(path, modified):
    if path.suffix.lower() == ".gguf":
        # A projector holds only vision tensors. Their count follows the magic number and version.
        with path.open("rb") as stream:
            return int.from_bytes(stream.read(16)[8:], "little")
    return _named_vision(_tensor_names(path))


def _folder_vision_tensors(path):
    try:
        return sum(_vision_tensors(file, file.stat().st_mtime_ns) for file in path.glob("*.safetensors"))
    except (OSError, ValueError):
        return None


def abilities(path, projectors):
    """Whether a local model can write text, and whether it can see images now or with a projector."""
    if path.is_dir():
        try:
            names = json.loads((path / "config.json").read_text(encoding="utf-8")).get("architectures") or []
        except (OSError, ValueError, AttributeError):
            names = []
        return dict(writes=not names or any(str(n).endswith("CausalLM") for n in names), vision="",
                    vision_tensors=_folder_vision_tensors(path))
    kind, width = gguf_info(path)
    writes = kind is None or bool(width) and not kind.startswith(("t5", "bert", "nomic"))
    sees = any(kind in kinds for kinds in PROJECTS_TO.values())
    projector = writes and match_projector(path, projectors)
    if projector:
        file = projectors[projector]
        return dict(writes=True, vision="ready", vision_tensors=_vision_tensors(file, file.stat().st_mtime_ns), projector=file.name)
    return dict(writes=writes, vision="projector" if sees else "", vision_tensors=0)


def encoder_abilities(path):
    """The same for a ComfyUI text encoder. Unreadable formats are assumed to write text."""
    try:
        return _encoder_abilities(path, path.stat().st_mtime_ns)
    except (OSError, ValueError):
        return dict(writes=True, vision="", mtp=False, vision_tensors=None)


@lru_cache(maxsize=256)
def _encoder_abilities(path, modified):
    names = _tensor_names(path)
    # Encoders cut down for one image model have no final norm. ComfyUI has no stop tokens for Qwen 2.5, the kind with a query bias.
    writes = any(map(FINAL_NORM.search, names)) and not any(map(QUERY_BIAS.search, names))
    return dict(writes=writes, vision="ready" if writes and any(map(VISUAL.search, names)) else "",
                mtp=any(name.startswith("mtp.") for name in names), vision_tensors=_named_vision(names))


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


def _tensor_names(path):
    """Read just the safetensors header."""
    with path.open("rb") as stream:
        size = int.from_bytes(stream.read(8), "little")
        if not 2 <= size <= 32 * 1024 * 1024:
            raise ValueError("invalid or oversized header")
        header = json.loads(stream.read(size))
    if not isinstance(header, dict):
        raise ValueError("invalid tensor map")
    return list(header)


def inspect_weights(path):
    """Presence of vision keys is not proof of compatibility."""
    count = sum(bool(VISUAL.search(key)) for key in _tensor_names(path))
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
