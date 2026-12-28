"""Opt-in Civitai prompt collections by model family, training vaults, votes and the embeddings trained from them."""
from contextlib import closing
import hashlib
import json
import math
import secrets
import sqlite3
import threading
import time
from urllib.parse import urlencode

from . import embedding
from ..lora.lora_lookup import _fetch

API = "https://civitai.com/api/v1/"
RATINGS = {"PG": 1, "PG-13": 2, "R": 4, "X": 8, "XXX": 16}
# Civitai base model names behind each family. Labels match modelFamily() in recommendations.js.
FAMILIES = {
    "Krea2": ("Krea 2", "Krea 2 Turbo"),
    "Flux 1": ("Flux.1 D", "Flux.1 S", "Flux.1 Krea"),
    "Flux 2": ("Flux.2 D", "Flux.2 Klein 9B", "Flux.2 Klein 9B-base", "Flux.2 Klein 4B", "Flux.2 Klein 4B-base"),
    "Qwen Image": ("Qwen",),
    "Z-Image": ("ZImageTurbo", "ZImageBase"),
    "MOSS": ("MOSS Image", "MOSS Image Turbo"),
    "Illustrious": ("Illustrious", "NoobAI"),
    "Pony": ("Pony",),
    "SDXL": ("SDXL 1.0", "SDXL Lightning", "SDXL Hyper", "SDXL Turbo"),
    "SD 1.x": ("SD 1.4", "SD 1.5", "SD 1.5 LCM", "SD 1.5 Hyper"),
}
SORTS = ("Most Collected", "Most Reactions")
PAGE_SIZE = 200
MAX_PAGES = 20
GALLERY = 24
# Promoted prompts count three times in training, downvoted ones a quarter and omitted ones not at all.
VOTES = {1: 3, 0: 1, -1: .25, -2: 0}
_busy = threading.Lock()
_next_request = 0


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


def _text(value, limit=16384):
    return value.strip()[:limit] if isinstance(value, str) else ""


def _count(value):
    return value if type(value) is int and value > 0 else 0


def _loras(meta):
    resources = meta.get("civitaiResources")
    loras = {}
    for resource in resources if isinstance(resources, list) else []:
        if not isinstance(resource, dict) or resource.get("type") != "lora":
            continue
        key, weight = resource.get("modelVersionId"), resource.get("weight")
        if type(key) is not int or key <= 0:
            continue
        if type(weight) not in (int, float) or not -100 <= weight <= 100 or not math.isfinite(weight):
            weight = None
        if key not in loras or weight is not None:
            loras[key] = weight
    return list(loras.items())[:64]


def _sample(item, bases, tags, maximum):
    """One image with a prompt that really matches the search, or None."""
    if (not isinstance(item, dict) or type(item.get("id")) is not int or item.get("type", "image") != "image"
            or item.get("baseModel") not in bases):
        return None
    level = item.get("browsingLevel")
    if type(level) is not int or level not in RATINGS.values() or level > maximum:
        return None
    found = item.get("tags")
    found = {tag.get("id") for tag in found if isinstance(tag, dict)} if isinstance(found, list) else set()
    meta = item.get("meta")
    positive = _text(meta.get("prompt")) if isinstance(meta, dict) else ""
    if not positive or not found.issuperset(tags):
        return None
    url = _text(item.get("url"), 1024)
    stats = item.get("stats") if isinstance(item.get("stats"), dict) else {}
    return dict(image=item["id"], positive=positive, author=_text(item.get("username"), 256), level=level,
                url=url if url.startswith("https://image.civitai.com/") else "", base=item["baseModel"],
                likes=sum(_count(stats.get(key)) for key in ("likeCount", "heartCount", "laughCount", "cryCount")),
                loras=json.dumps(_loras(meta)))


def _open(path):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("""CREATE TABLE IF NOT EXISTS sets(
        id INTEGER PRIMARY KEY, family TEXT NOT NULL, tags TEXT NOT NULL, rating TEXT NOT NULL, sort TEXT NOT NULL,
        audience TEXT NOT NULL, cursor TEXT, pages INTEGER DEFAULT 0, received INTEGER DEFAULT 0, fetched INTEGER,
        changed INTEGER DEFAULT 1, trained TEXT, vectors BLOB, UNIQUE(family, tags, rating, sort, audience))""")
    db.execute("""CREATE TABLE IF NOT EXISTS prompts(
        collection INTEGER NOT NULL REFERENCES sets(id) ON DELETE CASCADE, image INTEGER NOT NULL, positive TEXT NOT NULL,
        author TEXT, level INTEGER, url TEXT, base TEXT, likes INTEGER, loras TEXT, vote INTEGER DEFAULT 0,
        PRIMARY KEY(collection, image))""")
    if "kind" not in {column["name"] for column in db.execute("PRAGMA table_info(sets)")}:
        with db:
            db.execute("ALTER TABLE sets ADD COLUMN kind TEXT NOT NULL DEFAULT 'search'")
            db.execute("ALTER TABLE sets ADD COLUMN name TEXT NOT NULL DEFAULT ''")
            db.execute("ALTER TABLE sets ADD COLUMN vaults TEXT NOT NULL DEFAULT '[]'")
    return db


def _family(db, row):
    """A search has one family. Merged collections and vaults have one when all their prompts share it."""
    if row["kind"] == "search":
        return row["family"]
    bases = {base for base, in db.execute("SELECT DISTINCT base FROM prompts WHERE collection=? AND vote>-2", (row["id"],))}
    return next((family for family, names in FAMILIES.items() if bases and bases.issubset(names)), "Mixed")


def _create(db, kind, name, rating="", vaults="[]"):
    name = _text(name, 80)
    if not name:
        raise ValueError("Enter a name.")
    # The random audience keeps these apart, since only searches are looked up by their settings.
    return db.execute("INSERT INTO sets(family, tags, rating, sort, audience, kind, name, vaults) VALUES('Mixed','[]',?,'',?,?,?,?)",
                      (rating, secrets.token_hex(8), kind, name, vaults)).lastrowid


def _touch(db, number):
    """Mark a collection as changed since training, along with every collection that trains with it."""
    db.execute("UPDATE sets SET changed=1 WHERE id=? OR EXISTS(SELECT 1 FROM json_each(vaults) WHERE value=?)", (number, number))


def _merge(db, data):
    numbers = data.get("ids")
    if not isinstance(numbers, list) or not 2 <= len(numbers) <= 50 or len(set(map(str, numbers))) != len(numbers):
        raise ValueError("Choose at least two collections to merge.")
    rows = [_set(db, dict(id=number)) for number in numbers]
    vaults = sorted({vault for row in rows for vault in json.loads(row["vaults"])})
    rating = max((row["rating"] for row in rows), key=lambda rating: RATINGS.get(rating, 0))
    with db:
        number = _create(db, "merged", data.get("name"), rating, json.dumps(vaults))
        for row in rows:
            # An image found twice keeps its first vote.
            db.execute("""INSERT INTO prompts SELECT ?, image, positive, author, level, url, base, likes, loras, vote
                FROM prompts WHERE collection=? ON CONFLICT DO UPDATE SET vote=excluded.vote WHERE vote=0""", (number, row["id"]))
        db.execute("UPDATE sets SET received=?, fetched=? WHERE id=?", (sum(row["received"] for row in rows), int(time.time()), number))
    return number


def _save(db, row, data):
    """Copy a prompt into a vault as a promoted one, or take it out again."""
    vault = _set(db, dict(id=data.get("vault")))
    if vault["kind"] != "vault" or type(data.get("saved")) is not bool:
        raise ValueError("Choose a training vault.")
    with db:
        if data["saved"]:
            db.execute("""INSERT OR IGNORE INTO prompts SELECT ?, image, positive, author, level, url, base, likes, loras, 1
                FROM prompts WHERE collection=? AND image=?""", (vault["id"], row["id"], data.get("image")))
        else:
            db.execute("DELETE FROM prompts WHERE collection=? AND image=?", (vault["id"], data.get("image")))
        _touch(db, vault["id"])
    return vault["id"]


def _summary(db, row):
    counts = dict(db.execute("SELECT vote, COUNT(*) FROM prompts WHERE collection=? GROUP BY vote", (row["id"],)))
    trained = json.loads(row["trained"]) if row["trained"] else None
    extra = db.execute("""SELECT COUNT(DISTINCT positive) FROM prompts WHERE vote>-2 AND collection IN (SELECT value FROM json_each(?))
        AND image NOT IN (SELECT image FROM prompts WHERE collection=?)""", (row["vaults"], row["id"])).fetchone()[0]
    authors = [count for count, in db.execute("""SELECT COUNT(*) FROM prompts WHERE collection=? AND vote>-2 AND author!=''
        GROUP BY author ORDER BY 1 DESC""", (row["id"],))]
    return dict(id=row["id"], creators=len(authors), busiest=round(authors[0] / sum(authors), 3) if authors else 0, kind=row["kind"], name=row["name"], vaults=json.loads(row["vaults"]), extra=extra,
                family=_family(db, row), tags=json.loads(row["tags"]), rating=row["rating"], sort=row["sort"],
                pages=row["pages"], received=row["received"], fetched=row["fetched"], prompts=sum(counts.values()),
                promoted=counts.get(1, 0), downvoted=counts.get(-1, 0), omitted=counts.get(-2, 0),
                more=bool(row["cursor"]) and row["pages"] < MAX_PAGES, changed=bool(row["changed"]),
                trained=trained and {key: trained[key] for key in ("prompts", "phrases", "dimensions", "score", "common", "when")})


def _page(db, row, token):
    """Fetch and store the next page of a collection."""
    maximum = RATINGS[row["rating"]]
    tags = [number for _, number in json.loads(row["tags"])]
    params = dict(baseModels=",".join(FAMILIES[row["family"]]), sort=row["sort"], limit=PAGE_SIZE, type="image",
                  withMeta="true", withTags="true", browsingLevel=2 * maximum - 1)
    if tags:
        params["tags"] = ",".join(map(str, tags))
    if row["cursor"]:
        params["cursor"] = row["cursor"]
    page = _get("images?" + urlencode(params), token)
    items = page.get("items")
    if not isinstance(items, list) or len(items) > PAGE_SIZE:
        raise ValueError("Unexpected Civitai image collection")
    samples = [sample for item in items if (sample := _sample(item, FAMILIES[row["family"]], tags, maximum))]
    metadata = page.get("metadata")
    cursor = metadata.get("nextCursor") if isinstance(metadata, dict) else None
    if not isinstance(cursor, str) or len(cursor) > 2048 or cursor == row["cursor"] or not items:
        cursor = None
    with db:
        # Keep the votes on images collected before.
        db.executemany("""INSERT INTO prompts(collection, image, positive, author, level, url, base, likes, loras)
            VALUES(:collection, :image, :positive, :author, :level, :url, :base, :likes, :loras)
            ON CONFLICT DO UPDATE SET likes=excluded.likes, url=excluded.url""",
                       [dict(sample, collection=row["id"]) for sample in samples])
        db.execute("UPDATE sets SET cursor=?, pages=pages+1, received=received+?, fetched=? WHERE id=?",
                   (cursor, len(items), int(time.time()), row["id"]))
        _touch(db, row["id"])


def _collect(db, data):
    from ..scripting.script_civitai import key, tag_ids

    token = data.get("token", "")
    if not isinstance(token, str) or len(token) > 512 or any(not 33 <= ord(c) <= 126 for c in token):
        raise ValueError("Invalid Civitai API key")
    # Never share cursors or account-only results between keys.
    audience = hashlib.sha256(token.encode()).hexdigest() if token else ""
    if "id" in data:
        row = _set(db, data)
        if row["audience"] != audience:
            raise ValueError("This collection was started with a different Civitai API key. Start a new one.")
        if not row["cursor"] or row["pages"] >= MAX_PAGES:
            raise ValueError("Nothing more to collect here.")
    else:
        names = data.get("tags", [])
        if (data.get("family") not in FAMILIES or data.get("rating") not in RATINGS or data.get("sort") not in SORTS
                or not isinstance(names, list) or len(names) > 8 or not all(isinstance(name, str) for name in names)):
            raise ValueError("Choose a family, up to 8 tags, a rating and an order.")
        tags = sorted({(key(name), tag_ids([name])[0]) for name in names})
        values = (data["family"], json.dumps(tags), data["rating"], data["sort"], audience)
        row = db.execute("SELECT * FROM sets WHERE family=? AND tags=? AND rating=? AND sort=? AND audience=?", values).fetchone()
        if row:
            return row["id"]
    if not _busy.acquire(blocking=False):
        raise ValueError("Another community lookup is running. Try again shortly.")
    try:
        if time.monotonic() + 1 < _next_request:
            raise ValueError("Civitai rate limit reached. Retry in a minute.")
        if not row:
            # Nothing is kept when the first page fails.
            with db:
                number = db.execute("INSERT INTO sets(family, tags, rating, sort, audience) VALUES(?,?,?,?,?)", values).lastrowid
            try:
                _page(db, _set(db, dict(id=number)), token)
            except Exception:
                with db:
                    db.execute("DELETE FROM sets WHERE id=?", (number,))
                raise
            return number
        _page(db, row, token)
        return row["id"]
    finally:
        _busy.release()


def _set(db, data):
    row = db.execute("SELECT * FROM sets WHERE id=?", (data.get("id"),)).fetchone() if type(data.get("id")) is int else None
    if not row:
        raise ValueError("This collection no longer exists.")
    return row


def _gallery(db, row, data):
    """One page of the images behind a collection, within the current rating."""
    maximum = RATINGS.get(data.get("rating"), 1)
    where, values = "collection=? AND level<=?", [row["id"], maximum]
    vote, query, offset = data.get("vote"), data.get("query", ""), data.get("offset", 0)
    if type(offset) is not int or offset < 0 or not isinstance(query, str):
        raise ValueError("Invalid gallery request")
    if vote in VOTES:
        where += " AND vote=?"
        values.append(vote)
    for term in query.split()[:8]:
        where += " AND instr(lower(positive), ?)"
        values.append(term.lower())
    total = db.execute(f"SELECT COUNT(*) FROM prompts WHERE {where}", values).fetchone()[0]
    rows = db.execute(f"""SELECT image, positive, author, level, url, base, likes, vote,
        EXISTS(SELECT 1 FROM prompts saved WHERE saved.collection=? AND saved.image=prompts.image) saved FROM prompts
        WHERE {where} ORDER BY likes DESC, image LIMIT ? OFFSET ?""", (data.get("vault"), *values, GALLERY, offset))
    return dict(total=total, items=[dict(item) for item in rows])


def _train(db, row):
    votes, authors, loras, images, omitted = {}, {}, {}, set(), set()
    bases = FAMILIES.get(_family(db, row), ())
    for number in (row["id"], *json.loads(row["vaults"])):
        for item in db.execute("SELECT image, positive, author, vote, base, loras FROM prompts WHERE collection=? ORDER BY image", (number,)):
            weight = VOTES[item["vote"]]
            # Leaving a prompt out here also keeps a vault from bringing it back.
            if item["positive"] in omitted:
                continue
            # Repeated prompts count once, with their best vote.
            votes[item["positive"]] = max(votes.get(item["positive"], 0), weight)
            authors.setdefault(item["positive"], item["author"])
            if weight and item["base"] in bases and item["image"] not in images:
                images.add(item["image"])
                for version, strength in json.loads(item["loras"]):
                    loras.setdefault(version, []).append(strength)
        if number == row["id"]:
            omitted = {text for text, weight in votes.items() if not weight}
    texts = {text: weight for text, weight in votes.items() if weight}
    trained, vectors = embedding.train(texts, authors)
    trained["when"] = int(time.time())
    trained["loras"] = []
    for version in sorted(loras, key=lambda version: (-len(loras[version]), version))[:10]:
        known = [weight for weight in loras[version] if weight is not None]
        trained["loras"].append(dict(version=version, images=len(loras[version]), recorded=len(known),
                                     mean=round(sum(known) / len(known), 3) if known else None))
    with db:
        db.execute("UPDATE sets SET trained=?, vectors=?, changed=0 WHERE id=?", (json.dumps(trained), vectors, row["id"]))


def community(path, data):
    if not isinstance(data, dict):
        raise ValueError("Expected a community request")
    action = data.get("action")
    with closing(_open(path)) as db:
        if action == "list":
            return dict(families=list(FAMILIES), sorts=SORTS, sets=[
                _summary(db, row) for row in db.execute("SELECT * FROM sets ORDER BY id DESC")])
        if action == "collect":
            return _summary(db, _set(db, dict(id=_collect(db, data))))
        if action == "merge":
            return _summary(db, _set(db, dict(id=_merge(db, data))))
        if action == "new_vault":
            with db:
                number = _create(db, "vault", data.get("name"))
            return _summary(db, _set(db, dict(id=number)))
        row = _set(db, data)
        if action == "save":
            return _summary(db, _set(db, dict(id=_save(db, row, data))))
        if action == "gallery":
            return _gallery(db, row, data)
        if action == "embedding":
            if not row["trained"]:
                raise ValueError("Train this collection first.")
            family = _family(db, row)
            return dict(json.loads(row["trained"]), id=row["id"], name=row["name"], family=family, base=FAMILIES.get(family, ("",))[0],
                        tags=json.loads(row["tags"]), vectors=embedding.encode(row["vectors"]))
        if action == "vote":
            if type(data.get("vote")) is not int or data["vote"] not in VOTES:
                raise ValueError("Invalid vote")
            with db:
                db.execute("UPDATE prompts SET vote=? WHERE collection=? AND image=?", (data["vote"], row["id"], data.get("image")))
                _touch(db, row["id"])
        elif action == "vaults":
            chosen = data.get("vaults")
            if (row["kind"] == "vault" or not isinstance(chosen, list)
                    or any(_set(db, dict(id=number))["kind"] != "vault" for number in chosen)):
                raise ValueError("Choose training vaults for a collection.")
            with db:
                db.execute("UPDATE sets SET vaults=?, changed=1 WHERE id=?", (json.dumps(sorted(set(chosen))), row["id"]))
        elif action == "train":
            _train(db, row)
        elif action == "delete":
            with db:
                _touch(db, row["id"])
                db.execute("""UPDATE sets SET vaults=(SELECT json_group_array(value) FROM json_each(vaults) WHERE value!=?)
                    WHERE EXISTS(SELECT 1 FROM json_each(vaults) WHERE value=?)""", (row["id"], row["id"]))
                db.execute("DELETE FROM sets WHERE id=?", (row["id"],))
            return {}
        else:
            raise ValueError("Unknown community request")
        return _summary(db, _set(db, data))
