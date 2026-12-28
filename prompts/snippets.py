"""User-scoped snippet library and deterministic, bounded macro expansion."""
import json
import re
import sqlite3
from contextlib import closing

from .engine import LIMIT, without_comments
from ..records.storage import records

NAME = r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}"
MACRO = re.compile(r"\{\{@(" + NAME + r")\}\}")


def expand(text, definitions):
    remaining = 512
    size = len(text)

    def visit(value, stack):
        def replace(match):
            nonlocal remaining, size
            key = match[1]
            if key in stack:
                raise ValueError("Circular macro: " + " → ".join((*stack, key)))
            if key not in definitions:
                raise ValueError(f"Unknown macro: {key}")
            body = definitions[key]
            remaining -= 1
            size += len(body) - len(match[0])
            if remaining < 0 or size > LIMIT or len(stack) >= 16:
                raise ValueError("Macro expansion limit exceeded")
            return visit(body, (*stack, key))
        return MACRO.sub(replace, without_comments(value))

    return visit(text, ())


def decode(raw):
    if not isinstance(raw, str) or len(raw) > 524288:
        raise ValueError("Invalid macro definitions")
    values = json.loads(raw)
    if not isinstance(values, dict) or any(
        not re.fullmatch(NAME, k) or not isinstance(v, str) for k, v in values.items()
    ):
        raise ValueError("Invalid macro definitions")
    return values


def validate(item):
    if not isinstance(item, dict):
        raise ValueError("Expected a snippet")
    name, text = item.get("name"), item.get("text")
    category, favorite = item.get("category", ""), item.get("favorite", False)
    if not isinstance(name, str) or not re.fullmatch(NAME, name):
        raise ValueError("Use a short name such as studio_light (letters, digits, dots, _ or -)")
    if not isinstance(text, str) or not text.strip() or len(text) > 16384:
        raise ValueError("Snippet text must contain 1 to 16,384 characters")
    if not isinstance(category, str) or len(category) > 80 or type(favorite) is not bool:
        raise ValueError("Invalid category or favorite")
    return name, text, category.strip(), favorite


def library(path, data):
    if not isinstance(data, dict):
        raise ValueError("Invalid request")
    action = data.get("action")
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS snippets(
            name TEXT PRIMARY KEY, body TEXT, category TEXT, favorite INTEGER)""")
        if action == "delete":
            name = data.get("name")
            if not isinstance(name, str) or not db.execute(
                    "DELETE FROM snippets WHERE name=?", (name,)).rowcount:
                raise ValueError("Snippet no longer exists")
        elif action == "save":
            row = validate(data.get("item"))
            if data.get("update") is True:
                if not db.execute("UPDATE snippets SET body=?,category=?,favorite=? WHERE name=?",
                                  (*row[1:], row[0])).rowcount:
                    raise ValueError("Snippet no longer exists")
            elif not db.execute("INSERT OR IGNORE INTO snippets VALUES (?,?,?,?)", row).rowcount:
                raise ValueError("Name already exists. Select the saved snippet to edit it.")
        elif action == "import":
            items = list(records(data, "snippets")) if "content" in data else data.get("items")
            if not isinstance(items, list) or not items:
                raise ValueError("Expected a JSON array of snippets")
            db.executemany("INSERT OR IGNORE INTO snippets VALUES (?,?,?,?)", map(validate, items))
        elif action != "list":
            raise ValueError("Unknown library operation")
        rows = db.execute("SELECT * FROM snippets ORDER BY favorite DESC, name COLLATE NOCASE")
        return {"changed": db.total_changes, "items": [
            dict(name=n, text=t, category=c, favorite=bool(f)) for n, t, c, f in rows]}
