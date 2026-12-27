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

from .lora_info import _words
from .lora_browser import _name, _path, _revision, _jpeg, describe, ensure_matches, set_original_url, set_personal_notes


IMAGE_HOSTS = {"image.civitai.com", "image.civitai.red", "blobs-b2.civitai.com", "blobs-b2.civitai.red"}


def _image_url(url):
    parts = urlsplit(url)
    return parts.scheme == "https" and parts.netloc in IMAGE_HOSTS


class SampleRedirect(HTTPRedirectHandler):
    max_redirections = 3

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # Keep hash and repository requests on their original host. Renamed repositories redirect within it.
        hub = all(url.startswith("https://huggingface.co/") for url in (req.full_url, newurl))
        if hub or _image_url(req.full_url) and _image_url(newurl):
            return super().redirect_request(req, fp, code, msg, headers, newurl)
        return None


def _fetch(url, limit=4_000_000, *, token=""):
    try:
        req = Request(url, headers={"User-Agent": "PromptEnvy/1.0"})
        if token:
            if not url.startswith("https://civitai.com/api/v1/"):
                raise ValueError("Invalid Civitai API destination")
            req.add_unredirected_header("Authorization", "Bearer " + token)
        with build_opener(SampleRedirect).open(req, timeout=8) as response:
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
        covers = [raw + f["rfilename"] for f in model["siblings"]
                      if re.fullmatch(r"(?:(?:samples|images|examples)/[\w.-]+|(?:cover|preview|thumbnail|sample|example)[-_0-9]*)\.(?:png|jpe?g|webp)", f["rfilename"], re.I)]
        return repo.split("/")[1].replace("_", " "), notes, covers, None, root + repo, []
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
    covers = []
    for image in version.get("images") or []:
        url = image.get("url")
        if image.get("type", "image") == "image" and url and _image_url(url):
            # Ask the image service for a thumbnail before it redirects to blob storage.
            if urlsplit(url).netloc.startswith("image."):
                url = url.replace("/original=true/", "/width=450/")
            covers.append(url)
    version_id = version.get("id")
    if type(model_id) is int and model_id > 0:
        original_url = f"https://{provider}/models/{model_id}"
        if type(version_id) is int and version_id > 0:
            original_url += f"?modelVersionId={version_id}"
    else:
        original_url = f"https://{provider}/api/v1/model-versions/{version_id}" if type(version_id) is int and version_id > 0 else ""
    return title, notes, covers, version_id, original_url, list(_words(version.get("trainedWords")))[:32]


def lookup(db, folders, data):
    known = folders.get_filename_list("loras")
    name = _name(data.get("name"), known)
    path = _path(folders, name, known)
    if not path or not path.is_file():
        raise ValueError("Unknown LoRA")
    ensure_matches(db)
    revision = _revision(path)
    key = (name, json.dumps(revision))
    provider = data.get("provider")
    if provider == "edit":
        if "personal_notes" in data:
            set_personal_notes(db, name, key[1], data["personal_notes"])
        if "original_url" in data:
            set_original_url(db, name, key[1], data["original_url"])
        alias = data.get("alias", None)
        if alias is None:
            return describe(db, folders, [name])
        if not isinstance(alias, str) or len(alias) > 180:
            raise ValueError("Enter a display name up to 180 characters")
        if alias.strip():
            db.execute("INSERT OR REPLACE INTO lora_aliases VALUES (?,?,?)", (*key, alias.strip()))
        else:
            db.execute("DELETE FROM lora_aliases WHERE name=?", (name,))
    elif provider == "clear":
        db.execute("DELETE FROM lora_samples WHERE name=?", (name,))
        db.execute("DELETE FROM lora_matches WHERE name=?", (name,))
    elif provider in ("samples", "select"):
        row = db.execute("SELECT images FROM lora_samples WHERE name=? AND revision=?", key).fetchone()
        images = json.loads(row[0]) if row else []
        if provider == "samples":
            return {"samples": images}
        index = data.get("index")
        if type(index) is not int or not -1 <= index < len(images) or not images:
            raise ValueError("Sample unavailable")
        row = db.execute("SELECT payload FROM lora_matches WHERE name=? AND revision=?", key).fetchone()
        if not row:
            raise ValueError("Match unavailable")
        result = json.loads(row[0])
        result.update(selected=index, cover=images[max(0, index)])
        db.execute("UPDATE lora_matches SET payload=? WHERE name=? AND revision=?", (json.dumps(result), *key))
    else:
        sha = hashlib.sha256()
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                sha.update(chunk)
        digest = sha.hexdigest()
        try:
            title, notes, urls, version_id, original_url, triggers = _match(provider, digest, data.get("repo"))
        except (TypeError, AttributeError, KeyError, json.JSONDecodeError, RecursionError) as exc:
            raise ValueError("Unexpected provider response") from exc
        if not isinstance(title, str) or not title.strip():
            raise ValueError("Missing model name")
        images = []
        failure = ""
        for url in list(dict.fromkeys(urls))[:6]:
            try:
                jpeg = _jpeg(BytesIO(_fetch(url, 8000000)))
                if jpeg:
                    image = "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii")
                    if image not in images:
                        images.append(image)
                else:
                    failure = "Unsupported or invalid image"
            except ValueError as exc:
                failure = str(exc)
        if not revision or revision != _revision(path):
            raise ValueError("File changed during lookup")
        previous = db.execute("SELECT payload FROM lora_matches WHERE name=? AND revision=?", key).fetchone()
        old = json.loads(previous[0]) if previous else {}
        sample_status = ""
        if not images:
            sample_status = (f"Sample download failed. {failure}." if failure else
                             "The provider returned no supported sample images.")
            if old.get("digest") == digest and old.get("sampleCount"):
                row = db.execute("SELECT images FROM lora_samples WHERE name=? AND revision=?", key).fetchone()
                if row:
                    images = json.loads(row[0])
                    sample_status += " Kept the previous samples."
        selected = -1
        if old.get("selected", -1) >= 0 and old.get("cover") in images:
            selected = images.index(old["cover"])
        result = dict(versionId=version_id, title=title.strip()[:180], notes=notes, provider=provider, digest=digest,
                      triggers=triggers, sampleStatus=sample_status, cover=images[max(0, selected)] if images else "", sampleCount=len(images), selected=selected)
        if original_url:
            set_original_url(db, name, key[1], original_url)
        db.execute("INSERT OR REPLACE INTO lora_samples VALUES (?,?,?)", (*key, json.dumps(images)))
        db.execute("INSERT OR REPLACE INTO lora_matches VALUES (?,?,?)",
                   (name, json.dumps(revision), json.dumps(result)))
    response = describe(db, folders, [name])
    if provider not in ("edit", "clear"):
        response["samples"] = images
    return response
