"""Small expression grammar. Only server-registered functions are callable."""
import inspect
import json
import logging
import math
import re

from . import user_functions, script_local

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


def integer(rng, low, high):
    if type(low) is not int or type(high) is not int:
        raise ValueError("rand.int requires integer bounds")
    if number(low) > number(high):
        raise ValueError("rand.int minimum exceeds maximum")
    return rng.randint(low, high)


def concat(rng, *values):
    parts = [str(value) for value in values]
    if sum(map(len, parts)) > 65536:
        raise ValueError("Combined text exceeds prompt limit")
    return "".join(parts)


def rounded(rng, value, digits=2):
    if type(digits) is not int or not 0 <= digits <= 15:
        raise ValueError("round precision must be 0–15")
    return round(number(value), digits)


def civitai(rng, family, *tags):
    from .script_civitai import random_prompt
    return random_prompt(rng, family, *tags)


register("local.textGen", script_local.text_gen)
register("local.ggufGen", script_local.gguf_gen)
register("rand.float", uniform)
register("rand.int", integer)
register("text.concat", concat)
register("round", rounded)
register("api.civitai.getRandomPrompt", civitai)


try:
    user_functions.load(FUNCTIONS)
except (OSError, SyntaxError, ValueError, TypeError, RecursionError) as exc:
    logging.error("[EnvyPrompt] Cannot load user/functions.txt: %s", exc)


def parse(text, depth=0, local=None):
    if depth > 12:
        raise ValueError("Script nesting exceeds 12 levels")
    text = text.lstrip()
    if local and text.startswith(("{", "__", "${")):
        return local(text)
    call = CALL.match(text)
    if not call:
        if text.startswith('"'):
            value, end = json.JSONDecoder().raw_decode(text)
            if local:
                value = re.sub(r"\$\{[A-Za-z_]\w*\}", lambda m: local(m[0], quoted=True), value)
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
            arg, rest = parse(rest, depth + 1, local)
            args.append(arg)
            rest = rest.lstrip()
            if not rest.startswith(","):
                break
            rest = rest[1:]
    if not rest.startswith(")"):
        raise ValueError(f"Expected closing parenthesis for {name}")
    try:
        user_functions.signature_of(FUNCTIONS[name]).bind(None, *args)
    except TypeError as exc:
        raise ValueError(f"Invalid arguments for {name}: {exc}") from exc
    return (name, args), rest[1:]


class Script:
    def __init__(self, rng):
        self.rng = rng
        self.calls = 0
        self.remote = 0
        self.generations = 0

    def prepare(self, expression, local=None):
        if len(expression) > 2048:
            raise ValueError("Script exceeds 2048 characters")
        tree, rest = parse(expression, local=local)
        if rest.strip():
            raise ValueError("Unexpected text after script call")
        return tree

    def evaluate(self, expression):
        return str(self.run(self.prepare(expression)))

    def run(self, node, bindings=None, depth=0):
        if depth > 32:
            raise ValueError("Combined function nesting exceeds 32 levels")
        if isinstance(node, user_functions.Reference):
            return bindings[node.name]
        if not isinstance(node, tuple):
            return node
        name, args = node
        self.calls += 1
        self.generations += name in ("local.textGen", "local.ggufGen")
        if self.generations > 4:
            raise ValueError("At most four local generations per prompt")
        self.remote += name.startswith("api.")
        if self.calls > 128 or self.remote > 4:
            raise ValueError("Script limit exceeded (128 calls, 4 API calls per prompt)")
        function = FUNCTIONS[name]
        values = [self.run(arg, bindings, depth + 1) for arg in args]
        if isinstance(function, user_functions.Definition):
            return self.run(function.body, dict(zip(function.params, values)), depth + 1)
        return function(self.rng, *values)


def suggestions():
    from .script_civitai import FAMILIES, tag_names
    from .native_snippets import APPROVED
    functions = []
    for name, func in FUNCTIONS.items():
        params = []
        for param in list(user_functions.signature_of(func).parameters.values())[1:]:
            label = ("..." if param.kind == param.VAR_POSITIONAL else "") + param.name
            if param.default is not param.empty:
                label += "=2" if name == "round" and param.name == "digits" else " (optional)"
            params.append(label)
        functions.append(dict(name=name, params=params))
    if APPROVED:
        functions.append(dict(name="python.eval", params=["approved expression"]))
    return dict(functions=functions, families=list(FAMILIES), tags=tag_names())
