"""Versioned JSON transfers. Only application-owned tables and wildcard formats."""
from contextlib import closing
from datetime import datetime
import json
from pathlib import Path, PureWindowsPath
import re
import sqlite3

from ..ai.local_ai import manage_presets, manage_system_prompt, merge_presets
from ..prompts import snippets, wording
from .history import history, validate
from ..prompts.engine import TOKEN, WILDCARDS
from ..lora.lora_browser import collection, ensure_matches, set_original_url, set_personal_notes
from ..lora.lora_info import _plain
from .memory import _entry, memory
from ..shared.user_files import replace_file
from ..prompts.wildcard_readers import READERS, parse_options, wildcard_files, locate_list

FORMAT = "PromptEnvy/1"
MAX_BYTES = 64 * 1024 * 1024


def _file(root, filename):
    path = root / filename
    if (not isinstance(filename, str) or not re.fullmatch(r"[\w. /-]+", filename)
            or any(not part or part.startswith(".") or part.endswith((".", " "))
                   or PureWindowsPath(part).is_reserved() for part in filename.split("/"))
            or path.suffix not in READERS or root not in path.parents or path.resolve() != path):
        raise ValueError("Unsafe wildcard filename")
    return path


def _dependencies(pair, library, read):
    index = {item["name"]: item for item in library}
    selected = {}
    pending = [pair["positive"], pair["negative"]]
    while pending:
        for name in snippets.MACRO.findall(pending.pop()):
            if name not in index:
                raise ValueError(f"Missing snippet {name}")
            if name not in selected:
                selected[name] = index[name]
                pending.append(index[name]["text"])
    definitions = {name: item["text"] for name, item in selected.items()}
    pending = [snippets.expand(pair[side], definitions) for side in ("positive", "negative")]
    files = {}
    visited = set()
    while pending:
        for match in TOKEN.finditer(pending.pop()):
            name = match[1]
            if not name or name in visited:
                continue
            visited.add(name)
            filename, text = read(name)
            files[filename] = text
            pending.extend(parse_options(Path(filename).suffix, text, name))
    return list(selected.values()), files


def _initialize(paths):
    history(paths["history"], "GET", {"limit": "1"})
    memory(paths["memory"], {"action": "list", "scope": "global"})
    with closing(sqlite3.connect(paths["history"])) as db, db:
        db.row_factory = sqlite3.Row
        wording.rules(db)
        collection(db, {"operation": "list"})
        ensure_matches(db)
        db.execute("CREATE TABLE IF NOT EXISTS lora_words (name TEXT PRIMARY KEY, words TEXT NOT NULL)")


def export_data(paths, pair=None, root=WILDCARDS):
    root = root.resolve()
    items = snippets.library(paths["snippets"], {"action": "list"})["items"]
    if pair is not None:
        def read(name):
            folder, path = locate_list(root, name)
            filename = path.relative_to(folder).as_posix()
            return filename, _file(folder, filename).read_text(encoding="utf-8-sig")
        selected, files = _dependencies(pair, items, read)
        return dict(format=FORMAT, kind="prompt", templates=pair, snippets=selected, files=files)

    _initialize(paths)
    files = {}
    for path in wildcard_files(root):
        name = path.relative_to(root).as_posix()
        if any(part.startswith(".") for part in path.relative_to(root).parts):
            continue
        files[name] = _file(root, name).read_text(encoding="utf-8-sig")
    entries = history(paths["history"], "GET", {"export": "1"})["entries"]
    with closing(sqlite3.connect(paths["memory"])) as db:
        shelves = {key: json.loads(raw) for key, raw in db.execute("SELECT scope,entries FROM memory")}
    with closing(sqlite3.connect(paths["history"])) as db:
        db.row_factory = sqlite3.Row
        return dict(format=FORMAT, kind="backup", snippets=items, files=files, entries=entries,
                    memory=shelves, preferences=[list(r) for r in db.execute("SELECT * FROM preferences")],
                    rules=wording.rules(db), collection=collection(db, {"operation": "list"}),
                    words={n: json.loads(w) for n, w in db.execute("SELECT name,words FROM lora_words")},
                    aliases=[list(r) for r in db.execute("SELECT name,revision,alias FROM lora_aliases")],
                    notes=[list(r) for r in db.execute("SELECT name,revision,notes FROM lora_notes WHERE notes<>''")],
                    urls=[list(r) for r in db.execute("SELECT name,revision,url FROM lora_urls")],
                    presets=manage_presets(paths["presets"], {"action": "list"})["presets"],
                    system_prompt=manage_system_prompt(paths["system_prompt"], {"action": "load"})["prompt"])


def _restore_runs(db, data):
    """Add recorded runs and comparisons that aren't here yet."""
    for row in data["entries"]:
        payload = validate(row)
        datetime.strptime(row["created"], "%Y-%m-%d %H:%M:%S")
        if (not isinstance(row["run"], str) or len(row["run"]) != 32 or row["favorite"] not in (0, 1)
                or type(row["rating"]) is not int or not 0 <= row["rating"] <= 5
                or not isinstance(row["tags"], str) or len(row["tags"]) > 512):
            raise ValueError("Invalid history entry")
        db.execute("INSERT OR IGNORE INTO prompts(run,created,payload,favorite,rating,tags) VALUES(?,?,?,?,?,?)",
                   (row["run"], row["created"], json.dumps(payload), row["favorite"], row["rating"], row["tags"]))
    for a, b, winner in data["preferences"]:
        if winner not in (a, b) or a >= b:
            raise ValueError("Invalid comparison")
        db.execute("INSERT OR IGNORE INTO preferences VALUES(?,?,?)", (a, b, winner))


def _restore_memory(db, shelves):
    """Add memory entries that aren't here yet to each project's shelf."""
    for scope, items in shelves.items():
        if scope != "global" and not re.fullmatch(r"project/.{1,80}", scope):
            raise ValueError("Invalid memory scope")
        row = db.execute("SELECT entries FROM shelves.memory WHERE scope=?", (scope,)).fetchone()
        current = json.loads(row[0]) if row else []
        known = {item["id"] for item in current}
        for item in items:
            if not re.fullmatch("[0-9a-f]{32}", item["id"]):
                raise ValueError("Invalid memory ID")
            if item["id"] not in known:
                current.append(dict(_entry(item), id=item["id"]))
                known.add(item["id"])
        if len(current) > 100:
            raise ValueError(f"Too many memory entries in {scope}")
        db.execute("INSERT OR REPLACE INTO shelves.memory VALUES(?,?)", (scope, json.dumps(current)))


def _restore_lora_text(db, data):
    """Add notes and web pages for LoRAs that have none. Returns those kept because the local one differs."""
    skipped = []
    # Backups from before these were included don't have them.
    for key, table, column, label, save in (("notes", "lora_notes", "notes", "LoRA note", set_personal_notes),
                                            ("urls", "lora_urls", "url", "LoRA web page", set_original_url)):
        for name, revision, value in data.get(key, []):
            if not all(isinstance(x, str) for x in (name, revision, value)):
                raise ValueError(f"Invalid {label}")
            old = db.execute(f"SELECT {column} FROM {table} WHERE name=?", (name,)).fetchone()
            if not old or not old[0]:
                save(db, name, revision, value)
            elif old[0] != value:
                skipped.append(f"{label} {name}")
    return skipped


def _restore_ai(paths, data):
    """Add presets and the system prompt. Returns those kept because the local one differs."""
    skipped = ["AI preset " + name for name in merge_presets(paths["presets"], data.get("presets", []))]
    prompt = data.get("system_prompt")
    if prompt:
        old = manage_system_prompt(paths["system_prompt"], {"action": "load"})["prompt"]
        if not old:
            manage_system_prompt(paths["system_prompt"], {"action": "save", "prompt": prompt})
        elif old != prompt:
            skipped.append("system prompt")
    return skipped


def _restore_profile(db, data):
    """Add everything else a backup keeps in the databases. What is already here stays as it is."""
    _restore_runs(db, data)
    for rule in data["rules"]:
        if rule["side"] not in ("positive", "negative") or rule["kind"] not in ("prefer", "hide", "synonym"):
            raise ValueError("Invalid wording rule")
        a, b = rule["source"], rule["target"]
        if not wording.eligible(a) or not wording.eligible(b):
            raise ValueError("Invalid wording terms")
        db.execute("INSERT OR IGNORE INTO wording VALUES(?,?,?,?,?,?)",
                   (rule["side"], wording.normalize(a), wording.normalize(b), a, b, rule["kind"]))
    for path in data["collection"]["favorites"]:
        if not isinstance(path, str) or not 0 < len(path) <= 1024:
            raise ValueError("Invalid favorite")
        db.execute("INSERT OR IGNORE INTO lora_favorites VALUES(?)", (path,))
    if db.execute("SELECT count(*) FROM wording").fetchone()[0] > 500:
        raise ValueError("Vocabulary limit reached (500 rules)")
    for stack in data["collection"]["stacks"]:
        if not db.execute("SELECT 1 FROM lora_stacks WHERE name=?", (stack["name"],)).fetchone():
            collection(db, dict(operation="save", name=stack["name"], tags=stack["tags"]))
    for name, words in data["words"].items():
        if not isinstance(words, list) or len(words) > 32 or not all(_plain(w) for w in words):
            raise ValueError("Invalid trigger words")
        db.execute("INSERT OR IGNORE INTO lora_words VALUES(?,?)", (name, json.dumps(words)))
    for name, revision, alias in data["aliases"]:
        if not all(isinstance(x, str) for x in (name, revision, alias)):
            raise ValueError("Invalid LoRA alias")
        db.execute("INSERT OR IGNORE INTO lora_aliases VALUES(?,?,?)", (name, revision, alias))
    _restore_memory(db, data["memory"])


def _plan_files(root, files, portable):
    """Choose which wildcard files to write. A backup skips files that would replace or shadow local ones. A shared prompt can't."""
    planned, skipped = {}, []
    extensions = list(READERS)
    for name, text in files.items():
        path = _file(root, name)
        if not isinstance(text, str):
            raise ValueError("Invalid wildcard contents")
        if path.exists():
            if path.read_text(encoding="utf-8-sig") != text:
                if portable:
                    raise ValueError(f"Different local wildcard {name}. Rename it before importing.")
                skipped.append(name)
        elif any(path.with_suffix(ext).exists() for ext in extensions[extensions.index(path.suffix) + 1:]):
            if portable:
                raise ValueError(f"Import would shadow a local wildcard with {name}")
            skipped.append(name)
        else:
            if path in planned:
                raise ValueError("Duplicate wildcard filename")
            planned[path] = text
    return planned, skipped


def _check_dependencies(root, data):
    """A shared prompt must bring exactly the snippets and wildcards it uses."""
    files = data["files"]

    def read(name):
        for ext in READERS:
            filename = name + ext
            if filename in files:
                return filename, files[filename]
            if _file(root, filename).exists():
                raise ValueError(f"Local wildcard shadows {name}")
        raise ValueError(f"Missing wildcard {name}")

    pair = data["templates"]
    if any(not isinstance(pair[k], str) or len(pair[k]) > 65536 for k in ("positive", "negative")):
        raise ValueError("Invalid templates")
    selected, required = _dependencies(pair, data["snippets"], read)
    if len(selected) != len(data["snippets"]) or files != required:
        raise ValueError("Unexpected prompt dependencies")


def _restore_snippets(db, rows, portable):
    """Add missing snippets. Returns those kept because a different local one has the same name."""
    skipped = []
    for row in rows:
        old = db.execute("SELECT body FROM snippets WHERE name=?", (row[0],)).fetchone()
        if old and old[0] != row[1]:
            if portable:
                raise ValueError(f"Different local snippet {row[0]}")
            skipped.append("snippet " + row[0])
        db.execute("INSERT OR IGNORE INTO snippets VALUES(?,?,?,?)", row)
    return skipped


def restore(paths, data, root=WILDCARDS):
    """Import a shared prompt or a backup. Either everything is added or nothing is, and local data is never replaced."""
    if data["format"] != FORMAT or data["kind"] not in ("prompt", "backup"):
        raise ValueError("Unknown transfer format")
    portable = data["kind"] == "prompt"
    root = root.resolve()
    planned, skipped = _plan_files(root, data["files"], portable)
    rows = [snippets.validate(item) for item in data["snippets"]]
    if portable:
        _check_dependencies(root, data)
    else:
        _initialize(paths)
    snippets.library(paths["snippets"], {"action": "list"})
    created = []
    ai_files = {} if portable else {path: path.read_bytes() if path.exists() else None
                                    for path in (paths["presets"], paths["system_prompt"])}
    try:
        primary = paths["snippets" if portable else "history"]
        with closing(sqlite3.connect(primary)) as db, db:
            db.execute("PRAGMA foreign_keys=ON")
            if not portable:
                db.execute("ATTACH DATABASE ? AS library", (str(paths["snippets"]),))
                db.execute("ATTACH DATABASE ? AS shelves", (str(paths["memory"]),))
            db.execute("BEGIN IMMEDIATE")
            skipped += _restore_snippets(db, rows, portable)
            if not portable:
                _restore_profile(db, data)
                skipped += _restore_lora_text(db, data)
            # Files come last, inside the transaction, so a failed write also undoes the database changes.
            for path, text in planned.items():
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open("x", encoding="utf-8", newline="") as stream:
                    created.append(path)
                    stream.write(text)
            if not portable:
                skipped += _restore_ai(paths, data)
    except Exception:
        for path, content in ai_files.items():
            if content is None:
                path.unlink(missing_ok=True)
            elif path.read_bytes() != content:
                replace_file(path, content)
        for path in created:
            path.unlink(missing_ok=True)
        raise
    return {"created": len(created), "skipped": skipped}
