"""Per-ComfyUI-user prompt history. Connections are scoped to one request."""
import json
import hashlib
from datetime import datetime
from .storage import records
from .dashboard import dashboard, alternatives, prompt_texts
from .wording import manage as manage_wording
import sqlite3
from contextlib import closing


def validate_snapshot(data):
    """Accept only editable Director fields, without resolving files on import."""
    import re
    from .director import _literal, _seed, mapping_table

    if (not isinstance(data, dict) or data.get("version") != 1 or
            len(json.dumps(data, ensure_ascii=False).encode()) > 512 * 1024):
        raise ValueError("Invalid or oversized Director snapshot")

    def text(item, key, limit=65536):
        if not isinstance(item, dict):
            raise ValueError("Invalid snapshot row")
        value = _literal(item, key)
        if len(value) > limit:
            raise ValueError("Snapshot field too long")
        return value

    def rows(key, limit):
        items = data.get(key, [])
        if not isinstance(items, list) or len(items) > limit:
            raise ValueError(f"Invalid snapshot {key}")
        return items

    names = set()
    def row_name(row):
        name = text(row, "name").strip()
        if not re.fullmatch(r"[A-Za-z_]\w*", name) or name in names:
            raise ValueError("Invalid or duplicate snapshot name")
        names.add(name)
        return name

    group = text(data, "director").strip()
    if not group:
        raise ValueError("Missing director name")
    result = dict(version=1, director=group, family=text(data, "family"), definitions=[],
                  mappings=[], clients=[], values={})
    values = data.get("values", {})
    for item in rows("definitions", 64):
        name = row_name(item)
        definition = dict(name=name, template=text(item, "template"), roll=_seed(item.get("roll", 0)))
        if "locked" in item:
            definition["locked"] = text(item, "locked")
        result["definitions"].append(definition)
        result["values"][name] = text(values, name)
    for item in rows("mappings", 256):
        name = text(item, "name")
        if type(item.get("disabled", False)) is not bool:
            raise ValueError("Invalid mapping state")
        weight = item.get("weight", 1)
        if (item.get("disabled") or "source" in item) and weight is None:
            weight = 1
        if type(weight) not in (int, float) or not -1000 <= weight <= 1000:
            raise ValueError("Invalid snapshot weight")
        mapping = dict(name=name, family=text(item, "family"),
            path=text(item, "path"), disabled=item.get("disabled") is True,
            weight=weight)
        if "source" in item:
            mapping["source"] = text(item, "source")
        result["mappings"].append(mapping)
    mapping_table(result, client=True)
    for item in rows("clients", 256):
        name = row_name(item)
        mode = item.get("seed_mode")
        if mode not in ("inherit", "derived", "fixed", "offset"):
            raise ValueError("Invalid client seed mode")
        result["clients"].append(dict(name=name, template=text(item, "template"), family=text(item, "family"),
            seed_mode=mode, seed_value=_seed(item.get("seed_value")), seed=_seed(item.get("seed")),
            resolved=text(item, "resolved")))
    if "original" in data:
        result["original"] = {side: text(data["original"], side) for side in ("positive", "negative")}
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
    from .recipes import parse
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


def history(path, method, data):
    if not isinstance(data, dict):
        raise ValueError("Invalid history request")
    if method == "POST" and data.get("action") in ("lora_duplicates", "lora_duplicates_status"):
        from .lora_catalog import duplicate_scan
        return duplicate_scan(start=data["action"] == "lora_duplicates")
    with closing(sqlite3.connect(path)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("""CREATE TABLE IF NOT EXISTS prompts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created TEXT DEFAULT CURRENT_TIMESTAMP,
            run TEXT UNIQUE NOT NULL, payload TEXT NOT NULL, favorite INTEGER DEFAULT 0,
            rating INTEGER DEFAULT 0, tags TEXT DEFAULT '')""")
        db.execute("""CREATE TABLE IF NOT EXISTS preferences (
            first TEXT REFERENCES prompts(run) ON DELETE CASCADE,
            second TEXT REFERENCES prompts(run) ON DELETE CASCADE,
            winner TEXT NOT NULL, PRIMARY KEY(first,second))""")
        db.execute("CREATE INDEX IF NOT EXISTS preference_winners ON preferences(winner)")
        if method == "POST" and data.get("action") == "personal_train":
            from .intelligence import personal
            return personal(db, data.get("side"))
        if method == "POST" and data.get("action") == "lora_collection":
            from .lora_browser import collection
            return collection(db, data)
        if method == "POST" and data.get("action") == "lora_lookup":
            import folder_paths
            from .lora_lookup import lookup
            return lookup(db, folder_paths, data)
        if method == "POST" and data.get("action") == "lora_usage":
            import folder_paths
            from .lora_browser import usage
            return usage(db, folder_paths)
        if method == "POST" and data.get("action") == "lora_versions":
            import folder_paths
            from .lora_browser import version_matches
            return version_matches(db, folder_paths, data.get("versions"))
        if method == "POST" and data.get("action") == "lora_catalog":
            import folder_paths
            from .lora_browser import describe
            return describe(db, folder_paths, data.get("names"))
        if method == "POST" and data.get("action") == "lora_info":
            import folder_paths
            from .lora_info import inspect_lora
            return inspect_lora(db, data, folder_paths)
        if method == "POST" and data.get("action") == "wording":
            return manage_wording(db, data)
        if method == "POST" and data.get("action") == "alternatives":
            return alternatives(db, data)
        if method == "GET" and data.get("texts") == "1":
            return prompt_texts(db)
        if method == "GET" and data.get("dashboard") == "1":
            return dashboard(db, data)
        if method == "POST" and data.get("action") == "preference":
            return preference(db, data)
        if method == "GET" and data.get("export") == "1":
            entries = []
            for row in db.execute("SELECT * FROM prompts ORDER BY id"):
                entry = dict(row)
                entry.update(json.loads(entry.pop("payload")))
                entries.append(entry)
            return {"entries": entries}
        if method == "POST" and data.get("action") == "import":
            for row in records(data, "history"):
                payload = json.dumps(validate(row), ensure_ascii=False)
                run = row.get("run") or hashlib.sha256(payload.encode()).hexdigest()[:32]
                tags, rating = row.get("tags", ""), row.get("rating", 0)
                if not isinstance(run, str) or len(run) != 32:
                    raise ValueError("Invalid run ID")
                if (not isinstance(tags, str) or len(tags) > 512 or type(rating) is not int
                        or not 0 <= rating <= 5):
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
        if method == "POST" and data.get("action") == "remove_image":
            run = data.get("run")
            if not isinstance(run, str) or len(run) != 32:
                raise ValueError("Invalid run")
            image = validate_context({"images": [data.get("image")]})["images"][0]
            image.pop("archive", None)
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT payload FROM prompts WHERE run=?", (run,)).fetchone()
            if not row:
                return {"updated": False}
            payload = json.loads(row["payload"])
            context = payload.get("context", {})
            images = context.get("images", [])
            remaining = [item for item in images if {k: v for k, v in item.items() if k != "archive"} != image]
            if len(remaining) != len(images):
                context["images"] = remaining
                payload.setdefault("removed_images", []).append(image)
                db.execute("UPDATE prompts SET payload=? WHERE run=?",
                           (json.dumps(payload, ensure_ascii=False), run))
            return {"updated": True}
        if method == "POST" and data.get("action") == "context":
            run = data.get("run")
            if not isinstance(run, str) or len(run) != 32:
                raise ValueError("Invalid run")
            context = validate_context(data.get("context"))
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT payload FROM prompts WHERE run=?", (run,)).fetchone()
            if not row:
                return {"updated": False}
            payload = json.loads(row["payload"])
            removed = payload.get("removed_images", [])
            context["images"] = [
                image for image in context["images"]
                if {k: v for k, v in image.items() if k != "archive"} not in removed
            ]
            if any(image.get("type") == "temp" for image in context["images"]):
                from .image_archive import archive_history
                archive_history(db, context["images"])
            # Cached main outputs can share a run ID while a client branch changes.
            previous = payload.get("context", {}).get("snapshot")
            snapshot = context.get("snapshot")
            if previous and not snapshot:
                return {"updated": False}
            if previous and previous != snapshot:
                identity = json.dumps([run, snapshot], sort_keys=True, ensure_ascii=False)
                run = hashlib.sha256(identity.encode()).hexdigest()[:32]
                db.execute("INSERT OR IGNORE INTO prompts(run,payload) VALUES (?,?)", (run, row["payload"]))
            if snapshot and payload.get("locked") and "original" in snapshot:
                payload["templates"] = snapshot["original"]
            payload["context"] = context
            db.execute("UPDATE prompts SET payload=? WHERE run=?",
                       (json.dumps(payload, ensure_ascii=False), run))
            return {"updated": True}
        if method == "POST":
            payload = json.dumps(validate(data), ensure_ascii=False)
            run = data.get("run")
            if not isinstance(run, str) or len(run) != 32:
                raise ValueError("Invalid run")
            db.execute("INSERT OR IGNORE INTO prompts(run,payload) VALUES (?,?)", (run, payload))
            return {"saved": True}
        if method in ("PATCH", "DELETE"):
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
                if (type(favorite) is not bool or type(rating) is not int or not 0 <= rating <= 5
                        or not isinstance(tags, str) or len(tags) > 512):
                    raise ValueError("Invalid annotations")
                result = db.execute("UPDATE prompts SET favorite=?, rating=?, tags=? WHERE id=?",
                                    (favorite, rating, tags.strip(), identifier))
            if not result.rowcount:
                raise ValueError("Entry no longer exists")
            return {"updated": True}

        term = data.get("q", "").strip().lower()
        db.create_function("fold", 1, str.lower)
        if method == "GET" and data.get("count") == "1":
            if len(term) > 1024:
                raise ValueError("History search is too long")
            count = db.execute("""SELECT count(*) FROM prompts
                WHERE instr(fold(tags), ?) OR instr(fold(payload), ?)""", (term, term)).fetchone()[0]
            return {"count": count}
        rows = db.execute("""SELECT prompts.*,
            EXISTS(SELECT 1 FROM preferences WHERE winner=prompts.run) AS preferred
            FROM prompts WHERE favorite >= ?
            AND (instr(fold(tags), ?) OR instr(fold(payload), ?))
            ORDER BY id DESC LIMIT 21 OFFSET ?""",
                          (int(data.get("favorites") == "1"), term, term,
                           max(0, min(int(data.get("offset", 0)), 10**9)))).fetchall()
        entries = []
        for row in rows[:20]:
            entry = dict(row)
            entry.update(json.loads(entry.pop("payload")))
            entries.append(entry)
        return {"entries": entries, "more": len(rows) > 20}
