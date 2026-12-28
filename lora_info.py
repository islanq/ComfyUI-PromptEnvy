"""Local LoRA metadata and suggestions scoped to the active history database."""
from collections import Counter, defaultdict
import json
import os
from pathlib import Path
import re

from .loras import TAG, resolve_stack

HEADER_LIMIT = 8 * 1024 * 1024
SIDECAR_LIMIT = 1024 * 1024


def _decoded(value):
    if isinstance(value, str) and value.lstrip().startswith(("[", "{")):
        try:
            return json.loads(value)
        except (ValueError, RecursionError):
            return None
    return value


def _plain(value):
    return (isinstance(value, str) and 0 < len(value.strip()) <= 128
            and "__" not in value and not re.search(r"[<>|{},\x00-\x1f]", value))


def _words(value):
    value = _decoded(value)
    if isinstance(value, str):
        value = re.split(r"[,;\n]", value)
    if isinstance(value, list):
        for word in value:
            if _plain(word):
                yield word.strip()


def metadata(path):
    meta, info = {}, {}
    if path.suffix.lower() in (".safetensors", ".sft"):
        try:
            with path.open("rb") as file:
                length = int.from_bytes(file.read(8), "little")
                if 0 < length <= HEADER_LIMIT:
                    header = json.loads(file.read(length))
                    if isinstance(header, dict) and isinstance(header.get("__metadata__"), dict):
                        meta = {k.lower(): v for k, v in header["__metadata__"].items()}
        except (OSError, ValueError, RecursionError):
            pass
    for sidecar in (path.with_suffix(".civitai.info"), Path(str(path) + ".civitai.info")):
        try:
            if sidecar.is_symlink() or not sidecar.is_file():
                continue
            with sidecar.open("rb") as file:
                raw = file.read(SIDECAR_LIMIT + 1)
            if len(raw) <= SIDECAR_LIMIT:
                value = json.loads(raw)
                if isinstance(value, dict):
                    info = value
                    break
        except (OSError, ValueError, RecursionError):
            continue

    def first(*items):
        return next((v.strip()[:180] for v in items if isinstance(v, str) and v.strip()), "")

    declared = {}
    for value in (info.get("trainedWords"), meta.get("trigger_words"), meta.get("triggerwords"),
                  meta.get("trainedwords"), meta.get("trained_words"), meta.get("trigger_word"),
                  meta.get("ss_trigger_words"), meta.get("activation text"),
                  meta.get("modelspec.trigger_phrase"), meta.get("trigger_phrase")):
        for word in _words(value):
            declared.setdefault(word.casefold(), word)
            if len(declared) >= 32:
                break
    counts = Counter()
    frequencies = _decoded(meta.get("ss_tag_frequency"))
    if isinstance(frequencies, dict):
        for tags in frequencies.values():
            if isinstance(tags, dict):
                for tag, n in tags.items():
                    if _plain(tag) and type(n) is int and 0 < n < 2**31 and tag.strip().casefold() not in declared:
                        counts[tag.strip()] += n
    model = info.get("model")
    return dict(friendly=first(model.get("name")) if isinstance(model, dict) else "",
                title=first(meta.get("modelspec.title"), meta.get("ss_output_name"), info.get("name")),
                base=first(info.get("baseModel"), meta.get("ss_base_model_version"), meta.get("modelspec.architecture")),
                author=first(meta.get("modelspec.author"), meta.get("ss_author")),
                triggers=list(declared.values())[:32], training=counts.most_common(12))


def recommendations(db, name, files):
    canonical = {f.replace("\\", "/"): f for f in files}
    uses, liked, weights = Counter(), Counter(), defaultdict(Counter)
    runs, own, models, last = Counter(), [], Counter(), None
    rows = db.execute("""SELECT payload, rating, favorite, created,
        EXISTS(SELECT 1 FROM preferences WHERE winner=p.run) AS won
        FROM prompts p ORDER BY id DESC LIMIT 1000""")
    for row in rows:
        item = json.loads(row["payload"])
        context = item.get("context", {})
        used = {n.replace("\\", "/") for n in context.get("loras", [])}
        runs["loras"] += bool(used)
        if name not in used:
            continue
        good = bool(row["favorite"] or row["rating"] >= 4 or row["won"])
        # A tag may leave out the folder and extension.
        paths = {Path(path).stem.lower(): path for path in used}
        tags = []
        for tag in TAG.finditer(item["positive"] + "\n" + item["negative"]):
            key = tag["name"].replace("\\", "/")
            if key not in used:
                key = paths.get(re.sub(r"\.(safetensors|pt|ckpt|bin)$", "", key.split("/")[-1], flags=re.I).lower())
            if key and not tag["off"]:
                tags.append((tag, key))
        runs.update(own=1, liked=good, rated=bool(good or row["rating"]))
        last = last or row["created"]
        models.update(set(context.get("models", [])))
        own.extend([float(tag["weight"]) for tag, key in tags if key == name][:1])
        if row["rating"] in (1, 2):
            continue
        for other in used:
            if other in canonical and not re.search(r"[<>:{}|\r\n]", other):
                uses[other] += 1
                liked[other] += int(good)
        seen = set()
        for tag, key in tags:
            if key in seen or tag["clip"]:
                continue
            strength = float(tag["weight"])
            if 0 < abs(strength) <= 100:
                weights[key][strength] += 2 if good else 1
                seen.add(key)

    def suggestion(key):
        common = weights[key].most_common(1)
        return dict(name=canonical[key], uses=uses[key], liked=liked[key],
                    weight=common[0][0] if common else None)

    ranked = sorted(uses.keys() - {name}, key=lambda k: (-liked[k], -uses[k], k))
    stats = dict(runs=runs["own"], total=runs["loras"], liked=runs["liked"], rated=runs["rated"], last=last,
                 average=round(sum(own) / len(own), 2) if own else None, lowest=min(own, default=None), highest=max(own, default=None),
                 weights=Counter(own).most_common(4), models=models.most_common(2))
    return dict(current=suggestion(name), partners=[suggestion(k) for k in ranked[:6]], stats=stats)


def inspect_lora(db, data, folders):
    requested = data.get("name")
    files = folders.get_filename_list("loras")
    resolved = resolve_stack([(requested, 1, 1)], files)
    if not resolved:
        raise ValueError("LoRA file unavailable")
    name = resolved[0][0]
    file = folders.get_full_path("loras", name)
    if not file or not Path(file).is_file():
        raise ValueError("LoRA file unavailable")
    key = name.replace("\\", "/")
    db.execute("CREATE TABLE IF NOT EXISTS lora_words (name TEXT PRIMARY KEY, words TEXT NOT NULL)")
    if "words" in data:
        words = data["words"]
        if not isinstance(words, list) or len(words) > 32 or not all(_plain(w) for w in words):
            raise ValueError("Use up to 32 plain trigger phrases of at most 128 characters each")
        words = list(dict.fromkeys(w.strip() for w in words))
        if words:
            db.execute("INSERT OR REPLACE INTO lora_words VALUES (?,?)", (key, json.dumps(words)))
        else:
            db.execute("DELETE FROM lora_words WHERE name=?", (key,))
        return {"words": words}
    row = db.execute("SELECT words FROM lora_words WHERE name=?", (key,)).fetchone()
    result = metadata(Path(file))
    from .lora_browser import describe
    catalog_item = describe(db, folders, [name])["items"][0]
    result.update(original_url=catalog_item["original_url"], personal_notes=catalog_item["personal_notes"],
                  triggers=catalog_item["triggers"])
    result["words"] = json.loads(row[0]) if row else []
    result.update(bytes=Path(file).stat().st_size, recycles=os.name == "nt")
    result.update(recommendations(db, key, files))
    if result["partners"]:
        names = [name, *(item["name"] for item in result["partners"])]
        catalog = describe(db, folders, names)["items"]
        result["bases"] = {item["name"]: item["base"] for item in catalog}
        result["base"] = result["bases"].get(name) or result["base"]
    return result
