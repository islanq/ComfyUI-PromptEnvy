"""Read function declarations as data. Never import or execute the user's file."""
import ast
from dataclasses import dataclass
import inspect
from pathlib import Path

FILE = Path(__file__).parents[1] / "user" / "functions.txt"


@dataclass(frozen=True)
class Reference:
    name: str


@dataclass(frozen=True)
class Definition:
    params: tuple
    body: object
    signature: inspect.Signature


def signature_of(function):
    return function.signature if isinstance(function, Definition) else inspect.signature(function)


def expression(node, params, registry, depth=0):
    if depth > 12:
        raise ValueError("Function nesting exceeds 12 levels")
    if isinstance(node, ast.Name) and node.id in params:
        return Reference(node.id)
    if isinstance(node, ast.Constant) and type(node.value) in (int, float, str):
        return node.value
    if (isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub)
            and isinstance(node.operand, ast.Constant) and type(node.operand.value) in (int, float)):
        return -node.operand.value
    if isinstance(node, ast.Call) and not node.keywords:
        target = node.func
        names = []
        while isinstance(target, ast.Attribute):
            names.append(target.attr)
            target = target.value
        if isinstance(target, ast.Name):
            name = ".".join([target.id, *reversed(names)])
            if name not in registry:
                raise ValueError(f"Unknown function {name}. Define helpers before using them.")
            args = [expression(arg, params, registry, depth + 1) for arg in node.args]
            signature_of(registry[name]).bind(None, *args)
            return name, args
    raise ValueError("Expected a parameter, literal or registered function call")


def load(registry, path=FILE):
    if not path.is_file():
        return
    with path.open(encoding="utf-8-sig") as stream:
        source = stream.read(65537)
    if len(source) > 65536:
        raise ValueError("Function file exceeds 65536 characters")
    pending = {}
    for node in ast.parse(source).body:
        if not isinstance(node, ast.FunctionDef) or node.decorator_list or node.returns:
            raise ValueError(f"Line {node.lineno}: expected a plain def")
        args = node.args
        if (args.vararg or args.kwarg or args.kwonlyargs or args.posonlyargs or args.defaults
                or any(arg.annotation for arg in args.args) or len(node.body) != 1
                or not isinstance(node.body[0], ast.Return)):
            raise ValueError(f"{node.name} needs plain positional parameters and one return")
        name = "user." + node.name
        if name in registry or name in pending:
            raise ValueError(f"Duplicate function {name}")
        params = tuple(arg.arg for arg in args.args)
        signature = inspect.Signature(inspect.Parameter(p, inspect.Parameter.POSITIONAL_ONLY)
                                      for p in ("_seeded_rng", *params))
        body = expression(node.body[0].value, params, {**registry, **pending})
        pending[name] = Definition(params, body, signature)
    registry.update(pending)
