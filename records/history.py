"""Per-ComfyUI-user prompt history. Connections are scoped to one request."""
import json
import hashlib
import re
from datetime import datetime
from .storage import records
from .dashboard import dashboard, alternatives, prompt_texts
from ..comfy_nodes.director import _literal, _seed, mapping_table
from ..prompts.wording import manage as manage_wording
import sqlite3
from contextlib import closing


def _text(item, key, limit=65536):
    if not isinstance(item, dict):
        raise ValueError("Invalid snapshot row")
    value = _literal(item, key)
    if len(value) > limit:
        raise ValueError("Snapshot field too long")
    return value


def _rows(data, key, limit):
    items = data.get(key, [])
    if not isinstance(items, list) or len(items) > limit:
        raise ValueError(f"Invalid snapshot {key}")
    return items


def _snapshot_name(row, names):
    """The name of a variable or client. Both share one set of names."""
    name = _text(row, "name").strip()
    if not re.fullmatch(r"[A-Za-z_]\w*", name) or name in names:
        raise ValueError("Invalid or duplicate snapshot name")
    names.add(name)
    return name


def _snapshot_definition(item, names):
    name = _snapshot_name(item, names)
    definition = dict(name=name, template=_text(item, "template"), roll=_seed(item.get("roll", 0)))
    if "locked" in item:
        definition["locked"] = _text(item, "locked")
    return definition


def _snapshot_mapping(item):
    name = _text(item, "name")
    if type(item.get("disabled", False)) is not bool:
        raise ValueError("Invalid mapping state")
    weight = item.get("weight", 1)
    if (item.get("disabled") or "source" in item) and weight is None:
        weight = 1
    if type(weight) not in (int, float) or not -1000 <= weight <= 1000:
        raise ValueError("Invalid snapshot weight")
    mapping = dict(name=name, family=_text(item, "family"), path=_text(item, "path"),
                   disabled=item.get("disabled") is True, weight=weight)
    if "source" in item:
        mapping["source"] = _text(item, "source")
    return mapping


def _snapshot_client(item, names):
    name = _snapshot_name(item, names)
    mode = item.get("seed_mode")
    if mode not in ("inherit", "derived", "fixed", "offset"):
        raise ValueError("Invalid client seed mode")
    return dict(name=name, template=_text(item, "template"), family=_text(item, "family"),
                seed_mode=mode, seed_value=_seed(item.get("seed_value")), seed=_seed(item.get("seed")),
                resolved=_text(item, "resolved"))


def validate_snapshot(data):
    """Accept only editable Director fields, without resolving files on import."""
    if (not isinstance(data, dict) or data.get("version") != 1 or
            len(json.dumps(data, ensure_ascii=False).encode()) > 512 * 1024):
        raise ValueError("Invalid or oversized Director snapshot")
    group = _text(data, "director").strip()
    if not group:
        raise ValueError("Missing director name")
    result = dict(version=1, director=group, family=_text(data, "family"), definitions=[],
                  mappings=[], clients=[], values={})
    names = set()
    values = data.get("values", {})
    for item in _rows(data, "definitions", 64):
        definition = _snapshot_definition(item, names)
        result["definitions"].append(definition)
        result["values"][definition["name"]] = _text(values, definition["name"])
    result["mappings"] = [_snapshot_mapping(item) for item in _rows(data, "mappings", 256)]
    mapping_table(result, client=True)
    result["clients"] = [_snapshot_client(item, names) for item in _rows(data, "clients", 256)]
    if "original" in data:
        result["original"] = {side: _text(data["original"], side) for side in ("positive", "negative")}
    return result


def validate_context(value):
    if not isinstance(value, dict):
        raise ValueError("Invalid generation details")
    result = {}
    if "snapshot" in value:
        result["snapshot"] = validate_snapshot(value["snapshot"])
    for key in ("models", "loras", "clips", "images"):
        if key == "clips" and key not in value:
            continue
        items = value.get(key, [])
        if not isinstance(items, list) or len(items) > 64:
            raise ValueError("Invalid generation details")
        result[key] = []
        for item in items:
            if key != "images":
                if not isinstance(item, str) or not 0 < len(item) <= 1024:
                    raise ValueError("Invalid loader name")
                result[key].append(item)
                continue
            if not isinstance(item, dict):
                raise ValueError("Invalid output image")
            name, folder = item.get("filename"), item.get("subfolder", "")
            if (not isinstance(name, str) or not 0 < len(name) <= 255
                    or not isinstance(folder, str) or len(folder) > 1024
                    or "/" in name or chr(92) in name or name in (".", "..")
                    or folder.startswith(("/", chr(92))) or ":" in folder + name
                    or ".." in folder.replace(chr(92), "/").split("/")
                    or chr(0) in folder + name):
                raise ValueError("Invalid output image path")
            image = {"filename": name, "subfolder": folder}
            if item.get("type") == "temp":
                image["type"] = "temp"
            digest = item.get("archive")
            if isinstance(digest, str) and re.fullmatch(r"[0-9a-f]{64}", digest):
                image["archive"] = digest
            result[key].append(image)
    return result


def validate(item):
    if not isinstance(item, dict) or not isinstance(item.get("templates"), dict):
        raise ValueError("Expected a prompt pair")
    for pair in (item, item["templates"]):
        for key in ("positive", "negative"):
            if not isinstance(pair.get(key), str) or len(pair[key]) > 65536:
                raise ValueError("Invalid prompt text")
    if type(item.get("seed")) is not int or not 0 <= item["seed"] < 2**53:
        raise ValueError("Invalid seed")
    if any(type(item.get(key)) is not bool for key in ("locked", "cleanup")):
        raise ValueError("Invalid prompt settings")
    from ..prompts.recipes import parse
    if item.get("recipe"):
        parse(item["recipe"])
    payload = {key: item[key] for key in ("positive", "negative", "templates", "seed", "locked", "cleanup", "recipe") if key in item}
    if "context" in item:
        payload["context"] = validate_context(item["context"])
    if "picks" in item:
        picks = item["picks"]
        if not isinstance(picks, dict):
            raise ValueError("Invalid wildcard picks")
        payload["picks"] = {}
        for side in ("positive", "negative"):
            values = picks.get(side, [])
            if (not isinstance(values, list) or len(values) > 32 or
                    any(not isinstance(pair, list) or len(pair) != 2 or
                        any(not isinstance(s, str) or len(s) > 128 for s in pair) for pair in values)):
                raise ValueError("Invalid wildcard picks")
            payload["picks"][side] = values
    return payload


def preference(db, data):
    pair = data.get("pair")
    if (not isinstance(pair, list) or len(pair) != 2 or
            any(not isinstance(run, str) or len(run) != 32 for run in pair) or pair[0] == pair[1]):
        raise ValueError("Select two different history entries")
    key = sorted(pair)
    db.execute("BEGIN IMMEDIATE")
    rows = db.execute("SELECT payload FROM prompts WHERE run IN (?,?)", key).fetchall()
    if len(rows) != 2 or len({json.loads(row["payload"])["seed"] for row in rows}) != 1:
        raise ValueError("Select two saved entries with the same seed")
    if "winner" in data:
        winner = data["winner"]
        if winner is None:
            db.execute("DELETE FROM preferences WHERE first=? AND second=?", key)
        elif winner in pair:
            db.execute("INSERT OR REPLACE INTO preferences VALUES (?,?,?)", (*key, winner))
        else:
            raise ValueError("Winner must belong to the comparison")
    row = db.execute("SELECT winner FROM preferences WHERE first=? AND second=?", key).fetchone()
    return {"winner": row["winner"] if row else None}


def entry(row):
    """A saved prompt as the history window reads it: its columns and payload in one object."""
    fields = dict(row)
    fields.update(json.loads(fields.pop("payload")))
    return fields


def run_id(data):
    run = data.get("run")
    if not isinstance(run, str) or len(run) != 32:
        raise ValueError("Invalid run")
    return run


def read_payload(db, run):
    row = db.execute("SELECT payload FROM prompts WHERE run=?", (run,)).fetchone()
    return json.loads(row["payload"]) if row else None


def locked_payload(db, run):
    """Read a run's payload for editing, or None if the run is gone.

    Takes the write lock first, so another request can't change the payload before it is saved.
    """
    db.execute("BEGIN IMMEDIATE")
    return read_payload(db, run)


def save_payload(db, run, payload):
    db.execute("UPDATE prompts SET payload=? WHERE run=?", (json.dumps(payload, ensure_ascii=False), run))


def without_archive(image):
    """An image record without its archived copy, to compare records of the same picture."""
    return {key: value for key, value in image.items() if key != "archive"}


def create_tables(db):
    db.execute("""CREATE TABLE IF NOT EXISTS prompts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created TEXT DEFAULT CURRENT_TIMESTAMP,
        run TEXT UNIQUE NOT NULL, payload TEXT NOT NULL, favorite INTEGER DEFAULT 0,
        rating INTEGER DEFAULT 0, tags TEXT DEFAULT '')""")
    # Deleting a prompt also deletes the comparisons it took part in.
    db.execute("""CREATE TABLE IF NOT EXISTS preferences (
        first TEXT REFERENCES prompts(run) ON DELETE CASCADE,
        second TEXT REFERENCES prompts(run) ON DELETE CASCADE,
        winner TEXT NOT NULL, PRIMARY KEY(first,second))""")
    db.execute("CREATE INDEX IF NOT EXISTS preference_winners ON preferences(winner)")


def valid_annotations(rating, tags):
    return type(rating) is int and 0 <= rating <= 5 and isinstance(tags, str) and len(tags) <= 512


def add_run(db, run, payload):
    """Save a new run. A run that is already saved stays as it is."""
    db.execute("INSERT OR IGNORE INTO prompts(run,payload) VALUES (?,?)",
               (run, json.dumps(payload, ensure_ascii=False)))


def save_run(db, data):
    payload = validate(data)
    add_run(db, run_id(data), payload)
    return {"saved": True}


def import_runs(db, data):
    """Add every record in an exported file, or none if one is invalid. Known runs are skipped."""
    for row in records(data, "history"):
        payload = json.dumps(validate(row), ensure_ascii=False)
        # Records without a run ID get one from their content, so importing them twice adds them once.
        run = row.get("run") or hashlib.sha256(payload.encode()).hexdigest()[:32]
        tags, rating = row.get("tags", ""), row.get("rating", 0)
        if not isinstance(run, str) or len(run) != 32:
            raise ValueError("Invalid run ID")
        if not valid_annotations(rating, tags):
            raise ValueError("Expected tags and a rating from 0 to 5")
        created = row.get("created") or None
        if created is not None:
            if not isinstance(created, str):
                raise ValueError("Invalid timestamp")
            datetime.strptime(created, "%Y-%m-%d %H:%M:%S")
        db.execute("""INSERT OR IGNORE INTO prompts
            (run,payload,favorite,rating,tags,created)
            VALUES (?,?,?,?,?,coalesce(?,CURRENT_TIMESTAMP))""",
                   (run, payload, row["favorite"], rating, tags, created))
    return {"changed": db.total_changes}


def remove_image(db, data):
    """Take an image out of a run and remember it, so later generation details don't add it back."""
    run = run_id(data)
    image = without_archive(validate_context({"images": [data.get("image")]})["images"][0])
    payload = locked_payload(db, run)
    if payload is None:
        return {"updated": False}
    context = payload.get("context", {})
    images = context.get("images", [])
    remaining = [item for item in images if without_archive(item) != image]
    if len(remaining) != len(images):
        context["images"] = remaining
        payload.setdefault("removed_images", []).append(image)
        save_payload(db, run, payload)
    return {"updated": True}


def update_context(db, data):
    """Add the models, images and Director settings of a finished job to its run."""
    run = run_id(data)
    context = validate_context(data.get("context"))
    payload = locked_payload(db, run)
    if payload is None:
        return {"updated": False}
    previous = payload.get("context", {}).get("snapshot")
    snapshot = context.get("snapshot")
    if previous and not snapshot:
        return {"updated": False}
    if previous and previous != snapshot:
        # Cached main outputs can share a run ID while a client branch changes.
        # Record the new settings as a run of their own.
        identity = json.dumps([run, snapshot], sort_keys=True, ensure_ascii=False)
        run = hashlib.sha256(identity.encode()).hexdigest()[:32]
        add_run(db, run, payload)
        # It may exist already, with its own list of removed images.
        payload = read_payload(db, run)
    removed = payload.get("removed_images", [])
    context["images"] = [image for image in context["images"] if without_archive(image) not in removed]
    # ComfyUI clears its temp folder, so keep a copy of previews stored there.
    if any(image.get("type") == "temp" for image in context["images"]):
        from .image_archive import archive_history
        archive_history(db, context["images"])
    if snapshot and payload.get("locked") and "original" in snapshot:
        payload["templates"] = snapshot["original"]
    payload["context"] = context
    save_payload(db, run, payload)
    return {"updated": True}


def change_entry(db, method, data):
    """Delete an entry, or save its favorite mark, rating and tags."""
    identifier = data.get("id")
    if type(identifier) is not int or not 0 < identifier < 2**63:
        raise ValueError("Invalid entry")
    if "run" in data:
        row = db.execute("SELECT run FROM prompts WHERE id=?", (identifier,)).fetchone()
        if not row or row["run"] != data["run"]:
            raise ValueError("History changed. Reopen the history window.")
    if method == "DELETE":
        result = db.execute("DELETE FROM prompts WHERE id=?", (identifier,))
    else:
        favorite, rating, tags = (data.get(k) for k in ("favorite", "rating", "tags"))
        if type(favorite) is not bool or not valid_annotations(rating, tags):
            raise ValueError("Invalid annotations")
        result = db.execute("UPDATE prompts SET favorite=?, rating=?, tags=? WHERE id=?",
                            (favorite, rating, tags.strip(), identifier))
    if not result.rowcount:
        raise ValueError("Entry no longer exists")
    return {"updated": True}


def search(db, data):
    """Count the entries that contain a text in any letter case, or return one page of 20, newest first."""
    term = data.get("q", "").strip().lower()
    # SQLite's own lower() only handles ASCII letters.
    db.create_function("fold", 1, str.lower)
    if data.get("count") == "1":
        if len(term) > 1024:
            raise ValueError("History search is too long")
        count = db.execute("""SELECT count(*) FROM prompts
            WHERE instr(fold(tags), ?) OR instr(fold(payload), ?)""", (term, term)).fetchone()[0]
        return {"count": count}
    # The 21st row only shows whether there is another page.
    rows = db.execute("""SELECT prompts.*,
        EXISTS(SELECT 1 FROM preferences WHERE winner=prompts.run) AS preferred
        FROM prompts WHERE favorite >= ?
        AND (instr(fold(tags), ?) OR instr(fold(payload), ?))
        ORDER BY id DESC LIMIT 21 OFFSET ?""",
                      (int(data.get("favorites") == "1"), term, term,
                       max(0, min(int(data.get("offset", 0)), 10**9)))).fetchall()
    return {"entries": [entry(row) for row in rows[:20]], "more": len(rows) > 20}


def read_history(db, data):
    if data.get("texts") == "1":
        return prompt_texts(db)
    if data.get("dashboard") == "1":
        return dashboard(db, data)
    if data.get("export") == "1":
        return {"entries": [entry(row) for row in db.execute("SELECT * FROM prompts ORDER BY id")]}
    return search(db, data)


def train_personal(db, data):
    from .intelligence import personal
    return personal(db, data.get("side"))


def lora_request(db, data):
    """LoRA details are kept beside the history because they build on what it recorded."""
    from ..lora import lora_browser
    action = data["action"]
    if action == "lora_collection":
        return lora_browser.collection(db, data)
    import folder_paths
    if action == "lora_usage":
        return lora_browser.usage(db, folder_paths)
    if action == "lora_versions":
        return lora_browser.version_matches(db, folder_paths, data.get("versions"))
    if action == "lora_catalog":
        return lora_browser.describe(db, folder_paths, data.get("names"))
    if action == "lora_info":
        from ..lora.lora_info import inspect_lora
        return inspect_lora(db, data, folder_paths)
    if action == "lora_delete":
        from ..lora.lora_files import delete
        return delete(db, folder_paths, data)
    from ..lora.lora_lookup import lookup
    return lookup(db, folder_paths, data)


# What a POST request can ask for. Without one of these actions it saves a new run.
ACTIONS = {
    "import": import_runs,
    "context": update_context,
    "remove_image": remove_image,
    "preference": preference,
    "alternatives": alternatives,
    "wording": manage_wording,
    "personal_train": train_personal,
    **dict.fromkeys(("lora_collection", "lora_usage", "lora_versions", "lora_catalog", "lora_info", "lora_lookup",
                     "lora_delete"),
                    lora_request),
}


def history(path, method, data):
    """Answer one request from the history route. An error undoes everything the request changed."""
    if not isinstance(data, dict):
        raise ValueError("Invalid history request")
    action = data.get("action") if method == "POST" else None
    if action in ("lora_duplicates", "lora_duplicates_status"):
        # The scan covers the whole machine and has its own database.
        from ..lora.lora_catalog import duplicate_scan
        return duplicate_scan(start=action == "lora_duplicates")
    if action == "lora_copies":
        import folder_paths
        from ..lora.lora_files import copies
        return copies(folder_paths)
    if action == "lora_links":
        import folder_paths
        from ..lora.lora_files import links
        return links(folder_paths, data.get("name"))
    with closing(sqlite3.connect(path)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        create_tables(db)
        if method == "POST":
            run_action = ACTIONS.get(action, save_run) if isinstance(action, str) else save_run
            return run_action(db, data)
        if method in ("PATCH", "DELETE"):
            return change_entry(db, method, data)
        return read_history(db, data)
