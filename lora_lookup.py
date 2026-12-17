"""Explicit, single-file lookups. Never upload the model or its local name."""
import base64
import hashlib
import html
from http.client import HTTPException
from io import BytesIO
import json
import re
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler

from .lora_browser import _path, _revision, _preview, _jpeg, describe, ensure_matches


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def _fetch(url, limit=4_000_000):
    try:
        req = Request(url, headers={"User-Agent": "PromptEnvy/1.0"})
        with build_opener(NoRedirect).open(req, timeout=8) as response:
            data = response.read(limit + 1)
            if len(data) > limit:
                raise ValueError("Provider response too large")
            return data
    except HTTPError as exc:
        if exc.code == 404:
            raise ValueError("No public match found") from exc
        raise ValueError(f"Provider returned HTTP {exc.code}") from exc
    except (OSError, HTTPException) as exc:
        raise ValueError("Could not reach provider") from exc


def _notes(value):
    return html.unescape(re.sub(r"<[^>]{1,512}>", " ", str(value or "")[:16000])).strip()[:4000]


def _match(provider, digest, repo):
    if provider == "huggingface.co":
        if not isinstance(repo, str) or not re.fullmatch(r"[\w-]{1,96}/[\w-][\w.-]{0,95}", repo, re.ASCII):
            raise ValueError("Enter a public Hugging Face owner/repository")
        root = "https://huggingface.co/"
        model = json.loads(_fetch(root + "api/models/" + repo + "?blobs=true"))
        if not any((f.get("lfs") or {}).get("sha256", "").lower() == digest for f in model["siblings"]):
            raise ValueError("No matching SHA-256 in this repository")
        revision = model["sha"]
        if not re.fullmatch("[a-f0-9]{40}", revision):
            raise ValueError("Invalid repository revision")
        raw = root + repo + "/raw/" + revision + "/"
        try:
            notes = _notes(_fetch(raw + "README.md", 512000).decode("utf8", "replace"))
        except ValueError:
            notes = ""
        cover = next((raw + f["rfilename"] for f in model["siblings"]
                      if re.fullmatch(r"(?:cover|preview|thumbnail)\.(?:png|jpe?g|webp)", f["rfilename"], re.I)), "")
        return repo.split("/")[1].replace("_", " "), notes, cover
    if provider not in ("civitai.com", "civitai.red"):
        raise ValueError("Unknown provider")
    version = json.loads(_fetch(f"https://{provider}/api/v1/model-versions/by-hash/{digest}"))
    if not any((f.get("hashes") or {}).get("SHA256", "").lower() == digest for f in version["files"]):
        raise ValueError("Provider did not confirm this file's SHA-256")
    title = version["model"]["name"]
    notes = _notes(version.get("description"))
    model_id = version.get("modelId")
    if not notes and type(model_id) is int and model_id > 0:
        try:
            model = json.loads(_fetch(f"https://{provider}/api/v1/models/{model_id}"))
            if isinstance(model, dict) and model.get("id") == model_id:
                notes = _notes(model.get("description"))
        except (ValueError, RecursionError):
            pass
    cover = next((i["url"] for i in version.get("images") or []
                  if i.get("type","image") == "image" and
                  urlsplit(i.get("url") or "").netloc in ("image.civitai.com", "image.civitai.red")
                  and i["url"].startswith("https://")), "")
    return title, notes, cover


def lookup(db, folders, data):
    name = data.get("name")
    path = _path(folders, name, folders.get_filename_list("loras"))
    if not path or not path.is_file():
        raise ValueError("Unknown LoRA")
    ensure_matches(db)
    if data.get("provider") == "clear":
        db.execute("DELETE FROM lora_matches WHERE name=?", (name,))
    else:
        revision = _revision(path)
        sha = hashlib.sha256()
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                sha.update(chunk)
        digest = sha.hexdigest()
        provider = data.get("provider")
        try:
            title, notes, url = _match(provider, digest, data.get("repo"))
        except (TypeError, AttributeError, KeyError, json.JSONDecodeError, RecursionError) as exc:
            raise ValueError("Unexpected provider response") from exc
        if not isinstance(title, str) or not title.strip():
            raise ValueError("Missing model name")
        cover = ""
        if url and not _preview(path):
            try:
                jpeg = _jpeg(BytesIO(_fetch(url, 8000000)))
                if jpeg:
                    cover = "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii")
            except ValueError:
                pass
        if not revision or revision != _revision(path):
            raise ValueError("File changed during lookup")
        result = dict(title=title.strip()[:180], notes=notes, provider=provider, digest=digest, cover=cover)
        db.execute("INSERT OR REPLACE INTO lora_matches VALUES (?,?,?)",
                   (name, json.dumps(revision), json.dumps(result)))
    return describe(db, folders, [name])
