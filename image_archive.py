"""Per-profile image imports and persistent history previews."""
from contextlib import closing
import hashlib
from io import BytesIO
import json
import re
import sqlite3

from PIL import Image, ImageOps


def preview(raw):
    try:
        with Image.open(BytesIO(raw)) as image:
            if image.format not in ("PNG", "JPEG", "WEBP") or image.width * image.height > 64_000_000:
                raise ValueError("Choose a PNG, JPEG or WebP under 64 megapixels.")
            width, height = image.size
            reduced = ImageOps.exif_transpose(image)
            reduced.thumbnail((1024, 1024))
            reduced = reduced.convert("RGBA" if "A" in reduced.getbands() or "transparency" in reduced.info else "RGB")
            result = BytesIO()
            reduced.save(result, "WEBP", quality=70)
            return width, height, result.getvalue()
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError("Could not decode the image.") from exc


def schema(db):
    db.execute("""CREATE TABLE IF NOT EXISTS image_previews
               (digest TEXT PRIMARY KEY, webp BLOB NOT NULL)""")


def save_import(path, raw, name, metadata):
    digest = hashlib.sha256(raw).hexdigest()
    width, height, webp = preview(raw)
    with closing(sqlite3.connect(path)) as db, db:
        schema(db)
        db.execute("""CREATE TABLE IF NOT EXISTS imports
                   (digest TEXT PRIMARY KEY, name TEXT, width INTEGER, height INTEGER,
                    metadata TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP)""")
        db.execute("INSERT OR IGNORE INTO image_previews VALUES (?,?)", (digest, webp))
        db.execute("INSERT OR IGNORE INTO imports(digest,name,width,height,metadata) VALUES (?,?,?,?,?)",
                   (digest, name[:255], width, height, json.dumps(metadata, ensure_ascii=False)))
    return {"digest": digest}


def list_imports(path, query, page):
    if not path.exists():
        return {"items": [], "more": False}
    with closing(sqlite3.connect(path)) as db:
        db.row_factory = sqlite3.Row
        clause = " AND ".join("instr(lower(name || ' ' || digest || ' ' || metadata), ?) > 0"
                              for _ in query.split()) or "1"
        rows = db.execute(f"""SELECT digest,name,width,height,created FROM imports WHERE {clause}
                             ORDER BY created DESC, rowid DESC LIMIT 25 OFFSET ?""",
                          (*query.lower().split(), page * 24)).fetchall()
        return {"items": [dict(row) for row in rows[:24]], "more": len(rows) > 24}


def read_preview(path, digest):
    if not re.fullmatch(r"[0-9a-f]{64}", digest) or not path.exists():
        return None
    with closing(sqlite3.connect(path)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='image_previews'").fetchone():
            return None
        row = db.execute("SELECT webp FROM image_previews WHERE digest=?", (digest,)).fetchone()
        return row[0] if row else None


def archive_history(db, images):
    import folder_paths
    from pathlib import Path

    schema(db)
    for item in images:
        if item.get("type") != "temp":
            continue
        try:
            root = Path(folder_paths.get_temp_directory()).resolve()
            path = (root / item["subfolder"].replace("\\", "/") / item["filename"]).resolve()
            if root not in path.parents:
                continue
            with path.open("rb") as stream:
                raw = stream.read(64 * 1024 * 1024 + 1)
            if len(raw) > 64 * 1024 * 1024:
                continue
            digest = hashlib.sha256(raw).hexdigest()
            if not db.execute("SELECT 1 FROM image_previews WHERE digest=?", (digest,)).fetchone():
                _, _, webp = preview(raw)
                db.execute("INSERT OR IGNORE INTO image_previews VALUES (?,?)", (digest, webp))
            item["archive"] = digest
        except (OSError, ValueError):
            continue
