"""Local LoRA fingerprints and reconciliation of imported prompts."""
from collections import Counter, defaultdict
from difflib import SequenceMatcher
import logging
from pathlib import Path
import re
import sqlite3
from threading import Lock, Thread
from contextlib import closing

from ..shared.user_files import ROOT, file_sha256

EXTENSIONS = {".safetensors", ".sft", ".ckpt", ".pt", ".pth", ".bin"}


def stem(name):
    suffix = Path(name).suffix
    return name[:-len(suffix)] if suffix.casefold() in EXTENSIONS else name


def match_name(name, files, *, fuzzy=False):
    name = name.replace("\\", "/")
    paths = {path.replace("\\", "/"): path for path in files}
    if name in paths:
        return paths[name]
    matches = [value for path, value in paths.items() if stem(path) == name]
    if not matches and (fuzzy or "/" not in name):
        base = stem(name.rsplit("/", 1)[-1]).casefold()
        matches = [value for path, value in paths.items()
                   if stem(path.rsplit("/", 1)[-1]).casefold() == base]
    if matches or not fuzzy:
        return matches[0] if len(matches) == 1 else None

    def normalize(value):
        base = stem(value.replace("\\", "/").rsplit("/", 1)[-1]).casefold()
        return re.sub(r"[\W_]+", "", base).replace("krea2", "kr2")

    query = normalize(name)
    if len(query) < 5:
        return None
    counts = Counter(query)
    scores = []
    for path in files:
        candidate = normalize(path)
        if sum((counts & Counter(candidate)).values()) / max(len(query), len(candidate)) < .6:
            continue
        versions = lambda value: re.findall(r"v\d+", value)
        if versions(query) and versions(candidate) and versions(query) != versions(candidate):
            continue
        score = SequenceMatcher(None, query, candidate, autojunk=False).ratio()
        scores.append((score, path))
    scores.sort(reverse=True)
    if scores and scores[0][0] >= .85 and (len(scores) == 1 or scores[0][0] - scores[1][0] >= .06):
        return scores[0][1]
    return None


def fingerprints(folders, *, scan=False):
    directory = ROOT / "user"
    directory.mkdir(exist_ok=True)
    groups = defaultdict(list)
    with closing(sqlite3.connect(directory / "lora_hashes.sqlite3")) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS fingerprints
                   (path TEXT PRIMARY KEY, revision TEXT, digest TEXT)""")
        cache = {path: (rev, digest) for path, rev, digest in db.execute("SELECT * FROM fingerprints")}
        for name in sorted(folders.get_filename_list("loras")):
            filename = folders.get_full_path("loras", name)
            if not filename:
                continue
            path = Path(filename).resolve()
            key = str(path)
            try:
                def revision():
                    stat = path.stat()
                    return f"{stat.st_size}:{stat.st_mtime_ns}:{stat.st_ctime_ns}"
                rev = revision()
                cached_rev, digest = cache.get(key, (None, None))
                if rev != cached_rev:
                    if not scan:
                        continue
                    digest = file_sha256(path)
                    # Skip a file that changed while it was being read.
                    if rev != revision():
                        continue
                    with db:
                        db.execute("INSERT OR REPLACE INTO fingerprints VALUES (?,?,?)", (key, rev, digest))
                groups[digest].append(name)
            except OSError:
                continue
    return groups


_scan_lock = Lock()
_scan_state = {"state": "idle"}


def duplicate_scan(*, start=False):
    """Start or join the machine-wide scan, or read its latest result."""
    global _scan_state
    with _scan_lock:
        if start and _scan_state["state"] != "running":
            _scan_state = {"state": "running"}
            try:
                Thread(target=_scan_duplicates, name="PromptEnvy LoRA scan", daemon=True).start()
            except RuntimeError:
                _scan_state = {"state": "failed", "error": "Could not start the LoRA scan."}
        return _scan_state


def _scan_duplicates():
    global _scan_state
    try:
        import folder_paths

        groups = fingerprints(folder_paths, scan=True)
        result = {"state": "complete", "indexed": sum(map(len, groups.values()))}
    except Exception:
        logging.exception("[EnvyPrompt] LoRA duplicate scan failed")
        result = {"state": "failed", "error": "Could not index LoRAs. See the ComfyUI server log."}
    with _scan_lock:
        _scan_state = result


def _resource_digest(resource):
    """The SHA-256 an image's metadata gives for a LoRA, or an empty string."""
    hashes = resource.get("hashes")
    explicit = next((v for k, v in hashes.items() if k.lower() == "sha256"), None) if isinstance(hashes, dict) else None
    digest = resource.get("sha256") or explicit or resource.get("hash")
    return digest.lower() if isinstance(digest, str) else ""


def _base_name(name):
    return stem(name.replace("\\", "/").rsplit("/", 1)[-1]).casefold()


def _verified_names(resources, groups):
    """The local files that each name in the metadata stands for, going by hash."""
    verified = defaultdict(set)
    for resource in resources:
        digest = _resource_digest(resource)
        if digest not in groups:
            continue
        for key in ("name", "filename", "fileName"):
            name = resource.get(key)
            if isinstance(name, str):
                verified[_base_name(name)].add(digest)
    return verified


def reconcile(text, item, folders):
    """Point the LoRA tags of an imported prompt at local files, and add LoRAs that only its metadata lists.
    Returns the text and the names that were left out because no local file matches."""
    from .loras import NUMBER, TAG

    meta = item.get("meta")
    metadata = meta.get("civitaiResources") if isinstance(meta, dict) else None
    resources = [r for r in metadata if isinstance(r, dict) and str(r.get("type")).lower() == "lora"] if isinstance(metadata, list) else []
    if not resources and not TAG.search(text):
        return text, []
    files = folders.get_filename_list("loras")
    groups = fingerprints(folders)
    by_name = {name: digest for digest, names in groups.items() for name in names}
    verified_names = _verified_names(resources, groups)
    seen, skipped = set(), []

    def replace(match):
        verified = verified_names.get(_base_name(match["name"]), ())
        name = groups[next(iter(verified))][0] if len(verified) == 1 else match_name(match["name"], files, fuzzy=True)
        if name is None:
            skipped.append(match["name"])
            return ""
        identity = by_name.get(name, name)
        if identity in seen:
            return ""
        seen.add(identity)
        clip = ":" + match["clip"] if match["clip"] else ""
        return f"<lora{match['off'] or ''}:{name}:{match['weight']}{clip}>"

    text = TAG.sub(replace, text)
    extra = []
    for resource in resources:
        digest = _resource_digest(resource)
        if digest in seen:
            continue
        if digest not in groups:
            skipped.append(str(resource.get("name") or resource.get("modelVersionId") or "LoRA resource"))
            continue
        weight = resource.get("weight", 1)
        if not re.fullmatch(NUMBER, str(weight)):
            weight = 1
        seen.add(digest)
        extra.append(f"<lora:{groups[digest][0]}:{weight}>")
    return " ".join(part for part in (text.strip(), *extra) if part), skipped
