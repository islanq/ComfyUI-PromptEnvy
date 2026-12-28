"""Profile-local session scratchpad and named persistent memory shelves."""
import json
import sqlite3
import threading
import uuid
from contextlib import closing

_sessions = {}
_lock = threading.Lock()


def _text(value, limit=65536):
    if not isinstance(value, str) or len(value) > limit:
        raise ValueError(f"Expected text up to {limit} characters")
    return value


def _entry(data):
    name = _text(data.get("name"), 100).strip()
    kind, value = data.get("kind"), data.get("value")
    if not name:
        raise ValueError("Give this entry a name")
    if kind in ("snippet", "pick"):
        if not _text(value).strip():
            raise ValueError("Enter some text")
    elif kind == "preview":
        if not isinstance(value, dict) or type(value.get("seed")) is not int or not 0 <= value["seed"] < 2**53:
            raise ValueError("Invalid preview seed")
        for pair in (value, value.get("templates")):
            if not isinstance(pair, dict):
                raise ValueError("Missing prompt pair")
            for side in ("positive", "negative"):
                _text(pair.get(side))
    elif kind == "variables":
        if not isinstance(value, list) or not 1 <= len(value) <= 64:
            raise ValueError("Add Director variables first")
        for item in value:
            if not isinstance(item, dict) or not _text(item.get("name"), 64).strip():
                raise ValueError("Name each variable first")
            _text(item.get("template"))
            if "locked" in item:
                _text(item["locked"])
            if type(item.get("roll", 0)) is not int or not 0 <= item.get("roll", 0) < 2**53:
                raise ValueError("Invalid variable roll")
    else:
        raise ValueError("Unknown memory type")
    entry = dict(id=uuid.uuid4().hex, name=name, kind=kind, value=value)
    if len(json.dumps(entry, ensure_ascii=False)) > 300000:
        raise ValueError("Memory entry too large")
    return entry


def _change(items, data):
    action = data.get("action")
    if action == "list":
        return items
    if action == "delete":
        return [item for item in items if item["id"] != data.get("id")]
    if action != "add":
        raise ValueError("Unknown memory operation")
    entry = _entry(data)
    if len(items) >= 100:
        raise ValueError("Remove an entry first (100 per scope)")
    return [entry, *items]


def memory(path, data):
    if not isinstance(data, dict):
        raise ValueError("Expected a memory request")
    scope = data.get("scope")
    if scope == "session":
        with _lock:
            items = _sessions.get(path, [])
            if data.get("action") == "recent":
                recent = data.get("picks")
                if not isinstance(recent, list) or len(recent) > 64:
                    raise ValueError("Invalid recent picks")
                picks = [_entry(dict(item, kind="pick")) for item in recent if isinstance(item, dict)]
                # Recent picks rotate independently of manually saved items.
                unique = {}
                for item in picks + [i for i in items if i["kind"] == "pick"]:
                    unique.setdefault((item["name"], item["value"]), item)
                saved = [i for i in items if i["kind"] != "pick"]
                _sessions[path] = saved + list(unique.values())[:20]
                return {}
            if data.get("action") == "add":
                if data.get("kind") == "pick":
                    data = dict(data, kind="snippet")
                saved = _change([i for i in items if i["kind"] != "pick"], data)
                items = saved + [i for i in items if i["kind"] == "pick"]
            else:
                items = _change(items, data)
            _sessions[path] = items
            return {"items": items}
    if scope == "project":
        project = _text(data.get("project"), 80).strip()
        if not project:
            raise ValueError("Enter a project name")
        scope = "project/" + project
    elif scope != "global":
        raise ValueError("Choose a memory scope")
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS memory (scope TEXT PRIMARY KEY, entries TEXT)")
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT entries FROM memory WHERE scope=?", (scope,)).fetchone()
        items = _change(json.loads(row[0]) if row else [], data)
        if data.get("action") != "list":
            db.execute("INSERT OR REPLACE INTO memory VALUES (?,?)", (scope, json.dumps(items)))
        return {"items": items}
