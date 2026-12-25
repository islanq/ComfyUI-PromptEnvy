"""On-demand summaries of the active user's prompt history."""
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from itertools import combinations
import json
import math

from .engine import split_tags
from .wording import eligible, normalize, rules


def dashboard(db, query):
    days = query.get("days", "30")
    side = query.get("side", "positive")
    order = query.get("order", "uses")
    if days not in ("7", "30", "all") or side not in ("positive", "negative") or order not in ("uses", "likes"):
        raise ValueError("Invalid dashboard filters")
    today = datetime.now(timezone.utc).date()
    start = "0001-01-01" if days == "all" else str(today - timedelta(days=int(days)-1))
    rows = db.execute("""SELECT created, payload, favorite, rating,
        EXISTS(SELECT 1 FROM preferences WHERE winner=p.run) AS won
        FROM prompts p WHERE created >= ? AND created < ?
        ORDER BY created DESC, id DESC LIMIT 1001""", (start, str(today + timedelta(days=1))))
    totals, activity = Counter(), Counter()
    gallery = []
    groups = {key: defaultdict(Counter) for key in ("tags", "pairs", "picks", "models", "loras", "clips")}
    truncated = False
    for i, row in enumerate(rows):
        if i == 1000:
            truncated = True
            break
        data = json.loads(row["payload"])
        rating = row["rating"]
        liked = bool(row["favorite"] or rating >= 4 or row["won"])
        stats = dict(uses=1, likes=int(liked), stars=rating, rated=int(bool(rating)))
        totals.update(stats)
        activity[row["created"][:10]] += 1
        context = data.get("context", {})
        if rating and context.get("images"):
            gallery.append(dict(rating=rating, seed=data["seed"], date=row["created"][:10],
                                image=context["images"][0]))
        totals.update(favorites=row["favorite"], winners=row["won"], locked=int(data["locked"]),
                      images=len(context.get("images", [])))
        tags = list(dict.fromkeys(" ".join(tag.casefold().replace("_", " ").split())
                                  for tag in split_tags(data[side]) if len(tag) <= 96))
        tags = [tag for tag in tags if tag][:32]
        picks = data.get("picks", {}).get(side, [])
        if picks:
            totals["withPicks"] += 1
        for key, labels in (
            ("tags", tags),
            ("pairs", (" + ".join(pair) for pair in combinations(sorted(tags[:16]), 2))),
            ("picks", dict.fromkeys(f"{name} → {value}" for name, value in picks)),
            ("clips", dict.fromkeys(context.get("clips", []))),
            ("models", dict.fromkeys(context.get("models", []))),
            ("loras", dict.fromkeys(context.get("loras", []))),
        ):
            for label in labels:
                groups[key][label].update(stats)

    def rank(group, limit=6):
        items = ((label, stats) for label, stats in group.items() if stats[order])
        best = sorted(items, key=lambda item: (-item[1][order], -item[1]["uses"], item[0]))[:limit]
        return [dict(label=label, **stats) for label, stats in best]

    longest = streak = 0
    previous = None
    for date in sorted(activity):
        current = datetime.fromisoformat(date)
        streak = streak + 1 if previous and current - previous == timedelta(days=1) else 1
        longest = max(longest, streak)
        previous = current
    peak = activity.most_common(1)
    period = 7 if days == "7" else 30
    dates = [str(today - timedelta(days=n)) for n in reversed(range(period))]
    gallery.sort(key=lambda item: -item["rating"])
    return dict(calendar=dict(activity), start=start, end=str(today), gallery=gallery[:6],
                cloud=rank(groups["tags"], 24), totals=totals, truncated=truncated, activeDays=len(activity),
                longest=longest, peak=peak[0] if peak else None,
                activity=[[date, activity[date]] for date in dates],
                groups={key: rank(group) for key, group in groups.items()})


def alternatives(db, data):
    """Compare sparse vectors of surrounding tags, keeping original text for edits."""
    text = data.get("text")
    side = data.get("side")
    days = data.get("days")
    if (not isinstance(text, str) or not 0 < len(text) <= 8192 or
            side not in ("positive", "negative") or days not in ("7", "30", "all")):
        raise ValueError("Expected a prompt up to 8192 characters and valid dashboard filters")
    # Never rewrite a fragment inside a group, wildcard, macro or weighted expression.
    parts = text.split(",")
    if any(p.strip() and not eligible(p.strip()) for p in parts):
        raise ValueError("Use plain comma-separated tags or phrases without weights or template syntax.")
    inputs = [normalize(p) for p in parts]
    targets = set(inputs) - {""}
    if not targets or len(parts) > 64:
        raise ValueError("Enter 1 to 64 comma-separated phrases.")
    today = datetime.now(timezone.utc).date()
    start = "0001-01-01" if days == "all" else str(today - timedelta(days=int(days)-1))
    rows = db.execute("""SELECT payload FROM prompts WHERE created >= ? AND created < ?
                         ORDER BY created DESC, id DESC LIMIT 1000""",
                      (start, str(today + timedelta(days=1))))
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

    options = []
    seen = set()
    unique = []
    repeats = []
    for index, (part, key) in enumerate(zip(parts, inputs)):
        if key and key in seen:
            repeats.append(index)
            continue
        if key:
            seen.add(key)
        unique.append(part)
    if len(unique) < len(parts):
        options.append(dict(indices=repeats, label="Remove repeated tags", text=",".join(unique), evidence="Repeated wording can affect emphasis."))

    def norm(vector):
        return math.sqrt(sum(n*n for n in vector.values()))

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
    if len(options) == 3:
        return {"options": options}

    candidates = []
    for source in sorted(targets):
        left = contexts.get(source)
        if not left or len(left) < 2:
            continue
        length = norm(left)
        neighbors = set()
        for context in left:
            neighbors.update(contexts[context])
        for alt in neighbors:
            right = contexts[alt]
            if (source, alt) in personal or alt in targets or alt in left or len(right) < 2:
                continue
            common = left.keys() & right.keys()
            if len(common) < 2:
                continue
            score = sum(left[k]*right[k] for k in common) / (length * norm(right))
            if score >= 0.45:
                candidates.append((score, uses[alt], source, alt))
                candidates = sorted(candidates, reverse=True)[:3]
    for _, count, source, alt in candidates:
        if len(options) == 3:
            break
        common = sorted(contexts[source].keys() & contexts[alt].keys())[:3]
        suggest(source, originals[alt], f"Shared context · {', '.join(common)} · Alternative uses · {count}", "history")
    return {"options": options}
