"""Fixed public Civitai image search. No workflow credentials or arbitrary URLs."""
import csv
import hashlib
from functools import lru_cache
import re
import time
from pathlib import Path
from urllib.parse import urlencode

from . import community, script_settings

FAMILIES = {"krea2": ("Krea 2", "Krea 2 Turbo")}
DEFAULT = Path(__file__).with_name("krea2_tags.csv")
CUSTOM = DEFAULT.parent / "user" / "krea2_image_tags.csv"
_cache = {}


def key(value):
    return " ".join(str(value).casefold().replace("_", " ").split())


@lru_cache(maxsize=4)
def catalog(path, stamp):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        rows = csv.reader(stream, strict=True)
        columns = [re.sub("[^a-z0-9]", "", col.lower()) for col in next(rows, [])]
        name = next((i for i, col in enumerate(columns) if col in ("name", "tag", "tagname")), None)
        number = next((i for i, col in enumerate(columns) if col in ("id", "tagid")), None)
        if None in (name, number):
            raise ValueError(f"{path.name} needs name and id columns")
        result = {}
        for row in rows:
            if not row:
                continue
            if len(row) <= max(name, number) or not row[number].strip().isdecimal() or not key(row[name]):
                raise ValueError(f"Invalid tag in {path.name} line {rows.line_num}")
            result[key(row[name])] = int(row[number])
        return result


def tag_names():
    names = {}
    try:
        for path in (DEFAULT, CUSTOM):
            if path.is_file():
                names.update(catalog(path, path.stat().st_mtime_ns))
    except (OSError, csv.Error, UnicodeError) as exc:
        raise ValueError("Cannot read Civitai tag CSV") from exc
    return names


def tag_ids(tags):
    if len(tags) > 16:
        raise ValueError("Use at most 16 Civitai tags")
    names = tag_names()
    ids = set()
    for tag in tags:
        value = tag if type(tag) is int else names.get(key(tag))
        if not value or not 0 < value <= 2147483647:
            raise ValueError(f"Unknown Civitai tag {tag!r}. Use a numeric ID or add it to user/krea2_image_tags.csv")
        ids.add(value)
    return tuple(sorted(ids))


def pool(families, ids):
    token, rating, profile = script_settings.settings()
    if len(token) > 512 or any(not 33 <= ord(c) <= 126 for c in token):
        raise ValueError("Invalid Civitai API key in PromptEnvy settings")
    maximum = community.RATINGS.get(rating, 1)
    query = dict(baseModels=",".join(families), type="image", limit=200, sort="Most Collected",
                 browsingLevel=2 * maximum - 1, withMeta="true", withTags="true")
    if ids:
        query["tags"] = ",".join(map(str, ids))
    endpoint = "images?" + urlencode(query)
    cache_key = (endpoint, profile, hashlib.sha256(token.encode()).digest())
    with community._busy:
        expiry, prompts = _cache.get(cache_key, (0, ()))
        if time.monotonic() < expiry:
            return prompts
        if community._next_request > time.monotonic() + 1:
            raise ValueError("Civitai rate limit reached. Try again later.")
        items = community._get(endpoint, token).get("items")
        if not isinstance(items, list) or len(items) > 200:
            raise ValueError("Invalid Civitai image response")
        unique = {}
        for item in items:
            if (not isinstance(item, dict) or item.get("type") != "image"
                    or item.get("baseModel") not in families or type(item.get("browsingLevel")) is not int
                    or item["browsingLevel"] not in community.RATINGS.values() or item["browsingLevel"] > maximum):
                continue
            tags = item.get("tags") or []
            if not isinstance(tags, list) or not set(ids).issubset(t.get("id") for t in tags if isinstance(t, dict)):
                continue
            meta = item.get("meta")
            text = meta.get("prompt") if isinstance(meta, dict) else None
            if isinstance(text, str) and 0 < len(text.strip()) <= 16384:
                unique[text.strip()] = None
        prompts = tuple(unique)
        if len(_cache) >= 16:
            del _cache[next(iter(_cache))]
        _cache[cache_key] = time.monotonic() + (900 if prompts else 60), prompts
        return prompts


def random_prompt(rng, family, *tags):
    families = FAMILIES.get(key(family).replace(" ", ""))
    if not families:
        raise ValueError("Unknown Civitai family. Available: " + ", ".join(FAMILIES))
    prompts = pool(families, tag_ids(tags))
    if not prompts:
        raise ValueError("No public prompts matching all Civitai tags within the selected rating. Try fewer tags.")
    return rng.choice(prompts)
