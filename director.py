"""Resolve a fresh, branch-local snapshot before ComfyUI validates each queue entry."""
from collections import defaultdict
import hashlib
import json
import re
from pathlib import PureWindowsPath

from .engine import LIMIT, VARIABLE, resolve
from .loras import extract
from . import adapters

MAX = 2**53 - 1
CLIENT = "EnvyousClient"


def _literal(fields, key, default=""):
    value = fields.get(key, default)
    if not isinstance(value, str):
        raise ValueError(f"{key} must be a local widget value for queue-time resolution")
    return value


def _seed(value):
    if type(value) is not int or not 0 <= value <= MAX:
        raise ValueError("Use a local integer seed between 0 and 9007199254740991")
    return value


def client_seed(master, name, fields):
    mode = fields.get("seed_mode", "derived")
    if mode == "fixed":
        return _seed(fields.get("seed_value", 0))
    master = _seed(master)
    if mode == "inherit":
        return master
    if mode == "offset":
        return (master + _seed(fields.get("seed_value", 0))) & MAX
    if mode != "derived":
        raise ValueError("Unknown seed mode")
    digest = hashlib.sha256(f"PromptEnvy/v1/{master}/{name}".encode()).digest()
    return int.from_bytes(digest[:8], "big") & MAX


MAPPED = re.compile(r"\{\{(?i:lora)\.([A-Za-z_][\w-]{0,63})\}\}")


def mapping_table(state):
    rows = state.get("mappings", [])
    if not isinstance(rows, list) or len(rows) > 256:
        raise ValueError("Expected up to 256 LoRA mappings")
    table = {}
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Invalid LoRA mapping")
        name = _literal(row, "name").strip()
        family = _literal(row, "family").strip().casefold()
        if not re.fullmatch(r"[A-Za-z_][\w-]{0,63}", name) or not family:
            raise ValueError("Enter a logical LoRA name like Character and a target family")
        key = name, family
        if key in table:
            raise ValueError(f"Duplicate LoRA mapping for {name} in {family}")
        if row.get("disabled") is True:
            table[key] = ""
            continue
        path = _literal(row, "path").strip()
        if (not path or len(path) > 1024 or re.search(r"[<>:{}|\r\n]", path)
                or PureWindowsPath(path).anchor or ".." in PureWindowsPath(path).parts):
            raise ValueError(f"Choose a relative LoRA path for {name} in {family}")
        weight = row.get("weight", 1)
        if type(weight) not in (float, int) or not -1000 <= weight <= 1000:
            raise ValueError(f"Invalid weight for {name} in {family}")
        number = f"{weight:.6f}".rstrip("0").rstrip(".")
        table[key] = f"<lora:{path}:{number}>"
    return table


def map_loras(text, table, family):
    # Apply after shared choices resolve, so a nested client uses the consuming pass's family.
    if not MAPPED.search(text):
        return text
    family = family.strip()
    budget = LIMIT - len(text)
    def replace(match):
        nonlocal budget
        name = match[1]
        if not family:
            raise ValueError(f"Set a target family for LoRA {name}")
        tag = table.get((name, family.casefold()))
        if tag is None:
            raise ValueError(f"No LoRA mapping for {name} in {family}. Add a mapping or disable it explicitly.")
        budget -= len(tag) - len(match[0])
        if budget < 0:
            raise ValueError("Mapped prompt too long")
        return tag or "\x00"
    result = MAPPED.sub(replace, text)
    result = re.sub(r"\x00[ \t]*,[ \t]*", "", result)
    return re.sub(r",[ \t]*\x00|\x00", "", result)


def resolve_variables(raw, seed):
    """Each variable has a private deterministic stream and an optional literal lock."""
    items = json.loads(raw) if isinstance(raw, str) else raw
    config = items if isinstance(items, dict) else {}
    if isinstance(items, dict):
        items = items.get("definitions", [])
    if not isinstance(items, list) or len(items) > 64:
        raise ValueError("Expected up to 64 variables")
    definitions = {}
    for item in items:
        if not isinstance(item, dict):
            raise ValueError("Invalid variable")
        name = _literal(item, "name").strip()
        if not re.fullmatch(r"[A-Za-z_]\w{0,63}", name) or name in ("caption", "input_1"):
            raise ValueError("Use a variable name like Hair_Color without spaces")
        if name in definitions:
            raise ValueError(f"Duplicate variable {name}")
        definitions[name] = item
    values = {}

    def visit(name, trail=()):
        if name in values:
            return values[name]
        if name in trail or len(trail) >= 32:
            raise ValueError("Circular or deep variable reference " + " → ".join((*trail, name)))
        if name not in definitions:
            raise ValueError(f"Unknown variable {name}")
        item = definitions[name]
        if "locked" in item:
            text = _literal(item, "locked")
        else:
            template = _literal(item, "template")
            refs = {key: visit(key, (*trail, name)) for key in dict.fromkeys(VARIABLE.findall(template))}
            roll = _seed(item.get("roll", 0))
            text = resolve(template, client_seed(seed, f"variable/{name}/{roll}", {}), refs)
        if len(text) > 65536:
            raise ValueError("Variable too long")
        values[name] = text
        return text

    for name in definitions:
        visit(name)
    return {"definitions": items, "values": values, "mappings": config.get("mappings", []),
            "family": _literal(config, "family")}


def prepare(data):
    prompt = data.get("prompt", {})
    if not isinstance(prompt, dict):
        return data
    directors = defaultdict(list)
    # Only add a graph dependency for clients with a consumed adapter output.
    adapter_slot = EnvyousClient.RETURN_NAMES.index("adapter")
    consumers = {str(link[0]) for node in prompt.values() if isinstance(node, dict)
                 and isinstance(node.get("inputs"), dict) for link in node["inputs"].values()
                 if isinstance(link, list) and len(link) == 2 and link[1] == adapter_slot}
    bases = {}
    defaults = {}
    variables, errors, tables = {}, {}, {}
    groups = defaultdict(lambda: defaultdict(list))
    clients = []
    for node_id, node in prompt.items():
        if not isinstance(node, dict) or not isinstance(node.get("inputs"), dict):
            continue
        fields = node["inputs"]
        group = fields.get("director", "Main")
        group = group.strip() if isinstance(group, str) else ""
        if node.get("class_type") == "PromptEnvy" and fields.get("broadcast", True) is True:
            directors[group].append(fields.get("seed"))
            bases[group] = fields.get("adapter")
            if fields.get("variables"):
                try:
                    state = resolve_variables(_literal(fields, "variables"), fields.get("seed"))
                    tables[group] = mapping_table(state)
                    defaults[group] = state["family"]
                    variables[group] = state["values"]
                    fields["variables"] = json.dumps(state, ensure_ascii=False)
                except (ValueError, OSError) as exc:
                    errors[group] = str(exc)
        elif node.get("class_type") == CLIENT:
            fields.pop("snapshot", None)
            clients.append((group, fields, str(node_id) in consumers))
            name = fields.get("name")
            if fields.get("mode") == "Envyous Client" and isinstance(name, str):
                groups[group][name.strip()].append(fields)

    memo = {}

    def shared(group, name, trail=()):
        if not group or len(directors[group]) != 1:
            raise ValueError(f"Enable Director broadcast on exactly one PromptEnvy node named '{group}'")
        if not re.fullmatch(r"[A-Za-z_]\w*", name):
            raise ValueError("Use a client name like Hair_Color without spaces")
        if name in trail or len(trail) >= 32:
            raise ValueError("Circular or deep client reference " + " → ".join((*trail, name)))
        if group in errors:
            raise ValueError(errors[group])
        if name in variables.get(group, {}):
            if groups[group].get(name):
                raise ValueError(f"Variable and client share the name {name}")
            return variables[group][name], 0
        key = group, name
        if key not in memo:
            matches = groups[group][name]
            if len(matches) != 1:
                raise ValueError(f"Expected exactly one client named '{name}' in '{group}'")
            fields = matches[0]
            seed = client_seed(directors[group][0], name, fields)
            template = _literal(fields, "template")
            values = {ref: shared(group, ref, (*trail, name))[0]
                      for ref in dict.fromkeys(VARIABLE.findall(template))}
            memo[key] = resolve(template, seed, values), seed
        return memo[key]

    for group, fields, uses_adapter in clients:
        try:
            if fields.get("mode") == "Standalone":
                seed = _seed(fields.get("seed_value", 0))
                text = resolve(_literal(fields, "template"), seed, {})
                if MAPPED.search(text):
                    raise ValueError("Switch to Envyous Client mode to use LoRA mappings")
            else:
                text, seed = shared(group, _literal(fields, "name").strip())
                family = _literal(fields, "family").strip() or defaults.get(group, "")
                text = map_loras(text, tables.get(group, {}), family)
                # Link the original source, never the Director's adapted output.
                base = bases.get(group)
                if uses_adapter and "adapter" not in fields and isinstance(base, list) and len(base) == 2:
                    fields["adapter"] = base.copy()
            result = dict(text=text, seed=seed)
        except (ValueError, OSError) as exc:
            # A broken unused branch should not prevent another output from running.
            result = dict(error=str(exc))
        fields["snapshot"] = json.dumps(result, ensure_ascii=False)
    return data


class EnvyousClient:
    CATEGORY = "PromptEnvy"
    FUNCTION = "emit"
    RETURN_TYPES = ("STRING", "INT", "LORA_STACK", "STRING", adapters.TYPE)
    RETURN_NAMES = ("text", "seed", "lora_stack", "clean_text", "adapter")

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "name": ("STRING", {"default": "Character"}),
            "mode": (["Envyous Client", "Standalone"],),
            "director": ("STRING", {"default": "Main"}),
            "template": ("STRING", {"multiline": True, "dynamicPrompts": False, "default": ""}),
            "seed_mode": (["derived", "inherit", "fixed", "offset"],),
            "seed_value": ("INT", {"default": 0, "min": 0, "max": MAX, "control_after_generate": False}),
        }, "optional": {"snapshot": ("STRING", {"forceInput": True}), "family": ("STRING", {"default": ""}),
                        "adapter": (adapters.TYPE,)}}

    def emit(self, name, mode, director, template, seed_mode, seed_value, snapshot=None, family="", adapter=None):
        if not snapshot:
            raise ValueError("Missing Envyous Client snapshot. Queue through ComfyUI's prompt server.")
        value = json.loads(snapshot)
        if "error" in value:
            raise ValueError(f"Envyous Client {name}: {value['error']}")
        text = value["text"]
        stack, clean, _ = extract(text, "")
        return text, value["seed"], stack, clean, adapters.bind(adapter, stack, clean)


def preview_clients(data):
    if not isinstance(data, dict) or not isinstance(data.get("clients"), list) or len(data["clients"]) > 256:
        raise ValueError("Expected up to 256 clients")
    prompt = {"main": {"class_type": "PromptEnvy", "inputs": {"seed": _seed(data.get("seed"))}}}
    for index, fields in enumerate(data["clients"]):
        if not isinstance(fields, dict):
            raise ValueError("Invalid client")
        prompt[index] = {"class_type": CLIENT, "inputs": dict(fields, mode="Envyous Client", director="Main")}
    main = prompt["main"]["inputs"]
    main["variables"] = json.dumps(data.get("variables", []))
    prepare({"prompt": prompt})
    state = json.loads(main["variables"])
    if not isinstance(state, dict) or "values" not in state:
        mapping_table(resolve_variables(data.get("variables", []), main["seed"]))
        raise ValueError("Invalid variables")
    clients = [json.loads(prompt[i]["inputs"]["snapshot"]) for i in range(len(data["clients"]))]
    return {"clients": clients, "values": state["values"]} if "variables" in data else clients
