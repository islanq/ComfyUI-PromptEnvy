"""Ordered cleanup steps shared by generation and editor dry runs."""
import json
import re
from decimal import Decimal, InvalidOperation

from .engine import clean, split_tags, LIMIT

STEPS = {}


def step(key):
    def register(fn):
        STEPS[key] = fn
        return fn
    return register


@step("dedupe")
def dedupe(text, a, b):
    return clean(text)


@step("spacing")
def spacing(text, a, b):
    return ", ".join(re.sub(r"\s+", " ", tag) for tag in split_tags(text))


@step("template_spacing")
def template_spacing(text, a, b):
    """Normalize horizontal spacing while preserving line breaks and fenced code."""
    return re.sub(
        r"(?P<fence>```[\s\S]*?(?:```|\Z))|(?P<edge>^[ \t]+|[ \t]+(?=\r?$))|[ \t]+",
        lambda match: match[0] if match["fence"] else "" if match["edge"] else " ",
        text,
        flags=re.MULTILINE,
    ).strip("\r\n")


@step("comments")
def comments(text, a, b):
    return "".join(line for line in text.splitlines(True) if not line.lstrip().startswith("#"))


@step("underscores")
def underscores(text, a, b):
    return re.sub(r"<[^<>]*>|__[^\s]+?__|_", lambda m: " " if m[0] == "_" else m[0], text)


@step("ban")
def ban(text, a, b):
    banned = {tag.casefold() for tag in split_tags(a)}
    banned.difference_update(tag.casefold() for tag in split_tags(b))
    return ", ".join(tag for tag in split_tags(text) if tag.casefold() not in banned)


@step("order")
def order(text, a, b):
    # One comma-separated group per line, preserving relative order within groups.
    rank = {}
    for index, line in enumerate(a.splitlines()):
        for tag in split_tags(line):
            rank.setdefault(tag.casefold(), index)
    return ", ".join(sorted(split_tags(text), key=lambda tag: rank.get(tag.casefold(), 10**6)))


@step("replace")
def replace(text, a, b):
    if not a:
        raise ValueError("Enter a search string")
    if len(text) + text.count(a) * (len(b) - len(a)) > LIMIT:
        raise ValueError("Replacement too long")
    return text.replace(a, b)


@step("regex")
def pattern(text, a, b):
    try:
        import regex
    except ImportError:
        raise ValueError("Install the regex package to use regex steps") from None
    if not a or len(a) > 256 or len(b) > 256:
        raise ValueError("Use a nonempty pattern and at most 256 characters per field")
    try:
        output, start, size = [], 0, 0
        for match in regex.finditer(a, text, timeout=0.1):
            value = match.expand(b)
            size += match.start() - start + len(value)
            if size > LIMIT:
                raise ValueError("Replacement too long")
            output.extend((text[start:match.start()], value))
            start = match.end()
        return "".join(output) + text[start:]
    except (regex.error, TimeoutError, IndexError, OverflowError) as exc:
        raise ValueError(f"Regex failed: {exc}") from exc


WEIGHT_VALUE = re.compile(r"[+-]?(?:\d{1,8}(?:\.\d{0,8})?|\.\d{1,8})")
WEIGHT = re.compile(r":\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*\)")


def weights(text, transform):
    def format_weight(match):
        value = format(transform(Decimal(match[1])), "f")
        if "." in value:
            value = value.rstrip("0").rstrip(".")
        return ":" + value + ")"
    return WEIGHT.sub(format_weight, text)


@step("weights")
def normalize(text, a, b):
    target = a.strip()
    if not target:
        return weights(text, lambda value: value)
    if not WEIGHT_VALUE.fullmatch(target):
        raise ValueError("Enter a numeric target weight or leave it blank")
    number = Decimal(target)
    return weights(text, lambda _: number)


@step("clamp")
def clamp(text, a, b):
    if not all(WEIGHT_VALUE.fullmatch(v) for v in (a, b)):
        raise ValueError("Enter a numeric minimum and maximum")
    low, high = Decimal(a), Decimal(b)
    if low > high:
        raise ValueError("Minimum exceeds maximum")
    return weights(text, lambda value: max(low, min(value, high)))


def parse(raw):
    if not isinstance(raw, str) or len(raw) > 65536:
        raise ValueError("Invalid recipe size")
    recipe = json.loads(raw)
    if not isinstance(recipe, dict) or set(recipe) != {"positive", "negative"}:
        raise ValueError("Expected positive and negative step lists")
    for steps in recipe.values():
        if not isinstance(steps, list) or len(steps) > 24:
            raise ValueError("Use up to 24 steps per side")
        for item in steps:
            if (not isinstance(item, dict) or not isinstance(item.get("type"), str)
                    or item["type"] not in STEPS or type(item.get("enabled", True)) is not bool
                    or any(not isinstance(item.get(k, ""), str) for k in ("a", "b"))):
                raise ValueError("Invalid cleanup step")
    return recipe


def clean_templates(data):
    if not isinstance(data, dict) or any(
        not isinstance(data.get(side), str) or len(data[side]) > LIMIT
        for side in ("positive", "negative")
    ):
        raise ValueError("Expected positive and negative prompts within the text limit")
    plan = parse(data.get("recipe"))
    trace = {side: [] for side in plan} if data.get("dryRun") is True else None
    result = {side: run(data[side], steps, trace[side] if trace is not None else None)
              for side, steps in plan.items()}
    if trace is not None:
        result["trace"] = trace
    return result


def run(text, steps, trace=None):
    if trace is not None:
        trace.append(text)
    for i, item in enumerate(steps, 1):
        if item.get("enabled", True):
            try:
                text = STEPS[item["type"]](text, item.get("a", ""), item.get("b", ""))
                if len(text) > LIMIT:
                    raise ValueError("Cleaned prompt too long")
            except (ValueError, InvalidOperation) as exc:
                raise ValueError(f"Step {i} ({item['type']}): {exc}") from exc
        if trace is not None:
            trace.append(text)
    return text
