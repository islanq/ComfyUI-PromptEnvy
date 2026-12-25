"""Opt-in Civitai metadata collection for one installed model at a time."""
from contextlib import closing
import hashlib
import json
import math
from pathlib import Path
import sqlite3
import threading
import time
from urllib.parse import urlencode

from .intelligence import analyze, train
from .lora_lookup import _fetch

API = "https://civitai.com/api/v1/"
CATEGORIES = ("checkpoints", "diffusion_models")
RATINGS = {"PG": 1, "PG-13": 2, "R": 4, "X": 8, "XXX": 16}
PAGE_SIZE = 50
MAX_PAGES = 20
TTL = 86400
_busy = threading.Lock()
_next_request = 0


def installed(folders):
    return {kind: folders.get_filename_list(kind) for kind in CATEGORIES}


def _get(endpoint, token=""):
    global _next_request
    # Called under the process-wide lookup lock, outside SQLite transactions.
    time.sleep(max(0, _next_request - time.monotonic()))
    _next_request = time.monotonic() + 1
    try:
        payload = json.loads(_fetch(API + endpoint, limit=8_000_000, token=token))
    except ValueError as exc:
        if getattr(exc.__cause__, "code", None) == 429:
            _next_request = time.monotonic() + 60
            raise ValueError("Civitai rate limit reached. Retry in a minute.") from exc
        raise
    if not isinstance(payload, dict):
        raise ValueError("Unexpected Civitai response")
    return payload


def _revision(path):
    stat = path.stat()
    return f"{stat.st_size}/{stat.st_mtime_ns}/{stat.st_ctime_ns}"


def _digest(db, path):
    revision = _revision(path)
    key = hashlib.sha256(str(path.resolve()).encode()).hexdigest()
    row = db.execute("SELECT sha FROM hashes WHERE file=? AND revision=?", (key, revision)).fetchone()
    if row:
        return row[0]
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(4 * 1024 * 1024):
            digest.update(chunk)
    if _revision(path) != revision:
        raise ValueError("Model changed during hashing. Try again.")
    with db:
        db.execute("INSERT OR REPLACE INTO hashes VALUES(?,?,?)", (key, revision, digest.hexdigest()))
    return digest.hexdigest()


def _text(value, limit=16384):
    return value.strip()[:limit] if isinstance(value, str) else ""


def _version(digest, token=""):
    info = _get("model-versions/by-hash/" + digest, token)
    model = info.get("model")
    if not isinstance(model, dict) or model.get("type") != "Checkpoint":
        raise ValueError("Civitai did not identify this file as a checkpoint")
    if any(type(info.get(k)) is not int or info[k] <= 0 for k in ("id", "modelId")):
        raise ValueError("Missing Civitai version ID")
    return dict(id=info["id"], modelId=info["modelId"], name=_text(model.get("name"), 256),
                version=_text(info.get("name"), 256), base=_text(info.get("baseModel"), 128))


def _sample(item, version, maximum=1):
    if (not isinstance(item, dict) or type(item.get("id")) is not int
            or item.get("type", "image") != "image"):
        return None
    level = item.get("browsingLevel")
    if type(level) is not int or level not in RATINGS.values() or level > maximum:
        return None
    meta = item.get("meta")
    if not isinstance(meta, dict):
        meta = {}
    resources = meta.get("civitaiResources")
    resources = [r for r in resources if isinstance(r, dict)] if isinstance(resources, list) else []
    checkpoints = {r["modelVersionId"] for r in resources if r.get("type") == "checkpoint"
                   and type(r.get("modelVersionId")) is int}
    ids = item.get("modelVersionIds")
    if version not in (checkpoints or (ids if isinstance(ids, list) else [])):
        return None
    loras = {}
    for resource in resources:
        key = resource.get("modelVersionId")
        if resource.get("type") != "lora" or type(key) is not int or key <= 0:
            continue
        weight = resource.get("weight")
        if type(weight) not in (int, float) or not -100 <= weight <= 100 or not math.isfinite(weight):
            weight = None
        if key not in loras or weight is not None:
            loras[key] = weight
    author = _text(item.get("username"), 256)
    return dict(id=item["id"], level=level, author=hashlib.sha256(author.encode()).hexdigest() if author else None,
                positive=_text(meta.get("prompt")), negative=_text(meta.get("negativePrompt")),
                loras=[dict(version=k, weight=w) for k, w in list(loras.items())[:64]])


def _page(state, token=""):
    maximum = RATINGS[state.get("rating", "PG")]
    # Request every rating up to the selected ceiling, inclusive.
    params = dict(modelVersionId=state["model"]["id"], sort="Most Collected",
                  limit=PAGE_SIZE, withMeta="true", browsingLevel=2 * maximum - 1)
    if state["cursor"]:
        params["cursor"] = state["cursor"]
    page = _get("images?" + urlencode(params), token)
    items = page.get("items")
    if not isinstance(items, list) or len(items) > PAGE_SIZE:
        raise ValueError("Unexpected Civitai image collection")
    seen = {entry["id"] for entry in state["samples"]}
    for item in items:
        sample = _sample(item, state["model"]["id"], maximum)
        if sample and sample["id"] not in seen:
            state["samples"].append(sample)
            seen.add(sample["id"])
    state["received"] += len(items)
    state["pages"] += 1
    metadata = page.get("metadata")
    cursor = metadata.get("nextCursor") if isinstance(metadata, dict) else None
    if not isinstance(cursor, str) or len(cursor) > 2048 or cursor == state["cursor"] or not items:
        cursor = None
    state["cursor"] = cursor


def _summary(state, cached):
    rows = state["samples"]
    lab = analyze(rows)
    if "trained" in state:
        lab["trained"] = {k: v for k, v in state["trained"].items() if k != "vectors"}
    return dict(lab=lab, maxPages=MAX_PAGES, model=state["model"], cached=cached, fetched=state["fetched"],
                rating=state.get("rating", "PG"),
                counts={label: sum(item.get("level", 1) == level for item in rows)
                        for label, level in RATINGS.items()},
                pages=state["pages"], received=state["received"], matched=len(rows),
                prompts=sum(bool(row["positive"]) for row in rows),
                weighted=sum(any(lora["weight"] is not None for lora in row["loras"]) for row in rows),
                more=bool(state["cursor"]) and state["pages"] < MAX_PAGES)


def collect(path, folders, data):
    if not isinstance(data, dict):
        raise ValueError("Expected a model lookup")
    rating = data.get("rating", "PG")
    if not isinstance(rating, str) or rating not in RATINGS:
        raise ValueError("Unknown Civitai rating")
    token = data.get("token", "")
    if not isinstance(token, str) or len(token) > 512 or any(not 33 <= ord(c) <= 126 for c in token):
        raise ValueError("Invalid Civitai API key")
    kind, name, action = data.get("kind"), data.get("name"), data.get("action")
    if action not in ("lookup", "refresh", "more", "train") or kind not in CATEGORIES:
        raise ValueError("Invalid lookup or model category")
    if not isinstance(name, str) or name not in folders.get_filename_list(kind):
        raise ValueError("Choose an installed checkpoint or diffusion model")
    file = folders.get_full_path(kind, name)
    if not file or not Path(file).is_file():
        raise ValueError("Model unavailable")
    if not _busy.acquire(blocking=False):
        raise ValueError("Another community lookup is running. Try again shortly.")
    try:
        with closing(sqlite3.connect(path)) as db:
            db.execute("CREATE TABLE IF NOT EXISTS hashes(file TEXT PRIMARY KEY,revision TEXT,sha TEXT)")
            db.execute("CREATE TABLE IF NOT EXISTS collections(sha TEXT PRIMARY KEY,payload TEXT)")
            digest = _digest(db, Path(file))
            # Keep legacy anonymous PG collections. Never share cursors across audiences.
            cache_key = digest
            if rating != "PG" or token:
                audience = hashlib.sha256(token.encode()).hexdigest() if token else "public"
                cache_key = f"{digest}/{rating}/{audience}"
            row = db.execute("SELECT payload FROM collections WHERE sha=?", (cache_key,)).fetchone()
            state = json.loads(row[0]) if row else None
            if action == "lookup" and state and time.time() - state["fetched"] < TTL:
                return _summary(state, True)
            if action == "train":
                if not state or state["model"]["id"] != data.get("version"):
                    raise ValueError("Look up this collection before training.")
                state["trained"] = train(state["samples"])
                with db:
                    db.execute("UPDATE collections SET payload=? WHERE sha=?", (json.dumps(state), cache_key))
                return _summary(state, True)
            if time.monotonic() + 1 < _next_request:
                raise ValueError("Civitai rate limit reached. Retry in a minute.")
            if action == "more":
                if not state or not state["cursor"] or state["pages"] >= MAX_PAGES or state["model"]["id"] != data.get("version"):
                    raise ValueError("Collection changed or finished. Look up the model again.")
            else:
                state = dict(model=_version(digest, token), rating=rating, cursor=None, pages=0, received=0,
                             samples=[], fetched=int(time.time()))
            _page(state, token)
            state.pop("trained", None)
            with db:
                db.execute("INSERT OR REPLACE INTO collections VALUES(?,?)", (cache_key, json.dumps(state)))
            return _summary(state, False)
    finally:
        _busy.release()
