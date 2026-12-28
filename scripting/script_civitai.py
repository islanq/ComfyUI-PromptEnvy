"""Fixed public Civitai image search. No workflow credentials or arbitrary URLs."""
import csv
from collections import OrderedDict
from threading import Lock
import hashlib
from functools import lru_cache
import re
import time
from pathlib import Path
from urllib.parse import urlencode

from ..records import community
from ..shared import script_settings
from . import provider_schema

SPEC = provider_schema.ENDPOINTS["api.civitai.images"]

DEFAULT = Path(__file__).parents[1] / "krea2_tags.csv"
CUSTOM = DEFAULT.parent / "user" / "krea2_image_tags.csv"
_cache = {}


# Debug state is transient and scoped to the same profile, credentials and
# rating as the search. Never retain request headers or pagination URLs.
_recent = OrderedDict()
_debug_lock = Lock()


def _scope():
    token, rating, profile = script_settings.settings()
    return profile, rating, hashlib.sha256(token.encode()).digest()


def _record(data):
    with _debug_lock:
        scope = _scope()
        _recent[scope] = time.monotonic() + 900, dict(data, timestamp=time.time())
        _recent.move_to_end(scope)
        while len(_recent) > 8:
            _recent.popitem(last=False)


def last_response():
    with _debug_lock:
        expiry, result = _recent.get(_scope(), (0, None))
        return result if expiry > time.monotonic() else None


def family_key(value):
    return re.sub(r"[^a-z0-9]", "", str(value).casefold())


FAMILIES = {family_key(label): bases for label, bases in community.FAMILIES.items()}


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


def pool(families, ids, options):
    token, rating, profile = script_settings.settings()
    if len(token) > 512 or any(not 33 <= ord(c) <= 126 for c in token):
        raise ValueError("Invalid Civitai API key in PromptEnvy settings")
    maximum = community.RATINGS.get(rating, 1)
    query = {k: str(v).lower() if type(v) is bool else v for k,v in options.items()}
    query["browsingLevel"] = 2 * maximum - 1
    if families:
        query["baseModels"] = ",".join(families)
    if ids:
        query["tags"] = ",".join(map(str, ids))
    endpoint = SPEC["path"] + "?" + urlencode(sorted(query.items()))
    cache_key = (endpoint, profile, hashlib.sha256(token.encode()).digest())
    with community._busy:
        expiry, prompts, report = _cache.get(cache_key, (0, (), None))
        if time.monotonic() < expiry:
            return prompts, report, True
        if community._next_request > time.monotonic() + 1:
            raise ValueError("Civitai rate limit reached. Try again later.")
        payload = community._get(endpoint, token)
        items = payload.get("items")
        if not isinstance(items, list) or len(items) > 200:
            raise ValueError("Invalid Civitai image response")
        unique = {}
        visible = []
        for index, item in enumerate(items):
            if (not isinstance(item, dict) or item.get("type") != "image"
                    or type(item.get("browsingLevel")) is not int
                    or item["browsingLevel"] not in community.RATINGS.values() or item["browsingLevel"] > maximum):
                continue
            visible.append(item)
            if index >= (query["limit"] or 200) or (families and item.get("baseModel") not in families):
                continue
            tags = item.get("tags") or []
            if not isinstance(tags, list) or not set(ids).issubset(t.get("id") for t in tags if isinstance(t, dict)):
                continue
            meta = item.get("meta")
            text = meta.get("prompt") if isinstance(meta, dict) else None
            if isinstance(text, str) and 0 < len(text.strip()) <= 16384:
                unique.setdefault(text.strip(), item)
        metadata = payload.get("metadata")
        cursor = metadata.get("nextCursor") if isinstance(metadata, dict) else None
        prompts = tuple((text, item, cursor) for text, item in unique.items())
        if len(_cache) >= 16:
            del _cache[next(iter(_cache))]
        report = dict(endpoint=SPEC["path"], returned=len(items), eligible=len(prompts),
                      items=visible, nextCursor=cursor)
        _cache[cache_key] = time.monotonic() + (900 if prompts else 60), prompts, report
        return prompts, report, False


# Query parameters only. Routing, credentials, rating and local validation
# remain under provider control even for undocumented query keys.
PROTECTED = {"basemodels", "type", "browsinglevel", "withmeta", "withtags", "nsfw",
             "rating", "nsfwlevel", "apikey", "key", "token", "accesstoken", "authorization",
             "url", "endpoint", "headers", "cookie", "password", "secret", "authtoken"}


def option(options, method, args):
    if method == "param":
        if len(args) != 2 or not isinstance(args[0], str):
            raise ValueError("Use param(name, value)")
        method, args = args[0], args[1:]
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,63}", method):
        raise ValueError("Invalid Civitai parameter name")
    normalized = method.lower().replace("_", "")
    if normalized in ("limit", "maxresults"):
        method = "limit" if normalized == "limit" else "max_results"
    field = SPEC["parameters"].get(method)
    helper = SPEC["helpers"].get(method, {})
    if "alias" in helper:
        method = helper["alias"]
        field = {**SPEC["parameters"][method], **helper}
    if (field and field.get("managed")) or (not field and normalized in PROTECTED):
        raise ValueError(f"Civitai parameter {method} is managed by PromptEnvy")
    if field and field["type"] == "list":
        values = tuple(v.strip() for arg in args for v in str(arg).split(","))
        if not values or len(values) > 16 or any(not v or len(v) > 128 for v in values):
            raise ValueError(f"Invalid list for {method}")
        options[method] = values
        return
    if field and field["type"] == "tags":
        if len(args) == 1 and isinstance(args[0], str) and re.fullmatch(r"\d+(?:,\s*\d+)*", args[0]):
            args = tuple(map(int, args[0].split(",")))
        options[method] = tag_ids(args)
        return
    if len(args) != 1 or len(str(args[0])) > (2048 if method == "cursor" else 256) or not str(args[0]).strip():
        raise ValueError(f"Provide one valid value for {method}")
    value = args[0]
    if field:
        value = provider_schema.validate(method, field, value)
        if method in SPEC["required"] and value != SPEC["required"][method]:
            raise ValueError(f"Prompt searches require {method}={SPEC['required'][method]}")
    options[method] = value
    if len(options) > 24:
        raise ValueError("Too many Civitai parameters")


def random_prompt(rng, family=None, *tags, options=None, sources=None, action="getRandomPrompt", legacy=False):
    options = {**provider_schema.defaults(SPEC, "getRandomPrompt" if legacy else action), **(options or {}), **SPEC["required"]}
    default_family = options.pop("family", None)
    family = family or default_family
    families = options.pop("baseModels", ())
    if family and families:
        raise ValueError("Choose either family or baseModels")
    if family:
        families = FAMILIES.get(family_key(family))
    if families is None:
        raise ValueError("Unknown Civitai family. Available: " + ", ".join(FAMILIES))
    ids = tag_ids((*options.pop("tags", ()), *tags))
    try:
        prompts, report, cached = pool(families, ids, options)
    except (ValueError, OSError):
        _record({"status": "Request failed. See the resolution error."})
        raise
    debug = dict(report, cached=cached)
    if not prompts:
        _record(dict(debug, status="No matching prompts"))
        raise ValueError("No public prompts matching all Civitai tags within the selected rating. Try fewer tags.")
    text, item, cursor = rng.choice(prompts)
    skipped = []
    try:
        import folder_paths
    except ImportError:
        pass
    else:
        from ..lora.lora_catalog import reconcile
        text, skipped = reconcile(text, item, folder_paths)
    _record(dict(debug, status="Selected", selected=item, unresolvedLoRAs=skipped))
    if sources is not None:
        sources.append({"provider": "civitai", "endpoint": SPEC["path"], "image": item, "nextCursor": cursor})
    return text


ACTIONS = {"getRandomPrompt": random_prompt, "fetchUrl": random_prompt}
