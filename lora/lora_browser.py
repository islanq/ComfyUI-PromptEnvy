"""Local preview images, catalog metadata and per-user LoRA collections."""
from collections import Counter
from functools import lru_cache
from io import BytesIO
import json
from pathlib import Path, PureWindowsPath
import re

from .lora_info import metadata, _words
from .loras import TAG


def _name(name, known):
    if (not isinstance(name, str) or PureWindowsPath(name).anchor
            or ".." in PureWindowsPath(name).parts):
        return None
    from .lora_catalog import match_name
    return match_name(name, known)


def _path(folders, name, known):
    name = _name(name, known)
    if name is None:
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
    path = _path(folders, name, folders.get_filename_list("loras"))
    image = _preview(path) if path else None
    if not image or image.stat().st_size > 32 * 1024 * 1024:
        return None
    return _jpeg(image)


def _jpeg(image):
    from PIL import Image, ImageOps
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
    return dict(title=data["friendly"] or path.stem.replace("_", " ").strip() or path.stem,
                embedded=data["title"], base=data["base"], author=data["author"], triggers=data["triggers"])


def _revision(path):
    try:
        stat = path.stat()
        return stat.st_mtime_ns, stat.st_size
    except OSError:
        return None


def ensure_matches(db):
    db.execute("CREATE TABLE IF NOT EXISTS lora_notes (name TEXT PRIMARY KEY, revision TEXT, notes TEXT)")
    db.execute("CREATE TABLE IF NOT EXISTS lora_urls (name TEXT PRIMARY KEY, revision TEXT, url TEXT)")
    db.execute("CREATE TABLE IF NOT EXISTS lora_aliases (name TEXT PRIMARY KEY, revision TEXT, alias TEXT)")
    db.execute("CREATE TABLE IF NOT EXISTS lora_samples (name TEXT PRIMARY KEY, revision TEXT, images TEXT)")
    db.execute("CREATE TABLE IF NOT EXISTS lora_matches (name TEXT PRIMARY KEY, revision TEXT, payload TEXT)")


def set_original_url(db, name, revision, value):
    from urllib.parse import urlsplit
    if not isinstance(value, str) or len(value) > 4096:
        raise ValueError("Enter an HTTP or HTTPS original URL up to 4096 characters")
    value = value.strip()
    parts = urlsplit(value)
    if value and (parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.password
                  or any(char.isspace() or ord(char) < 32 for char in value)):
        raise ValueError("Enter a valid HTTP or HTTPS original URL")
    ensure_matches(db)
    if value:
        db.execute("INSERT OR REPLACE INTO lora_urls VALUES (?,?,?)", (name, revision, value))
    else:
        db.execute("DELETE FROM lora_urls WHERE name=?", (name,))
    return value


def set_personal_notes(db, name, revision, value):
    if not isinstance(value, str):
        raise ValueError("Notes must be text")
    ensure_matches(db)
    db.execute("INSERT OR REPLACE INTO lora_notes VALUES (?,?,?)", (name, revision, value))
    return value


def describe(db, folders, names):
    ensure_matches(db)
    if not isinstance(names, list) or len(names) > 48 or not all(isinstance(n, str) for n in names):
        raise ValueError("Expected up to 48 LoRA names")
    known = set(folders.get_filename_list("loras"))
    db.execute("CREATE TABLE IF NOT EXISTS lora_words (name TEXT PRIMARY KEY, words TEXT NOT NULL)")
    items = []
    for requested in names:
        name = _name(requested, known)
        path = _path(folders, name, known)
        if not path:
            continue
        revisions = tuple(map(_revision, (path, path.with_suffix(".civitai.info"), Path(str(path)+".civitai.info"))))
        saved = db.execute("SELECT words FROM lora_words WHERE name=?", (name.replace("\\", "/"),)).fetchone()
        item = dict(name=name, preview=bool(_preview(path)), words=json.loads(saved[0]) if saved else [],
                    **_summary(path, revisions))
        match = db.execute("SELECT payload FROM lora_matches WHERE name=? AND revision=?",
                           (name, json.dumps(revisions[0]))).fetchone()
        if match:
            local_triggers = item["triggers"]
            item.update(json.loads(match[0]))
            triggers = {}
            for word in (*_words(local_triggers), *_words(item["triggers"])):
                triggers.setdefault(word.casefold(), word)
            item["triggers"] = list(triggers.values())[:32]
        alias = db.execute("SELECT alias FROM lora_aliases WHERE name=? AND revision=?",
                           (name, json.dumps(revisions[0]))).fetchone()
        if alias:
            item.update(original=item["title"], title=alias[0])
        url = db.execute("SELECT url FROM lora_urls WHERE name=? AND revision=?",
                         (name, json.dumps(revisions[0]))).fetchone()
        item["original_url"] = url[0] if url else ""
        notes = db.execute("SELECT notes FROM lora_notes WHERE name=? AND revision=?",
                           (name, json.dumps(revisions[0]))).fetchone()
        item["personal_notes"] = notes[0] if notes else ""
        items.append(item)
    return {"items": items}


def usage(db, folders):
    """File dates and how many of the last 1000 runs used each LoRA."""
    uses, modified = Counter(), {}
    names = {name.replace("\\", "/"): name for name in folders.get_filename_list("loras")}
    for row in db.execute("SELECT payload FROM prompts ORDER BY id DESC LIMIT 1000"):
        used = {n.replace("\\", "/") for n in json.loads(row[0]).get("context", {}).get("loras", [])}
        uses.update(names[key] for key in used & names.keys())
    for name in names.values():
        path = folders.get_full_path("loras", name)
        revision = _revision(Path(path)) if path else None
        if revision:
            modified[name] = revision[0] // 1000000
    return dict(uses=uses, modified=modified)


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
    elif op in ("save", "delete", "rename"):
        if not isinstance(name, str) or not 0 < len(name.strip()) <= 100:
            raise ValueError("Enter a stack name")
        name = name.strip()
        if op == "rename":
            old = data.get("old_name")
            if not isinstance(old, str) or not db.execute("SELECT 1 FROM lora_stacks WHERE name=?", (old,)).fetchone():
                raise ValueError("Stack no longer exists")
            if old != name and db.execute("SELECT 1 FROM lora_stacks WHERE name=?", (name,)).fetchone():
                raise ValueError("Stack name already exists")
            db.execute("UPDATE lora_stacks SET name=? WHERE name=?", (name, old))
        elif op == "delete":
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


def version_matches(db, folders, versions):
    """Only return installed files whose hash lookup still matches their revision."""
    if not isinstance(versions, list) or len(versions) > 10 or any(type(v) is not int or v <= 0 for v in versions):
        raise ValueError("Expected up to ten LoRA version IDs")
    ensure_matches(db)
    known = set(folders.get_filename_list("loras"))
    matches = {}
    for name, revision, version in db.execute(
            "SELECT name, revision, json_extract(payload, '$.versionId') FROM lora_matches ORDER BY name"):
        if type(version) is not int or version not in versions or version in matches:
            continue
        path = _path(folders, name, known)
        if path and path.is_file() and json.dumps(_revision(path)) == revision:
            matches[version] = dict(name=name, base=metadata(path)["base"])
    return matches
