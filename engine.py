"""Seeded template expansion, independent of ComfyUI."""
import math
import random
import re
from pathlib import Path

from .wildcard_readers import read_list
from . import native_snippets
from .microscript import CALL, Script

WILDCARDS = Path(__file__).parent / "wildcards"
DISABLED_LORA = re.compile(r"<lora-off:[^:<>\r\n]+:[+-]?(?:\d+(?:\.\d*)?|\.\d+)>", re.I)
TOKEN = re.compile(r"(?i:<lora:[^<>{}\r\n]+\.(?:safetensors|ckpt|pt|bin|pth):[+-]?[\d.]+>)|__([\w./-]+?)__|\{")
EXPANSION = re.compile(native_snippets.PATTERN + "|" + TOKEN.pattern)
GROUP_TOKEN = re.compile(native_snippets.PATTERN + r"|[{}|]")
VARIABLE = re.compile(r"\{\{([A-Za-z_]\w*)\}\}")
LIMIT = 65536


def without_comments(text):
    return re.sub(r"(?m)^[ \t]*#[^\n]*(?:\n|$)", "", text) if "#" in text else text


def group(text, start):
    """Split only top-level alternatives, leaving nested options unevaluated."""
    depth = 1
    options = []
    for token in GROUP_TOKEN.finditer(text, start):
        i, char = token.start(), token[0]
        if char == "{":
            depth += 1
            if depth > 32:
                raise ValueError("Choice nesting limit exceeded")
        elif char == "}":
            depth -= 1
            if depth == 0:
                return options + [text[start:i]], i + 1
        elif char == "|" and depth == 1:
            options.append(text[start:i])
            start = i + 1
    return [], len(text)


def select(options, rng, previous):
    if options[0].startswith("if "):
        term, separator, yes = options[0][3:].partition("?")
        if not separator or not term.strip() or len(options) != 2:
            raise ValueError("Expected {if term?yes|no}")
        pattern = r"(?<!\w)" + re.escape(term.strip()) + r"(?!\w)"
        matched = re.search(pattern, previous, re.IGNORECASE)
        return (yes if matched else options[1]).strip()
    return choose(options, rng)


def weighted_option(option):
    prefix, sep, value = option.partition("::")
    if "{" in prefix:
        sep = ""
    weight = float(prefix) if sep else 1
    if not math.isfinite(weight) or weight < 0:
        raise ValueError("Weights must be finite and nonnegative")
    return (value if sep else option).strip(), weight


def choose(options, rng):
    values, weights = [], []
    for option in options:
        value, weight = weighted_option(option)
        weights.append(weight)
        values.append(value)
    if not 0 < sum(weights) < math.inf:
        raise ValueError("Expected a positive finite total weight")
    return rng.choices(values, weights=weights)[0]


def split_tags(text):
    # Preserve commas inside emphasis, LoRA tags and other grouped syntax.
    tags, start, depth = [], 0, 0
    for index, char in enumerate(text + ","):
        if char in "([<{":
            depth += 1
        elif char in ")]>}":
            depth = max(0, depth - 1)
        elif char == "," and not depth:
            tags.append(text[start:index].strip())
            start = index + 1
    if start < len(text):
        tags.append(text[start:].strip())
    return list(filter(None, tags))


def clean(text):
    return ", ".join(dict.fromkeys(split_tags(text)))


def resolve(template, seed, inputs, cleanup=False, root=WILDCARDS, overrides=None, picks=None):
    rng = random.Random(seed)
    script = Script(rng)
    python = native_snippets.Session()
    lists = dict(overrides or {})
    remaining = 1024

    parts = []
    length = 0

    def emit(value):
        nonlocal length
        length += len(value)
        if length > LIMIT:
            raise ValueError("Expanded prompt too long")
        parts.append(value)

    def expand(text, stack=()):
        nonlocal remaining
        if len(text) > LIMIT or len(stack) > 32:
            raise ValueError("Prompt size or nesting limit exceeded")
        text = without_comments(text)
        if DISABLED_LORA.search(text):
            # Drop one adjoining separator without normalizing the rest of the prompt.
            text = re.sub(DISABLED_LORA.pattern + r"[ \t]*,[ \t]*", "", text, flags=re.I)
            text = re.sub(r",[ \t]*" + DISABLED_LORA.pattern, "", text, flags=re.I)
            text = DISABLED_LORA.sub("", text)
        start = 0
        while match := EXPANSION.search(text, start):
            remaining -= 1
            if remaining < 0:
                raise ValueError("Too many prompt expansions")
            emit(text[start:match.start()])
            start = match.end()
            if match[0].startswith(("```", "{python.eval(")):
                emit(python.render(match[0]))
                continue
            if match[0].startswith("<"):
                emit(match[0])
                continue
            name = match[1]
            if name:
                if name in stack:
                    raise ValueError(f"Circular wildcard: {name}")
                if name not in lists:
                    lists[name] = read_list(root.resolve(), name)
                selected = choose(lists[name], rng)
                if picks is not None and len(picks) < 32 and max(len(name), len(selected)) <= 128:
                    picks.append([name, selected])
            else:
                options, start = group(text, start)
                if len(options) < 2:
                    if options and CALL.match(options[0].lstrip()):
                        emit(script.evaluate(options[0]))
                        continue
                    emit(text[match.start():start])
                    continue
                previous = "".join(parts) if options[0].startswith("if ") else ""
                selected = select(options, rng, previous)
            expand(selected, stack + (name,))
        emit(text[start:])

    # Bound substitutions before allocating a potentially large joined string.
    budget = LIMIT - len(template)

    def substitute(match):
        nonlocal budget
        value = inputs.get(match[1], match[0])
        budget -= len(value) - len(match[0])
        if budget < 0:
            raise ValueError("Input substitution too long")
        return value

    if budget < 0:
        raise ValueError("Template too long")
    expand(VARIABLE.sub(substitute, without_comments(template)))
    text = "".join(parts)
    return clean(text) if cleanup else text
