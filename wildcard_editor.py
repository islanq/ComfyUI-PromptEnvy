"""Edit existing wildcard lists with optimistic concurrency checks."""
import hashlib
import os
import tempfile
from threading import Lock

from .wildcard_readers import parse_options, locate_list
from .engine import LIMIT, TOKEN, WILDCARDS, resolve

_lock = Lock()


def edit_list(data, root=WILDCARDS):
    if not isinstance(data, dict):
        raise ValueError("Expected a wildcard request")
    name = data.get("name")
    if (not isinstance(name, str) or not TOKEN.fullmatch(f"__{name}__")
            or "__" in name or any(part in ("", ".", "..") for part in name.split("/"))):
        raise ValueError("Invalid list name")
    root = root.resolve()
    with _lock:
        folder, path = locate_list(root, name)
        if path.resolve() != path or not path.is_file() or folder not in path.parents:
            raise ValueError("Choose an existing list")
        if path.stat().st_size > LIMIT * 4:
            raise ValueError("List too large for editing")
        raw = path.read_bytes()
        revision = hashlib.sha256(path.suffix.encode() + raw).hexdigest()
        action = data.get("action")
        if action == "revision":
            return revision
        if action == "read":
            return {"external": folder != root, "suffix": path.suffix, "text": raw.decode("utf-8-sig"), "revision": revision}
        text = data.get("text")
        if not isinstance(text, str) or len(text) > LIMIT:
            raise ValueError("List must be at most 65,536 characters")
        options = parse_options(path.suffix, text, name)
        seed = data.get("seed")
        if type(seed) is not int or not 0 <= seed < 2**53:
            raise ValueError("Invalid seed")
        sample = resolve(f"__{name}__", seed, {}, root=root, overrides={name: options})
        if action == "test":
            return {"sample": sample}
        if folder != root:
            raise ValueError("External wildcard lists are read-only")
        if action != "save" or data.get("revision") != revision:
            raise ValueError("File changed. Reopen the list before saving.")
        encoded = text.encode("utf-8")
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
            temporary = tmp.name
        try:
            with open(temporary, "wb") as stream:
                stream.write(encoded)
            os.chmod(temporary, path.stat().st_mode & 0o777)
            os.replace(temporary, path)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)
        return {"location": str(path), "revision": hashlib.sha256(path.suffix.encode() + encoded).hexdigest()}
