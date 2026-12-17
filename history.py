"""Per-ComfyUI-user prompt history. Connections are scoped to one request."""
import json
import sqlite3
from contextlib import closing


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
    return {key: item[key] for key in ("positive", "negative", "templates", "seed", "locked", "cleanup")}


def history(path, method, data):
    if not isinstance(data, dict):
        raise ValueError("Invalid history request")
    with closing(sqlite3.connect(path)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("""CREATE TABLE IF NOT EXISTS prompts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created TEXT DEFAULT CURRENT_TIMESTAMP,
            run TEXT UNIQUE NOT NULL, payload TEXT NOT NULL, favorite INTEGER DEFAULT 0,
            rating INTEGER DEFAULT 0, tags TEXT DEFAULT '')""")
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
        rows = db.execute("""SELECT * FROM prompts WHERE favorite >= ?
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
