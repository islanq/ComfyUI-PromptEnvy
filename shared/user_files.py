"""Machine-local configuration, per-profile ComfyUI settings snapshots and safe file handling.

The native AI worker loads this file on its own, so it can't import other PromptEnvy files.
"""
import asyncio
import ctypes
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import shutil
import tempfile
import threading

ROOT = Path(__file__).resolve().parents[1]
FILES = ("wildcard_paths.txt", "ai_paths.txt", "lora_paths.txt", "gguf_backend.txt", "gguf_gpu_backend.txt")
_lock = threading.RLock()


def config_path(name, root=ROOT):
    """The new file wins. Keep a fallback for read-only or unmigrated installs."""
    target = root / "user" / name
    legacy = root / name
    return legacy if not target.exists() and legacy.is_file() else target


def migrate(root=ROOT):
    folder = root / "user"
    try:
        folder.mkdir(exist_ok=True)
    except OSError:
        logging.exception("[EnvyPrompt] Cannot create user folder, keeping legacy files")
        return
    for name in FILES:
        for suffix in ("", ".bak"):
            source = root / (name + suffix)
            target = folder / source.name
            if not source.is_file() or source.is_symlink():
                continue
            if target.exists() or target.is_symlink():
                logging.warning("[EnvyPrompt] Using %s and leaving %s untouched", target, source)
                continue
            try:
                source.rename(target)
            except OSError:
                logging.exception("[EnvyPrompt] Could not migrate %s", source)


def file_sha256(path):
    """Hash a file in pieces, so a model of many gigabytes never has to fit in memory."""
    digest = hashlib.sha256()
    with open(path, "rb") as stream:
        while chunk := stream.read(4 * 1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def replace_file(path, content, *, keep_mode=False):
    """Write bytes beside the file, then swap them in, so a failed write leaves the old file whole.

    The new file is readable only by its owner. Use keep_mode to carry over the old file's permissions.
    """
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(content)
        if keep_mode:
            os.chmod(temporary, path.stat().st_mode & 0o777)
        os.replace(temporary, path)
    finally:
        # Gone already unless something failed before the swap.
        if temporary:
            temporary.unlink(missing_ok=True)


class _FileOperation(ctypes.Structure):
    _fields_ = [("window", ctypes.c_void_p), ("function", ctypes.c_uint), ("source", ctypes.c_void_p), ("target", ctypes.c_void_p),
                ("flags", ctypes.c_ushort), ("aborted", ctypes.c_int), ("names", ctypes.c_void_p), ("title", ctypes.c_void_p)]


def recycle(paths):
    """Move to the Recycle Bin on Windows. Python has no equivalent elsewhere, so delete there."""
    if os.name != "nt":
        for path in paths:
            shutil.rmtree(path) if path.is_dir() and not path.is_symlink() else path.unlink()
        return
    source = ctypes.create_unicode_buffer("\0".join(map(str, paths)) + "\0")
    # Delete with undo, no prompts or progress, but let Windows ask if a file is too large for the bin.
    operation = _FileOperation(function=3, source=ctypes.addressof(source), flags=0x40 | 0x10 | 0x4 | 0x400 | 0x4000)
    if ctypes.windll.shell32.SHFileOperationW(ctypes.byref(operation)) or operation.aborted or any(p.exists() for p in paths):
        raise OSError("Windows did not move it")


def write_config(path, content):
    """Rotate only when bytes change. A failed backup leaves the live file alone."""
    with _lock:
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.is_symlink():
            raise ValueError("Configuration file cannot be a symlink")
        if path.exists():
            previous = path.read_bytes()
            if previous == content:
                return
            replace_file(path.with_name(path.name + ".bak"), previous)
        replace_file(path, content)


def snapshot(profile, settings, root=ROOT):
    folder = root / "user"
    if profile != "default":
        folder = folder / "profiles" / hashlib.sha256(profile.encode()).hexdigest()
    values = {key: value for key, value in settings.items()
              if key.startswith("PromptEnvy.") and key not in (
                  "PromptEnvy.Community.CivitaiKey", "PromptEnvy.LoRAs.ForcePopulate")}
    content = json.dumps(values, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False)
    write_config(folder / "settings.json", (content + "\n").encode("utf-8"))


def settings_middleware(manager, root=ROOT):
    from aiohttp import web
    lock = asyncio.Lock()

    async def sync(request):
        try:
            profile = manager.get_request_user_id(request)
            settings = manager.settings.get_settings(request)
            await asyncio.to_thread(snapshot, profile, settings, root)
        except Exception:
            logging.exception("[EnvyPrompt] Could not mirror ComfyUI settings")

    @web.middleware
    async def mirror(request, handler):
        # ComfyUI supports bulk and individual saves with and without /api.
        if request.method not in ("GET", "POST") or not re.fullmatch(
                r"(?:/api)?/settings(?:/PromptEnvy\.[^/]+)?/?", request.path):
            return await handler(request)
        async with lock:
            if request.method == "POST":
                await sync(request)
            response = await handler(request)
            if 200 <= response.status < 300:
                await sync(request)
            return response
    return mirror
