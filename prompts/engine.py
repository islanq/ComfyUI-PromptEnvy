"""Seeded template expansion, independent of ComfyUI."""
import math
import random
import re
from pathlib import Path

from .wildcard_readers import read_list
from ..scripting import native_snippets
from ..shared import script_settings
from ..scripting.microscript import CALL, Script

WILDCARDS = Path(__file__).parents[1] / "wildcards"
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


def without_disabled_loras(text):
    """Remove switched-off LoRA tags, each with one of the commas around it."""
    if not DISABLED_LORA.search(text):
        return text
    text = re.sub(DISABLED_LORA.pattern + r"[ \t]*,[ \t]*", "", text, flags=re.I)
    text = re.sub(r",[ \t]*" + DISABLED_LORA.pattern, "", text, flags=re.I)
    return DISABLED_LORA.sub("", text)


def fill_inputs(text, inputs, budget):
    """Replace {{name}} with connected inputs, adding at most `budget` characters. Other names stay as they are."""
    # Count before joining, so the result never becomes a huge string.

    def substitute(match):
        nonlocal budget
        value = inputs.get(match[1], match[0])
        budget -= len(value) - len(match[0])
        if budget < 0:
            raise ValueError("Input substitution too long")
        return value
    return VARIABLE.sub(substitute, text)


def local_token(text, match):
    """Read the ${...} that starts at match. Returns the text before it, its kind and value, and where it ends."""
    before = text[:match.start()]
    options, end = group(text, match.end())
    if not options:
        raise ValueError("Unclosed local variable")
    head = options[0].strip()
    declaration = re.fullmatch(r"([A-Za-z_]\w*)\s*=(.*)", head, re.S)
    condition = re.fullmatch(r"if\s+([A-Za-z_]\w*)\s*==\s*([^?]+)\?(.*)", head, re.S)
    if declaration and len(options) == 1:
        # A declaration alone on its line leaves no empty line behind.
        line = before[before.rfind("\n") + 1:]
        tail = re.match(r"[ \t]*(?:\r?\n|$)", text[end:])
        if not line.strip() and tail:
            before = before.rstrip(" \t")
            end += tail.end()
        return before, "assign", (declaration[1], declaration[2].strip()), end
    if condition and len(options) == 2:
        return before, "test", (condition[1], condition[2].strip(), condition[3].strip(), options[1].strip()), end
    if len(options) == 1 and re.fullmatch(r"[A-Za-z_]\w*", head):
        return before, "reference", head, end
    raise ValueError("Expected ${name}, ${name=value} or ${if name==value?yes|no}")


class _Resolution:
    """What one resolved prompt shares, however deeply its choices nest: the random draws, variables and limits."""

    def __init__(self, seed, root, order, lists, picks, sources, broadcaster):
        self.rng = random.Random(seed)
        self.script = Script(self.rng, sources)
        self.python = native_snippets.Session()
        self.root = root
        self.order = order or script_settings.resolution_order()
        self.lists = dict(lists or {})
        self.picks = picks
        self.broadcaster = broadcaster or {}
        # A variable is None while its own value is being worked out.
        self.variables = {}
        self.expansions_left = 1024
        self.length_left = LIMIT

    def tokens(self, text):
        """Split text into literal parts and expansions, as (kind, value) pairs in order."""
        items, start = [], 0
        while match := EXPANSION.search(text, start):
            self.expansions_left -= 1
            if self.expansions_left < 0:
                raise ValueError("Too many prompt expansions")
            if match[0] == "${":
                before, kind, value, end = local_token(text, match)
                items += [("literal", before[start:]), (kind, value)]
                start = end
                continue
            items.append(("literal", text[start:match.start()]))
            start = match.end()
            if match[0].startswith(("```", "{python.eval(")):
                items.append(("python", match[0]))
            elif match[0].startswith("<"):
                # An active LoRA tag. Matching it whole protects underscores in its file name.
                items.append(("literal", match[0]))
            elif (name := match["broadcaster"]) is not None:
                # Broadcast text has already been resolved, including any scripts.
                items.append(("literal", self.broadcaster.get((name, match["broadcast_field"].lower()), match[0])))
            elif match["wildcard"]:
                items.append(("wildcard", match["wildcard"]))
            else:
                options, start = group(text, start)
                if len(options) > 1:
                    items.append(("choice", options))
                elif options and CALL.match(options[0].lstrip()):
                    items.append(("function", options[0]))
                else:
                    items.append(("literal", text[match.start():start]))
        items.append(("literal", text[start:]))
        return items

    def expand(self, text, stack=(), previous=lambda: ""):
        """Resolve text completely. `stack` holds the wildcards it came from, `previous` returns the output before it."""
        if len(text) > LIMIT or len(stack) > 32:
            raise ValueError("Prompt size or nesting limit exceeded")
        return _Passage(self, stack, previous).expand(without_disabled_loras(without_comments(text)))

    def lookup(self, name):
        if name not in self.variables:
            raise ValueError(f"Undefined local variable: {name}")
        if self.variables[name] is None:
            raise ValueError(f"Circular local variable: {name}")
        return self.variables[name]

    def draw(self, name):
        """Pick a random line from a wildcard list and note the pick for the history."""
        if name not in self.lists:
            self.lists[name] = read_list(self.root.resolve(), name)
        selected = choose(self.lists[name], self.rng)
        if self.picks is not None and len(self.picks) < 32 and max(len(name), len(selected)) <= 128:
            self.picks.append([name, selected])
        return selected


class _Passage:
    """One piece of text being expanded: the template, a chosen option, a wildcard line or a variable's value."""

    def __init__(self, resolution, stack, previous):
        self.resolution = resolution
        self.stack = stack
        self.previous = previous
        # The output of each token, and the position being worked on.
        self.parts = []
        self.index = 0
        # Scripts that wait until the text around them is resolved.
        self.pending = []

    def expand(self, text):
        # Changing the order of these steps changes the random draws, so saved seeds would give other prompts.
        items = self.resolution.tokens(text)
        self.parts = [""] * len(items)
        scripts_first = self.resolution.order == "Functions first"
        if scripts_first:
            for self.index, (kind, value) in enumerate(items):
                if kind == "assign":
                    self.assign(*value)
                elif kind in ("function", "python"):
                    self.execute(self.script_job(kind, value))
        for self.index, (kind, value) in enumerate(items):
            if kind == "literal":
                self.put(self.index, value)
            elif kind == "reference":
                self.put(self.index, self.resolution.lookup(value))
            elif kind == "test":
                name, expected, yes, no = value
                self.nest(yes if self.resolution.lookup(name) == expected else no)
            elif kind == "wildcard":
                if value in self.stack:
                    raise ValueError(f"Circular wildcard: {value}")
                self.nest(self.resolution.draw(value), value)
            elif kind == "choice":
                self.nest(select(value, self.resolution.rng, self.prefix() if value[0].startswith("if ") else ""))
            elif scripts_first:
                continue
            elif kind == "assign":
                self.assign(*value)
            elif self.resolution.order == "Local text first":
                self.pending.append(self.script_job(kind, value))
            else:
                self.execute(self.script_job(kind, value))
        self.flush()
        return "".join(self.parts)

    def put(self, index, value):
        self.resolution.length_left -= len(value)
        if self.resolution.length_left < 0:
            raise ValueError("Expanded prompt too long")
        self.parts[index] = value

    def nest(self, text, wildcard=None):
        """Expand the text chosen for this position. Its own parts already count toward the length limit."""
        self.parts[self.index] = self.resolution.expand(text, self.stack + (wildcard,), self.prefix)

    def assign(self, name, source):
        variables = self.resolution.variables
        if name in variables:
            raise ValueError(f"Duplicate local variable: {name}")
        variables[name] = None
        variables[name] = self.resolution.expand(source, self.stack + (None,), self.prefix)

    def prefix(self):
        """All output so far. Conditional choices search the actual text to their left."""
        self.flush()
        return self.previous() + "".join(self.parts[:self.index])

    def script_job(self, kind, value):
        """A script to run later. Its wildcards and choices are drawn now."""
        return self.index, kind, self.resolution.script.prepare(value, self.argument) if kind == "function" else value

    def execute(self, job):
        index, kind, body = job
        self.put(index, self.resolution.python.render(body) if kind == "python" else str(self.resolution.script.run(body)))

    def flush(self):
        for job in self.pending:
            self.execute(job)
        self.pending.clear()

    def argument(self, rest, quoted=False):
        """Resolve the expansion at the start of a function's remaining arguments.

        The result is data. A comma or parenthesis in a wildcard value never creates another argument or script.
        """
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
        value = self.resolution.expand(rest[:stop], self.stack + (None,))
        if quoted:
            return value
        if re.fullmatch(r"[+-]?\d{1,16}", value):
            value = int(value)
        elif re.fullmatch(r"[+-]?(?:\d+\.\d*|\.\d+)", value):
            value = float(value)
        return value, rest[stop:]


def resolve(template, seed, inputs, cleanup=False, root=WILDCARDS, overrides=None, picks=None, order=None, sources=None,
            broadcaster=None):
    """Turn a template into a prompt. The same seed, inputs and wildcard files always give the same result.

    `overrides` replaces wildcard lists by name. `picks` and `sources` are lists that receive the wildcard lines
    and API records used. `broadcaster` holds text that broadcasting nodes have already resolved.
    """
    if len(template) > LIMIT:
        raise ValueError("Template too long")
    resolution = _Resolution(seed, root, order, overrides, picks, sources, broadcaster)
    text = resolution.expand(fill_inputs(without_comments(template), inputs, LIMIT - len(template)))
    return clean(text) if cleanup else text
