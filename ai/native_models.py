"""Find GGUF files and Hugging Face model folders on the ComfyUI host."""
import hashlib
import importlib.util
import os
from pathlib import Path
import re

from .native_backend import backend_root
from ..shared.user_files import config_path

EXTRA = config_path("ai_paths.txt")


def _search_roots(folders):
    """ComfyUI's model folders and those listed in ai_paths.txt."""
    roots = [Path(folders.models_dir)]
    for key in sorted(folders.folder_names_and_paths):
        if key not in ("custom_nodes", "configs"):
            roots.extend(map(Path, folders.get_folder_paths(key)))
    if EXTRA.is_file():
        for line in EXTRA.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if line and not line.startswith("#"):
                if not Path(line).is_absolute():
                    raise ValueError("Use one absolute directory per line in ai_paths.txt.")
                roots.append(Path(line))
    return roots


def _model_paths(root, errors):
    """Every GGUF file and Hugging Face model folder under root, without following links. Of a split GGUF, only the first part."""
    for directory, dirs, files in os.walk(root, onerror=errors.append):
        base = Path(directory)
        dirs[:] = [d for d in dirs if not (base/d).is_symlink() and
                   not getattr(os.path, "isjunction", os.path.islink)(base/d)]
        found = [base/f for f in files if f.lower().endswith(".gguf") and
                 not re.search(r"-(?!00001)\d{5}-of-\d{5}\.gguf$", f, re.I)]
        if ("config.json" in files and {"tokenizer.json", "tokenizer.model", "vocab.txt", "vocab.json"} & set(files)
                and {"model.safetensors", "model.safetensors.index.json"} & set(files)):
            found.append(base)
        for path in found:
            if not path.is_symlink() and path.resolve().is_relative_to(root):
                yield path, path != base


def _entry(path, root, gguf):
    """What the model list shows. The role is a guess from the name."""
    label = str(path.relative_to(root)) if path != root else path.name
    role = "Embedding" if re.search(r"embed|bge|miniLM|e5-|nomic|gte-", label, re.I) else (
        "Chat" if re.search(r"chat|instruct|it[-.]", label, re.I) else "Unknown")
    return dict(label=f"{role} · {label} · {root}", role=role, short_label=f"{role} · {path.name}", path=str(path),
                backend="llama_cpp" if gguf else "transformers")


def discover(folders, projectors=None):
    """List the local models for the browser, and the path of each by its key. projectors collects vision projector files."""
    projectors = {} if projectors is None else projectors
    entries, paths, scanned = {}, {}, []
    reports = []
    for root in dict.fromkeys(p.resolve() for p in _search_roots(folders)):
        if any(root.is_relative_to(parent) for parent in scanned):
            continue
        if not root.is_dir():
            reports.append(f"Missing · {root}")
            continue
        scanned.append(root)
        errors = []
        reports.append(str(root))
        for path, gguf in _model_paths(root, errors):
            key = hashlib.sha256(os.fsencode(path)).hexdigest()
            if gguf and "mmproj" in path.name.lower():
                projectors[key] = path
                continue
            paths[key] = path
            entries[key] = _entry(path, root, gguf)
        if errors:
            reports.append(f"Unreadable directories · {len(errors)}")
    missing = [name for name in ("llama_cpp", "transformers") if importlib.util.find_spec(name) is None]
    try:
        if backend_root() and "llama_cpp" in missing:
            missing.remove("llama_cpp")
    except ValueError as exc:
        reports.append(str(exc))
    return dict(models=sorted(entries, key=lambda k: entries[k]["label"].lower()),
                entries=entries, projectors={k:str(v) for k,v in projectors.items()}, roots=reports, missing=missing), paths
