"""Local preview images, catalog metadata and per-user LoRA collections."""
from functools import lru_cache
from io import BytesIO
import json
from pathlib import Path, PureWindowsPath
import re

from .lora_info import metadata
from .loras import TAG


def _path(folders, name, known):
    if (not isinstance(name, str) or name not in known or PureWindowsPath(name).anchor
            or ".." in PureWindowsPath(name).parts):
        return None
    path = folders.get_full_path("loras", name)
    return Path(path) if path else None


def _preview(path):
    for suffix in (".preview", "", path.suffix + ".preview", path.suffix):
        for ext in (".png", ".jpg", ".jpeg", ".webp"):
            image = path.with_suffix(suffix + ext)
            if not image.is_symlink() and image.is_file():
                return image
    return None


def thumbnail(folders, name):
    from PIL import Image, ImageOps

    path = _path(folders, name, folders.get_filename_list("loras"))
    image = _preview(path) if path else None
    if not image or image.stat().st_size > 32 * 1024 * 1024:
        return None
    try:
        with Image.open(image, formats=("PNG", "JPEG", "WEBP")) as source:
            if source.width * source.height > 24000000:
                return None
            source.thumbnail((384, 384))
            result = ImageOps.exif_transpose(source).convert("RGB")
            result.info.clear()
            stream = BytesIO()
            result.save(stream, format="JPEG", quality=84)
            return stream.getvalue()
    except (Image.DecompressionBombError, OSError, ValueError, SyntaxError):
        return None


@lru_cache(maxsize=4096)
def _summary(path, revisions):
    # The cache key includes the model and both supported sidecar revisions.
    data = metadata(path)
    return {key: data[key] for key in ("title", "base", "author", "triggers")}


def _revision(path):
    try:
        stat = path.stat()
        return stat.st_mtime_ns, stat.st_size
    except OSError:
        return None


def describe(db, folders, names):
    if not isinstance(names, list) or len(names) > 48 or not all(isinstance(n, str) for n in names):
        raise ValueError("Expected up to 48 LoRA names")
    known = set(folders.get_filename_list("loras"))
    db.execute("CREATE TABLE IF NOT EXISTS lora_words (name TEXT PRIMARY KEY, words TEXT NOT NULL)")
    items = []
    for name in names:
        path = _path(folders, name, known)
        if not path:
            continue
        revisions = tuple(map(_revision, (path, path.with_suffix(".civitai.info"), Path(str(path)+".civitai.info"))))
        saved = db.execute("SELECT words FROM lora_words WHERE name=?", (name.replace("\\", "/"),)).fetchone()
        items.append(dict(name=name, preview=bool(_preview(path)), words=json.loads(saved[0]) if saved else [],
                          **_summary(path, revisions)))
    return {"items": items}


def collection(db, data):
    db.execute("CREATE TABLE IF NOT EXISTS lora_favorites (path TEXT PRIMARY KEY)")
    db.execute("CREATE TABLE IF NOT EXISTS lora_stacks (name TEXT PRIMARY KEY, tags TEXT NOT NULL)")
    op = data.get("operation")
    name = data.get("name")
    if op == "favorite":
        if not isinstance(name, str) or not 0 < len(name) <= 1024 or type(data.get("enabled")) is not bool:
            raise ValueError("Invalid favorite")
        sql = "INSERT OR IGNORE INTO lora_favorites VALUES (?)" if data["enabled"] else "DELETE FROM lora_favorites WHERE path=?"
        db.execute(sql, (name.replace("\\", "/"),))
    elif op in ("save", "delete"):
        if not isinstance(name, str) or not 0 < len(name.strip()) <= 100:
            raise ValueError("Enter a stack name")
        name = name.strip()
        if op == "delete":
            db.execute("DELETE FROM lora_stacks WHERE name=?", (name,))
        else:
            tags = data.get("tags")
            if (not isinstance(tags, list) or not 1 <= len(tags) <= 64 or
                    any(not isinstance(tag, str) or len(tag) > 1024 or not TAG.fullmatch(tag)
                        or re.search(r"[{}|]", tag) for tag in tags)):
                raise ValueError("Save between 1 and 64 literal LoRA tags")
            if data.get("overwrite") is not True and db.execute("SELECT 1 FROM lora_stacks WHERE name=?", (name,)).fetchone():
                raise ValueError("Stack already exists")
            db.execute("INSERT OR REPLACE INTO lora_stacks VALUES (?,?)", (name, json.dumps(tags)))
    elif op != "list":
        raise ValueError("Unknown collection operation")
    return dict(favorites=[r[0] for r in db.execute("SELECT path FROM lora_favorites")],
                stacks=[dict(name=n, tags=json.loads(t)) for n,t in db.execute(
                    "SELECT name,tags FROM lora_stacks ORDER BY name COLLATE NOCASE")])
