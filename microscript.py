"""Small expression grammar. Only server-registered functions are callable."""
import inspect
import json
import math
import re

CALL = re.compile(r"([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*\(")
ARG = re.compile(r'[^,(){}"|]+')
FUNCTIONS = {}


def register(name, function):
    """Trusted extensions register a callable taking (seeded_rng, *arguments)."""
    if not CALL.fullmatch(name + "(") or name in FUNCTIONS or not callable(function):
        raise ValueError(f"Invalid or duplicate script function: {name}")
    FUNCTIONS[name] = function


def number(value):
    if type(value) not in (int, float) or not math.isfinite(value) or abs(value) > 1e15:
        raise ValueError("Expected a finite number within ±10^15")
    return value


def uniform(rng, low, high):
    if number(low) > number(high):
        raise ValueError("rand.float minimum exceeds maximum")
    return rng.uniform(low, high)


def rounded(rng, value, digits=2):
    if type(digits) is not int or not 0 <= digits <= 15:
        raise ValueError("round precision must be 0–15")
    return round(number(value), digits)


def civitai(rng, family, *tags):
    from .script_civitai import random_prompt
    return random_prompt(rng, family, *tags)


register("rand.float", uniform)
register("round", rounded)
register("api.civitai.getRandomPrompt", civitai)


def parse(text, depth=0):
    if depth > 12:
        raise ValueError("Script nesting exceeds 12 levels")
    text = text.lstrip()
    call = CALL.match(text)
    if not call:
        if text.startswith('"'):
            value, end = json.JSONDecoder().raw_decode(text)
            return value, text[end:]
        token = ARG.match(text)
        if not token or not token[0].strip():
            raise ValueError("Expected a script argument")
        value = token[0].strip()
        if re.fullmatch(r"[+-]?\d+", value):
            value = number(int(value))
        elif re.fullmatch(r"[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?", value):
            value = number(float(value))
        return value, text[token.end():]
    name = call[1]
    if name not in FUNCTIONS:
        raise ValueError(f"Unknown script function: {name}")
    rest = text[call.end():].lstrip()
    args = []
    if not rest.startswith(")"):
        while True:
            arg, rest = parse(rest, depth + 1)
            args.append(arg)
            rest = rest.lstrip()
            if not rest.startswith(","):
                break
            rest = rest[1:]
    if not rest.startswith(")"):
        raise ValueError(f"Expected closing parenthesis for {name}")
    try:
        inspect.signature(FUNCTIONS[name]).bind(None, *args)
    except TypeError as exc:
        raise ValueError(f"Invalid arguments for {name}: {exc}") from exc
    return (name, args), rest[1:]


class Script:
    def __init__(self, rng):
        self.rng = rng
        self.calls = 0
        self.remote = 0

    def evaluate(self, expression):
        if len(expression) > 2048:
            raise ValueError("Script exceeds 2048 characters")
        tree, rest = parse(expression)
        if rest.strip():
            raise ValueError("Unexpected text after script call")
        return str(self.run(tree))

    def run(self, node):
        if not isinstance(node, tuple):
            return node
        name, args = node
        self.calls += 1
        self.remote += name.startswith("api.")
        if self.calls > 128 or self.remote > 4:
            raise ValueError("Script limit exceeded (128 calls, 4 API calls per prompt)")
        return FUNCTIONS[name](self.rng, *(self.run(arg) for arg in args))


def suggestions():
    from .script_civitai import FAMILIES, tag_names
    functions = []
    for name, func in FUNCTIONS.items():
        params = []
        for param in list(inspect.signature(func).parameters.values())[1:]:
            label = ("..." if param.kind == param.VAR_POSITIONAL else "") + param.name
            if param.default is not param.empty:
                label += "=2" if name == "round" and param.name == "digits" else " (optional)"
            params.append(label)
        functions.append(dict(name=name, params=params))
    return dict(functions=functions, families=list(FAMILIES), tags=tag_names())
