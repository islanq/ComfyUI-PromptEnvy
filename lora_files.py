"""Exact copies among the installed LoRAs, and moving LoRA files to the Recycle Bin."""
import json
import os
from pathlib import Path
import subprocess
import sys

from .lora_browser import _revision, collection, ensure_matches
from .lora_catalog import EXTENSIONS, fingerprints, stem
from .loras import TAG
from .user_files import recycle


def _file(folders, name):
    # Deleting needs the exact listed name. A near match could be another file.
    path = folders.get_full_path("loras", name) if name in folders.get_filename_list("loras") else None
    if not path:
        raise ValueError("This LoRA is no longer in your folders. Check for new files.")
    return Path(path)


def _identity(path):
    """Links and overlapping folders can list one file under several names. Deleting one name would lose the only file."""
    stat = path.stat()
    return (stat.st_dev, stat.st_ino) if stat.st_ino else path.resolve()


def _companions(folder):
    """The pictures, notes and metadata in a folder, listed under the LoRA whose name they start with."""
    names = sorted(entry.name for entry in os.scandir(folder) if entry.is_file())
    found = {stem(name).casefold(): [] for name in names if Path(name).suffix.casefold() in EXTENSIONS}
    for name in names:
        if Path(name).suffix.casefold() in EXTENSIONS:
            continue
        # Try the longest name first: light.v2.json belongs to light.v2, not to light.
        owner = name.casefold()
        while "." in owner:
            owner = owner.rpartition(".")[0]
            if owner in found:
                found[owner].append(name)
                break
    return found


def reveal(folders, name):
    """Show a LoRA in the file manager of the computer running ComfyUI."""
    path = _file(folders, name)
    if os.name == "nt":
        # Explorer needs the quotes after the comma, which a list of arguments would not give.
        command = f'explorer /select,"{path}"'
    else:
        command = ["open", "-R", str(path)] if sys.platform == "darwin" else ["xdg-open", str(path.parent)]
    try:
        subprocess.Popen(command)
    except OSError as error:
        raise ValueError("Could not open the folder.") from error


def copies(folders):
    """Group separate files with the same content, using the fingerprints of earlier scans."""
    groups, indexed, companions = [], 0, {}
    for names in fingerprints(folders).values():
        indexed += len(names)
        files = {}
        for name in names:
            try:
                path = _file(folders, name)
                stat = path.stat()
                files.setdefault(_identity(path), dict(name=name, bytes=stat.st_size, modified=stat.st_mtime_ns // 1000000, folder=str(path.parent)))
            except (OSError, ValueError):
                continue
        if len(files) > 1:
            for copy in files.values():
                folder = copy["folder"]
                if folder not in companions:
                    companions[folder] = _companions(folder)
                copy["beside"] = companions[folder].get(stem(Path(copy["name"]).name).casefold(), [])
            groups.append(list(files.values()))
    groups.sort(key=lambda group: group[0]["bytes"] * (len(group) - 1), reverse=True)
    return dict(groups=groups, indexed=indexed, total=len(folders.get_filename_list("loras")), recycles=os.name == "nt")


def _move_saved(db, folders, old, new):
    """Give the kept copy what was saved for the deleted one, unless it has its own."""
    ensure_matches(db)
    revision = json.dumps(_revision(_file(folders, new)))
    db.execute("DELETE FROM lora_notes WHERE name=? AND notes=''", (new,))
    for table in ("lora_notes", "lora_urls", "lora_aliases", "lora_samples", "lora_matches"):
        db.execute(f"DELETE FROM {table} WHERE name=? AND revision!=?", (new, revision))
        db.execute(f"UPDATE OR IGNORE {table} SET name=?, revision=? WHERE name=?", (new, revision, old))
    old, new = old.replace("\\", "/"), new.replace("\\", "/")
    db.execute("CREATE TABLE IF NOT EXISTS lora_words (name TEXT PRIMARY KEY, words TEXT NOT NULL)")
    db.execute("UPDATE OR IGNORE lora_words SET name=? WHERE name=?", (new, old))
    stacks = collection(db, {"operation": "list"})["stacks"]
    db.execute("UPDATE OR IGNORE lora_favorites SET path=? WHERE path=?", (new, old))
    db.execute("DELETE FROM lora_favorites WHERE path=?", (old,))

    def rename(match):
        if stem(match["name"].replace("\\", "/")) != stem(old):
            return match[0]
        start, end = (match.start("name") - match.start(), match.end("name") - match.start())
        return match[0][:start] + new + match[0][end:]

    for stack in stacks:
        tags = [TAG.sub(rename, tag) for tag in stack["tags"]]
        if tags != stack["tags"]:
            db.execute("UPDATE lora_stacks SET tags=? WHERE name=?", (json.dumps(tags), stack["name"]))


def delete(db, folders, data):
    """Delete one LoRA. With keep, only while that other copy still has the same content."""
    name, keep = data.get("name"), data.get("keep")
    path = _file(folders, name)
    if keep is not None:
        same = any(name in names and keep in names for names in fingerprints(folders).values())
        if not same or _identity(path) == _identity(_file(folders, keep)):
            raise ValueError("These files are no longer separate, identical copies. Scan again.")
    try:
        recycle([path])
    except OSError as error:
        raise ValueError("Could not delete this LoRA. ComfyUI or another program may be using it. Free VRAM and try again.") from error
    if keep is not None:
        _move_saved(db, folders, name, keep)
    return dict(deleted=name)
