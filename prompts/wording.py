"""Directional wording choices stored in the active history database."""
import re

PLAIN = re.compile(r"[\w][\w '’-]{0,95}")


def normalize(tag):
    return " ".join(tag.casefold().replace("_", " ").split())


def eligible(tag):
    return PLAIN.fullmatch(tag) and "__" not in tag and normalize(tag)


def rules(db, side=None):
    db.execute("""CREATE TABLE IF NOT EXISTS wording (
        side TEXT, source_key TEXT, target_key TEXT, source TEXT, target TEXT, kind TEXT,
        PRIMARY KEY(side, source_key, target_key))""")
    return [dict(row) for row in db.execute("""SELECT side,source,target,kind FROM wording
        WHERE (? IS NULL OR side=?) ORDER BY side,source_key,target_key""", (side, side))]


def manage(db, data):
    current = rules(db)
    operation = data.get("operation")
    if operation == "list":
        return {"rules": current}
    if operation not in ("save", "remove", "import"):
        raise ValueError("Unknown vocabulary operation")
    items = data.get("rules")
    if not isinstance(items, list) or not 1 <= len(items) <= (500 if operation == "import" else 1):
        raise ValueError("Expected up to 500 vocabulary rules")
    for item in items:
        if not isinstance(item, dict) or item.get("side") not in ("positive", "negative"):
            raise ValueError("Choose a prompt side")
        side, kind = item["side"], item.get("kind")
        if kind not in ("prefer", "synonym", "hide"):
            raise ValueError("Invalid wording preference")
        source, target = item.get("source"), item.get("target")
        if not all(isinstance(t, str) and eligible(t.strip()) for t in (source, target)):
            raise ValueError("Enter plain phrases of up to 96 characters")
        key = (side, normalize(source), normalize(target))
        if key[1] == key[2]:
            raise ValueError("Choose two different phrases")
        if operation == "remove":
            db.execute("DELETE FROM wording WHERE side=? AND source_key=? AND target_key=?", key)
        else:
            sql = ("INSERT OR IGNORE" if operation == "import" else "INSERT OR REPLACE")
            db.execute(sql + " INTO wording VALUES (?,?,?,?,?,?)", (*key, source.strip(), target.strip(), kind))
    result = rules(db)
    if len(result) > 500:
        raise ValueError("Vocabulary limit reached (500 rules)")
    return {"rules": result, "changed": db.total_changes}
