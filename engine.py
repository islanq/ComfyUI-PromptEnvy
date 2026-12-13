"""Seeded template expansion, independent of ComfyUI."""
import math
import random
import re
from pathlib import Path

WILDCARDS = Path(__file__).parent / "wildcards"
TOKEN = re.compile(r"__([\w./-]+?)__|\{([^{}]*\|[^{}]*)\}")
VARIABLE = re.compile(r"\{\{(input_1|caption)\}\}")
LIMIT = 65536


def choose(options, rng):
    values, weights = [], []
    for option in options:
        prefix, sep, value = option.partition("::")
        weight = float(prefix) if sep else 1
        if not math.isfinite(weight) or weight < 0:
            raise ValueError("Weights must be finite and nonnegative")
        weights.append(weight)
        values.append((value if sep else option).strip())
    if not 0 < sum(weights) < math.inf:
        raise ValueError("Expected a positive finite total weight")
    return rng.choices(values, weights=weights)[0]


def read_list(root, name):
    path = (root / (name + ".txt")).resolve()
    if root not in path.parents or not path.is_file():
        raise ValueError(f"Unknown or unsafe wildcard: {name}")
    with path.open(encoding="utf-8-sig") as stream:
        options = [line.strip() for line in stream
                   if line.strip() and not line.lstrip().startswith("#")]
    if not options:
        raise ValueError(f"Empty wildcard: {name}")
    return options


def clean(text):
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
    return ", ".join(dict.fromkeys(filter(None, tags)))


def resolve(template, seed, inputs, cleanup=False, root=WILDCARDS):
    rng = random.Random(seed)
    lists = {}
    remaining = 1024

    def expand(text, stack=()):
        nonlocal remaining
        if len(text) > LIMIT or len(stack) > 32:
            raise ValueError("Prompt size or nesting limit exceeded")
        parts, length, start = [], 0, 0
        for match in TOKEN.finditer(text):
            remaining -= 1
            if remaining < 0:
                raise ValueError("Too many prompt expansions")
            name, inline = match.groups()
            if name:
                if name in stack:
                    raise ValueError(f"Circular wildcard: {name}")
                if name not in lists:
                    lists[name] = read_list(root.resolve(), name)
                options = lists[name]
            else:
                options = inline.split("|")
            value = expand(choose(options, rng), stack + (name,))
            length += match.start() - start + len(value)
            if length > LIMIT:
                raise ValueError("Expanded prompt too long")
            parts.extend((text[start:match.start()], value))
            start = match.end()
        result = "".join(parts) + text[start:]
        if len(result) > LIMIT:
            raise ValueError("Expanded prompt too long")
        return result

    text = expand(VARIABLE.sub(lambda m: inputs.get(m[1], ""), template))
    return clean(text) if cleanup else text
