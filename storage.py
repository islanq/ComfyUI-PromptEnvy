"""Resolve per-profile database paths and read portable prompt files."""
import csv
import io
import json
import re
from pathlib import Path


def database(manager, request, kind):
    profile = manager.get_request_user_filepath(request, None, create_dir=False)
    if not profile:
        raise ValueError("ComfyUI profile unavailable")
    root = Path(profile).resolve()
    setting = f"PromptEnvy.Storage.{kind.title()}Directory"
    directory = manager.settings.get_settings(request).get(setting, "")
    if not isinstance(directory, str):
        raise ValueError("Invalid storage folder")
    parts = (directory.strip() or "PromptEnvy").replace("\\", "/").rstrip("/").split("/")
    if any(not part or part.endswith((".", " ")) or re.search(r'[<>:"|?*\x00-\x1f]', part)
           for part in parts):
        raise ValueError("Choose a relative folder inside your ComfyUI user directory")
    path = root.joinpath(*parts, kind + ".sqlite3")
    if path.resolve() != path or root not in path.parents:
        raise ValueError("Storage folders cannot use symlinks or leave the user directory")
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def boolean(value):
    if value in (True, 1, "1", "true", "True", "yes"):
        return True
    if value in (False, 0, "0", "false", "False", "no", ""):
        return False
    raise ValueError("Expected true or false")


def records(data, kind):
    name, text = data.get("filename"), data.get("content")
    if not isinstance(name, str) or not isinstance(text, str) or len(text) > 8388608:
        raise ValueError("Select a UTF-8 file up to 8 MiB")
    text = text.lstrip("\ufeff")
    suffix = Path(name).suffix.lower()
    if suffix == ".json":
        rows = json.loads(text)
        if isinstance(rows, dict):
            rows = rows.get("entries" if kind == "history" else "items", [rows])
    elif suffix == ".jsonl":
        rows = [json.loads(line) for line in text.splitlines() if line.strip()]
    elif suffix == ".csv":
        try:
            rows = list(csv.DictReader(io.StringIO(text, newline=""), strict=True))
        except csv.Error as exc:
            raise ValueError("Invalid CSV") from exc
    elif suffix in (".txt", ".md"):
        stem = re.sub(r"[^A-Za-z0-9_]+", "_", Path(name).stem).strip("_")[:64] or "snippet"
        rows = ([{"name": stem, "text": text}] if kind == "snippets" else
                [{"positive": line.strip()} for line in text.splitlines() if line.strip()])
    else:
        raise ValueError("Use JSON, JSONL, CSV, TXT or Markdown")
    if not isinstance(rows, list) or not rows or len(rows) > 10000:
        raise ValueError("Expected 1 to 10,000 records")
    for index, row in enumerate(rows, 1):
        if not isinstance(row, dict) or None in row:
            raise ValueError(f"Invalid record {index}")
        row["favorite"] = boolean(row.get("favorite", False))
        if kind == "history":
            if not isinstance(row.get("positive"), str):
                raise ValueError(f"Missing positive prompt in record {index}")
            row.setdefault("negative", "")
            row.setdefault("templates", {
                side: row.get(side + "_template", row[side]) for side in ("positive", "negative")
            })
            for key in ("locked", "cleanup"):
                row[key] = boolean(row.get(key, False))
            for key in ("seed", "rating"):
                value = row.setdefault(key, 0)
                if isinstance(value, str):
                    row[key] = int(value or 0)
        yield row
