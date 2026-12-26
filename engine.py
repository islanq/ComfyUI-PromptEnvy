"""Seeded template expansion, independent of ComfyUI."""
import math
import random
import re
from pathlib import Path

from .wildcard_readers import read_list
from . import native_snippets, script_settings
from .microscript import CALL, Script

WILDCARDS = Path(__file__).parent / "wildcards"
DISABLED_LORA = re.compile(r"<lora-off:[^:<>\r\n]+:[+-]?(?:\d+(?:\.\d*)?|\.\d+)>", re.I)
TOKEN = re.compile(r"(?i:<lora:[^<>{}\r\n]+\.(?:safetensors|ckpt|pt|bin|pth):[+-]?[\d.]+>)|__(?P<wildcard>[\w./-]+?)__|\{")
# Keep all {{LoRA.*}} references in the logical mapping namespace.
BROADCAST_PROMPT = re.compile(
    r"\{\{(?!(?i:lora\.(?:prompt|text|loras))\}\})(?P<broadcaster>[^{}\r\n]+)\.(?P<broadcast_field>(?i:prompt|text|loras))\}\}")
EXPANSION = re.compile(native_snippets.PATTERN + r"|\$\{|" + BROADCAST_PROMPT.pattern + "|" + TOKEN.pattern)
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


def resolve(template, seed, inputs, cleanup=False, root=WILDCARDS, overrides=None, picks=None, order=None, sources=None,
            broadcaster=None):
    rng = random.Random(seed)
    script = Script(rng, sources)
    python = native_snippets.Session()
    lists = dict(overrides or {})
    remaining = 1024
    locals_ = {}

    def lookup(name):
        if name not in locals_:
            raise ValueError(f"Undefined local variable: {name}")
        if locals_[name] is None:
            raise ValueError(f"Circular local variable: {name}")
        return locals_[name]


    order = order or script_settings.resolution_order()
    budget_left = LIMIT

    def tokens(text):
        nonlocal remaining
        start = 0
        while match := EXPANSION.search(text, start):
            remaining -= 1
            if remaining < 0:
                raise ValueError("Too many prompt expansions")
            literal = text[start:match.start()]
            if match[0] == "${":
                options, start = group(text, match.end())
                if not options:
                    raise ValueError("Unclosed local variable")
                head = options[0].strip()
                declaration = re.fullmatch(r"([A-Za-z_]\w*)\s*=(.*)", head, re.S)
                condition = re.fullmatch(r"if\s+([A-Za-z_]\w*)\s*==\s*([^?]+)\?(.*)", head, re.S)
                if declaration and len(options) == 1:
                    line = text[text.rfind("\n", 0, match.start()) + 1:match.start()]
                    tail = re.match(r"[ \t]*(?:\r?\n|$)", text[start:])
                    if not line.strip() and tail:
                        literal = literal.rstrip(" \t")
                        start += tail.end()
                    yield "literal", literal
                    yield "assign", (declaration[1], declaration[2].strip())
                elif condition and len(options) == 2:
                    yield "literal", literal
                    yield "test", (condition[1], condition[2].strip(), condition[3].strip(), options[1].strip())
                elif len(options) == 1 and re.fullmatch(r"[A-Za-z_]\w*", head):
                    yield "literal", literal
                    yield "reference", head
                else:
                    raise ValueError("Expected ${name}, ${name=value} or ${if name==value?yes|no}")
                continue
            yield "literal", literal
            start = match.end()
            if match[0].startswith(("```", "{python.eval(")):
                yield "python", match[0]
            elif match[0].startswith("<"):
                yield "literal", match[0]
            elif (name := match["broadcaster"]) is not None:
                # Broadcast text has already been resolved, including any scripts.
                yield "literal", (broadcaster or {}).get((name, match["broadcast_field"].lower()), match[0])
            elif match["wildcard"]:
                yield "wildcard", match["wildcard"]
            else:
                options, start = group(text, start)
                if len(options) > 1:
                    yield "choice", options
                elif options and CALL.match(options[0].lstrip()):
                    yield "function", options[0]
                else:
                    yield "literal", text[match.start():start]
        yield "literal", text[start:]

    def expand(text, stack=(), previous=lambda: ""):
        nonlocal budget_left
        if len(text) > LIMIT or len(stack) > 32:
            raise ValueError("Prompt size or nesting limit exceeded")
        text = without_comments(text)
        if DISABLED_LORA.search(text):
            text = re.sub(DISABLED_LORA.pattern + r"[ \t]*,[ \t]*", "", text, flags=re.I)
            text = re.sub(r",[ \t]*" + DISABLED_LORA.pattern, "", text, flags=re.I)
            text = DISABLED_LORA.sub("", text)
        pending = []

        def argument(rest, quoted=False):
            # Resolve one whole argument as data. A comma or parenthesis in a
            # wildcard value must never create another argument or script.
            if rest.startswith("${"):
                options, stop = group(rest, 2)
                if not options:
                    raise ValueError("Unclosed local argument")
            elif rest.startswith("{"):
                options, stop = group(rest, 1)
                if not options:
                    raise ValueError("Unclosed choice in function argument")
            else:
                match = TOKEN.match(rest)
                if not match:
                    raise ValueError("Invalid wildcard argument")
                stop = match.end()
            value = expand(rest[:stop], stack + (None,))
            if quoted:
                return value
            if re.fullmatch(r"[+-]?\d{1,16}", value):
                value = int(value)
            elif re.fullmatch(r"[+-]?(?:\d+\.\d*|\.\d+)", value):
                value = float(value)
            return value, rest[stop:]

        def put(index, value):
            nonlocal budget_left
            budget_left -= len(value)
            if budget_left < 0:
                raise ValueError("Expanded prompt too long")
            parts[index] = value

        def execute(index, kind, body):
            put(index, python.render(body) if kind == "python" else str(script.run(body)))

        def flush():
            for job in pending:
                execute(*job)
            pending.clear()

        def prefix():
            # Conditional choices need the actual output to their left.
            flush()
            return previous() + "".join(parts[:i])

        def assign(value):
            key, source = value
            if key in locals_:
                raise ValueError(f"Duplicate local variable: {key}")
            locals_[key] = None
            locals_[key] = expand(source, stack + (None,), prefix)

        items = list(tokens(text))
        parts = [""] * len(items)
        if order == "Functions first":
            for i, (kind, value) in enumerate(items):
                if kind == "assign":
                    assign(value)
                elif kind in ("function", "python"):
                    execute(i, kind, script.prepare(value, argument) if kind == "function" else value)
        for i, (kind, value) in enumerate(items):
            if kind == "literal":
                put(i, value)
            elif kind == "assign":
                if order != "Functions first":
                    assign(value)
            elif kind == "reference":
                put(i, lookup(value))
            elif kind == "test":
                key, expected, yes, no = value
                parts[i] = expand(yes if lookup(key) == expected else no, stack + (None,), prefix)
            elif kind in ("function", "python"):
                if order != "Functions first":
                    job = (i, kind, script.prepare(value, argument) if kind == "function" else value)
                    if order == "Local text first":
                        pending.append(job)
                    else:
                        execute(*job)
            else:
                if kind == "wildcard":
                    if value in stack:
                        raise ValueError(f"Circular wildcard: {value}")
                    if value not in lists:
                        lists[value] = read_list(root.resolve(), value)
                    selected = choose(lists[value], rng)
                    if picks is not None and len(picks) < 32 and max(len(value), len(selected)) <= 128:
                        picks.append([value, selected])
                    name = value
                else:
                    selected = select(value, rng, prefix() if value[0].startswith("if ") else "")
                    name = None
                parts[i] = expand(selected, stack + (name,), prefix)
        flush()
        return "".join(parts)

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
    text = expand(VARIABLE.sub(substitute, without_comments(template)))
    return clean(text) if cleanup else text
