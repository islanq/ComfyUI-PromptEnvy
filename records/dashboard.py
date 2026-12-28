"""On-demand summaries of the active user's prompt history."""
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import json
import math

from .corpus import Corpus
from ..prompts.engine import split_tags
from ..prompts.wording import eligible, normalize, rules


RUNS = 3000


def prompt_texts(db):
    """Distinct prompts and templates from the latest runs, oldest first. Poorly rated runs are skipped."""
    texts = {"positive": {}, "negative": {}}
    rows = db.execute("SELECT payload FROM prompts WHERE rating = 0 OR rating >= 3 ORDER BY id DESC LIMIT ?", (RUNS,))
    for (payload,) in reversed(rows.fetchall()):
        data = json.loads(payload)
        for side, found in texts.items():
            for text in (data[side], data.get("templates", {}).get(side, "")):
                if text.strip():
                    found[text] = None
    return {side: list(found) for side, found in texts.items()}


def date_range(days):
    """Today in UTC, with the first day and the day after the last one to select, for "7", "30" or "all" days."""
    today = datetime.now(timezone.utc).date()
    start = "0001-01-01" if days == "all" else str(today - timedelta(days=int(days)-1))
    return today, start, str(today + timedelta(days=1))


def dashboard(db, query):
    days = query.get("days", "30")
    side = query.get("side", "positive")
    order = query.get("order", "uses")
    if days not in ("7", "30", "all") or side not in ("positive", "negative") or order not in ("uses", "likes"):
        raise ValueError("Invalid dashboard filters")
    today, start, end = date_range(days)
    rows = db.execute("""SELECT created, payload, favorite, rating,
        EXISTS(SELECT 1 FROM preferences WHERE winner=p.run) AS won
        FROM prompts p WHERE created >= ? AND created < ?
        ORDER BY created DESC, id DESC LIMIT ?""", (start, end, RUNS + 1)).fetchall()
    totals, activity = Counter(), Counter()
    gallery, prompts = [], {}
    groups = {key: defaultdict(Counter) for key in ("tags", "picks", "models", "loras", "clips")}
    for row in rows[:RUNS]:
        data = json.loads(row["payload"])
        rating = row["rating"]
        liked = bool(row["favorite"] or rating >= 4 or row["won"])
        stats = dict(uses=1, likes=int(liked), stars=rating, rated=int(bool(rating)))
        totals.update(stats)
        activity[row["created"][:10]] += 1
        context = data.get("context", {})
        if context.get("images"):
            gallery.append(dict(rating=rating, seed=data["seed"], date=row["created"][:10],
                                image=context["images"][0]))
        text = data[side].strip()
        if text:
            prompts[text] = prompts.get(text, False) or liked
        tags = dict.fromkeys(" ".join(tag.casefold().replace("_", " ").split())
                             for tag in split_tags(data[side]) if len(tag) <= 96)
        for key, labels in (
            ("tags", [tag for tag in tags if tag]),
            ("picks", dict.fromkeys(f"{name} → {value}" for name, value in data.get("picks", {}).get(side, []))),
            ("clips", dict.fromkeys(context.get("clips", []))),
            ("models", dict.fromkeys(context.get("models", []))),
            ("loras", dict.fromkeys(context.get("loras", []))),
        ):
            for label in labels:
                groups[key][label].update(stats)

    def rank(group, limit=8):
        items = ((label, stats) for label, stats in group.items() if stats[order])
        best = sorted(items, key=lambda item: (-item[1][order], -item[1]["uses"], item[0]))[:limit]
        return [dict(label=label, **stats) for label, stats in best]

    corpus = Corpus(prompts)
    totals.update(prompts=len(prompts), words=corpus.words)
    dates = [str(today - timedelta(days=n)) for n in reversed(range(7 if days == "7" else 30))]
    gallery.sort(key=lambda item: -item["rating"])
    return dict(gallery=gallery[:6], totals=totals, truncated=len(rows) > RUNS, limit=RUNS, activeDays=len(activity),
                activity=[[date, activity[date]] for date in dates],
                groups=dict({key: rank(group) for key, group in groups.items()}, tags=rank(groups["tags"], 20),
                            words=corpus.top(False, order), phrases=corpus.top(True, order)))


def _plain_parts(data):
    """The prompt's comma-separated parts, checked along with the filters."""
    text = data.get("text")
    if (not isinstance(text, str) or not 0 < len(text) <= 8192 or
            data.get("side") not in ("positive", "negative") or data.get("days") not in ("7", "30", "all")):
        raise ValueError("Expected a prompt up to 8192 characters and valid dashboard filters")
    # Never rewrite a fragment inside a group, wildcard, macro or weighted expression.
    parts = text.split(",")
    if any(p.strip() and not eligible(p.strip()) for p in parts):
        raise ValueError("Use plain comma-separated tags or phrases without weights or template syntax.")
    return parts


def _tag_contexts(rows, side):
    """For each recorded tag: how often it appears with every other tag, its original text, and how many prompts use it."""
    contexts = defaultdict(Counter)
    originals = {}
    uses = Counter()
    for row in rows:
        tags = {}
        for tag in split_tags(json.loads(row["payload"])[side])[:32]:
            if eligible(tag):
                tags.setdefault(normalize(tag), tag)
        originals.update(tags)
        uses.update(tags.keys())
        for tag in tags:
            contexts[tag].update(other for other in tags if other != tag)
    return contexts, originals, uses


def _similar_tags(contexts, uses, targets, skip):
    """The three best (score, uses, source, alternative) matches: tags that appear in the same company, but not together.
    The score is the cosine similarity of the two tags' neighbor counts."""
    def norm(vector):
        return math.sqrt(sum(n*n for n in vector.values()))

    candidates = []
    for source in targets:
        left = contexts.get(source)
        if not left or len(left) < 2:
            continue
        length = norm(left)
        neighbors = {alt for tag in left for alt in contexts[tag]}
        for alt in neighbors:
            right = contexts[alt]
            if (source, alt) in skip or alt in targets or alt in left or len(right) < 2:
                continue
            common = left.keys() & right.keys()
            if len(common) < 2:
                continue
            score = sum(left[k]*right[k] for k in common) / (length * norm(right))
            if score >= 0.45:
                candidates.append((score, uses[alt], source, alt))
    return sorted(candidates, reverse=True)[:3]


def _repeats(inputs):
    """Positions of tags that already appeared earlier."""
    return [i for i, key in enumerate(inputs) if key and key in inputs[:i]]


def alternatives(db, data):
    """Suggest up to three edits to a prompt: removing repeats, personal wording, then tags used in similar prompts."""
    parts = _plain_parts(data)
    side = data["side"]
    inputs = [normalize(p) for p in parts]
    targets = set(inputs) - {""}
    if not targets or len(parts) > 64:
        raise ValueError("Enter 1 to 64 comma-separated phrases.")
    _, start, end = date_range(data["days"])
    rows = db.execute("""SELECT payload FROM prompts WHERE created >= ? AND created < ?
                         ORDER BY created DESC, id DESC LIMIT 1000""",
                      (start, end))
    contexts, originals, uses = _tag_contexts(rows, side)

    options = []
    repeats = _repeats(inputs)
    if repeats:
        options.append(dict(indices=repeats, label="Remove repeated tags",
                            text=",".join(part for i, part in enumerate(parts) if i not in repeats),
                            evidence="Repeated wording can affect emphasis."))

    def suggest(source, target, evidence, kind):
        idx = inputs.index(source)
        part = parts[idx]
        replacement = parts.copy()
        replacement[idx] = part.replace(part.strip(), target)
        options.append(dict(indices=[idx], label=f"{part.strip()} → {target}", text=",".join(replacement),
                            evidence=evidence, source=part.strip(), target=target, kind=kind))

    personal = {}
    for rule in rules(db, side):
        source, alt = normalize(rule["source"]), normalize(rule["target"])
        if source in targets and alt not in targets:
            personal[source, alt] = rule
    for kind, label in (("prefer", "Preferred wording"), ("synonym", "Personal synonym")):
        for (source, alt), rule in personal.items():
            if rule["kind"] == kind and len(options) < 3:
                suggest(source, rule["target"], label, kind)
    options.sort(key=lambda o: o.get("kind") != "prefer")

    if len(options) < 3:
        for _, count, source, alt in _similar_tags(contexts, uses, targets, personal)[:3 - len(options)]:
            common = sorted(contexts[source].keys() & contexts[alt].keys())[:3]
            suggest(source, originals[alt], f"Shared context · {', '.join(common)} · Alternative uses · {count}", "history")
    return {"options": options}
