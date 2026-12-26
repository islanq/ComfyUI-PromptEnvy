"""Resolve a fresh, branch-local snapshot before ComfyUI validates each queue entry."""
from collections import defaultdict
import hashlib
import json
from . import script_settings
import re
from pathlib import PureWindowsPath

from .engine import BROADCAST_PROMPT, LIMIT, VARIABLE, resolve, without_comments
from .loras import TAG, extract, apply_display
from .lora_catalog import stem
from . import adapters
from .generation_info import bind_info
from .seeds import MAX, bind_seeds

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


MAPPED = re.compile(r"\{\{(?i:lora)\.(?P<logical>[A-Za-z_][\w-]{0,63})\}\}")
CLIENT_LORA = re.compile(MAPPED.pattern + "|(?i:" + TAG.pattern + ")")


def _lora_key(path):
    return stem(path.replace("\\", "/")).casefold()


def _relative_lora(path):
    return (path and len(path) <= 1024 and not re.search(r"[<>:{}|\r\n]", path)
            and not PureWindowsPath(path).anchor and ".." not in PureWindowsPath(path).parts)


def mapping_table(state, *, client=False):
    rows = state.get("mappings", [])
    if not isinstance(rows, list) or len(rows) > 256:
        raise ValueError("Expected up to 256 LoRA mappings")
    table = {}
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Invalid LoRA mapping")
        name = _literal(row, "name").strip()
        source = _literal(row, "source").strip()
        if source and not client:
            continue
        family = _literal(row, "family").strip().casefold()
        alias = re.fullmatch(r"[A-Za-z_][\w-]{0,63}", name)
        disabled = row.get("disabled") is True
        path = "" if disabled else _literal(row, "path").strip()
        # The editor can save an unfinished row. It becomes active once its
        # family and filenames (or legacy logical name) are entered.
        if "source" in row and (not family or not (source or alias) or not (disabled or path)):
            continue
        if not (source or alias) or not family:
            raise ValueError("Enter a logical LoRA name like Character and a target family")
        if source and not _relative_lora(source):
            raise ValueError(f"Choose a relative source LoRA name for {name or family}")
        key = ("source", _lora_key(source), family) if source else (name, family)
        if key in table:
            raise ValueError(f"Duplicate LoRA mapping for {source or name} in {family}")
        if disabled:
            table[key] = ""
            continue
        if not _relative_lora(path):
            raise ValueError(f"Choose a relative LoRA path for {name or source} in {family}")
        weight = row.get("weight", 1)
        if source and weight is None:
            weight = 1
        if type(weight) not in (float, int) or not -1000 <= weight <= 1000:
            raise ValueError(f"Invalid weight for {name or source} in {family}")
        number = f"{weight:.6f}".rstrip("0").rstrip(".")
        table[key] = f"<lora:{path}:{number}>"
    return table


def _replacement(table, name, family):
    path = _lora_key(name)
    base = path.rsplit("/", 1)[-1]
    if ("source", path, family) in table:
        return table["source", path, family]
    if "/" in path:
        return table.get(("source", base, family))
    matches = [tag for key, tag in table.items() if len(key) == 3 and key[-1] == family
               and key[1].rsplit("/", 1)[-1] == base]
    if len(matches) > 1:
        raise ValueError(f"Multiple LoRA mappings match {name}. Use its relative path in the prompt.")
    return matches[0] if matches else None


def map_loras(text, table, family, *, client=False):
    # Apply after shared choices resolve, so a nested client uses the consuming pass's family.
    family = family.strip()
    key = family.casefold()
    pattern = CLIENT_LORA if client and any(len(rule) == 3 and rule[-1] == key for rule in table) else MAPPED
    budget = LIMIT - len(text)
    def replace(match):
        nonlocal budget
        name = match["logical"]
        if name is not None:
            if not family:
                raise ValueError(f"Set a target family for LoRA {name}")
            tag = table.get((name, key))
            if tag is None:
                raise ValueError(f"No LoRA mapping for {name} in {family}. Add a mapping or disable it explicitly.")
        else:
            tag = _replacement(table, match["name"], key) if family and not match["off"] else None
            if tag is None:
                return match[0]
        budget -= len(tag) - len(match[0])
        if budget < 0:
            raise ValueError("Mapped prompt too long")
        return tag or "\x00"
    result = pattern.sub(replace, text)
    if result == text:
        return text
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
            refs = {key: visit(key, (*trail, name)) for key in dict.fromkeys(VARIABLE.findall(without_comments(template)))}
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


def _upstream(prompt, node):
    pending, visited = [node], set()
    while pending:
        key = pending.pop()
        if key in visited:
            continue
        visited.add(key)
        entry = prompt.get(key)
        if isinstance(entry, dict) and isinstance(entry.get("inputs"), dict):
            pending.extend(str(link[0]) for link in entry["inputs"].values()
                           if isinstance(link, list) and len(link) == 2 and type(link[1]) is int)
    return visited


def prepare(data, *, preview=False, broadcaster_prompt=None):
    prompt = data.get("prompt", {})
    if not isinstance(prompt, dict):
        return data
    apply_display(data)
    bind_seeds(prompt)
    directors = defaultdict(list)
    definitions = {}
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
            directors[group].append((str(node_id), fields.get("seed")))
            bases[group] = fields.get("adapter")
            definitions[group] = fields.get("variables", "[]")
            if isinstance(fields.get("seed"), list):
                continue
            if fields.get("variables"):
                try:
                    state = resolve_variables(_literal(fields, "variables"), fields.get("seed"))
                    tables[group] = mapping_table(state, client=True)
                    defaults[group] = state["family"]
                    variables[group] = state["values"]
                    fields["variables"] = json.dumps(state, ensure_ascii=False)
                except (ValueError, OSError) as exc:
                    errors[group] = str(exc)
        elif node.get("class_type") == CLIENT:
            fields.pop("snapshot", None)
            fields.pop("director_prompt", None)
            clients.append((str(node_id), group, fields, str(node_id) in consumers))
            name = fields.get("name")
            if fields.get("mode") == "Envyous Client" and isinstance(name, str):
                groups[group][name.strip()].append(fields)

    memo = {}
    broadcast_fields = {}
    if broadcaster_prompt is not None:
        tags = []
        _, text, _ = extract(broadcaster_prompt, "", tags=tags)
        broadcast_fields = {"prompt": broadcaster_prompt, "text": text, "loras": ", ".join(tags)}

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
            seed = client_seed(directors[group][0][1], name, fields)
            template = _literal(fields, "template")
            values = {ref: shared(group, ref, (*trail, name))[0]
                      for ref in dict.fromkeys(VARIABLE.findall(without_comments(template)))}
            broadcaster = {(group, field): text for field, text in broadcast_fields.items()}
            memo[key] = resolve(template, seed, values, broadcaster=broadcaster), seed
        return memo[key]

    def dependencies(group, fields):
        # Only capture reachable clients so unrelated edits keep their cache keys.
        pending, visited, peers = [fields], set(), []
        while pending:
            peer = pending.pop()
            if id(peer) in visited:
                continue
            visited.add(id(peer))
            peers.append(peer)
            template = peer.get("template")
            if isinstance(template, str):
                for ref in VARIABLE.findall(without_comments(template)):
                    pending.extend(groups[group].get(ref, []))
        return peers

    for node_id, group, fields, uses_adapter in clients:
        director_id, master = directors[group][0] if group and len(directors[group]) == 1 else (None, None)
        standalone = fields.get("mode") == "Standalone"
        if not standalone and uses_adapter and "adapter" not in fields and isinstance(bases.get(group), list):
            fields["adapter"] = bases[group].copy()
        external = isinstance(master, list) and len(master) == 2 and str(master[0]) in prompt
        if isinstance(fields.get("seed_value"), list):
            fields["seed_mode"] = "fixed"
        if standalone or master is not None:
            peers = [fields] if standalone else dependencies(group, fields)
            if not standalone and isinstance(fields.get("name"), str) and len(groups[group][fields["name"].strip()]) != 1:
                fields["snapshot"] = json.dumps(dict(error="Expected exactly one client named " + fields["name"]))
                continue
            references = {match["broadcaster"] for peer in peers if isinstance(peer.get("template"), str)
                          for match in BROADCAST_PROMPT.finditer(without_comments(peer["template"]))}
            if references:
                if standalone or references != {group}:
                    fields["snapshot"] = json.dumps(dict(
                        error=f"Use Envyous Client mode and {{{{{group}.prompt}}}} for this Director"))
                    continue
                if preview and broadcaster_prompt is None:
                    fields["snapshot"] = json.dumps(dict(error="Resolve the Director prompt to preview this client."))
                    continue
                if not preview:
                    if node_id in _upstream(prompt, director_id):
                        fields["snapshot"] = json.dumps(dict(error="Circular dependency between the Director and client."))
                        continue
                    fields["director_prompt"] = [director_id, 0]
            if "director_prompt" in fields or (external and not standalone) or any(isinstance(p.get("seed_value"), list) for p in peers):
                if external and not standalone:
                    fields["master_seed"] = master
                records = []
                for index, peer in enumerate(peers):
                    record = {key: peer[key] for key in ("name", "template", "family", "seed_mode", "seed_value")
                              if key in peer}
                    if isinstance(record.get("seed_value"), list):
                        record["seed_mode"] = "fixed"
                        if index:
                            fields[f"peer_seed_{index}"] = record["seed_value"]
                    records.append(record)
                fields["snapshot"] = json.dumps(dict(deferred=True, peers=records, variables=definitions.get(group),
                                                      master=None if external else master))
                continue
        try:
            if fields.get("mode") == "Standalone":
                seed = _seed(fields.get("seed_value", 0))
                text = resolve(_literal(fields, "template"), seed, {})
                if MAPPED.search(text):
                    raise ValueError("Switch to Envyous Client mode to use LoRA mappings")
            else:
                text, seed = shared(group, _literal(fields, "name").strip())
                family = _literal(fields, "family").strip() or defaults.get(group, "")
                text = map_loras(text, tables.get(group, {}), family, client=True)
            result = dict(text=text, seed=seed)
        except (ValueError, OSError) as exc:
            # A broken unused branch should not prevent another output from running.
            result = dict(error=str(exc))
        fields["snapshot"] = json.dumps(result, ensure_ascii=False)
    bind_info(prompt)
    return data


class ClientInputs(dict):
    """Queue-only sockets for the Director prompt and shared seeds."""
    def __contains__(self, key):
        return super().__contains__(key) or key in ("director_prompt", "master_seed") or bool(re.fullmatch(r"peer_seed_\d+", key))

    def __missing__(self, key):
        if key in self:
            return ("STRING" if key == "director_prompt" else "INT", {"forceInput": True})
        raise KeyError(key)


class EnvyousClient:
    CATEGORY = "PromptEnvy"
    FUNCTION = "emit"
    RETURN_TYPES = ("STRING", "INT", "LORA_STACK", "STRING", adapters.TYPE)
    RETURN_NAMES = ("text", "seed", "lora_stack", "clean_text", "adapter")

    @classmethod
    def INPUT_TYPES(cls):
        return {"hidden": {"script_scope": "ENVY_SCRIPT_SCOPE"}, "required": {
            "name": ("STRING", {"default": "Character"}),
            "mode": (["Envyous Client", "Standalone"],),
            "director": ("STRING", {"default": "Main"}),
            "template": ("STRING", {"multiline": True, "dynamicPrompts": False, "default": ""}),
            "seed_mode": (["derived", "inherit", "fixed", "offset"],),
            "seed_value": ("INT", {"default": 0, "min": 0, "max": MAX, "control_after_generate": False}),
        }, "optional": ClientInputs({"snapshot": ("STRING", {"forceInput": True}), "family": ("STRING", {"default": ""}),
                        "adapter": (adapters.TYPE,), "seed_source": ("PROMPTENVY_SEED_SOURCE",)})}

    @script_settings.scoped
    def emit(self, name, mode, director, template, seed_mode, seed_value, snapshot=None, family="", adapter=None, seed_source="",
             master_seed=None, director_prompt=None, **peer_seeds):
        if not snapshot:
            raise ValueError("Missing Envyous Client snapshot. Queue through ComfyUI's prompt server.")
        value = json.loads(snapshot)
        if value.get("deferred"):
            if mode == "Standalone":
                value = dict(text=resolve(template, _seed(seed_value), {}), seed=seed_value)
                if MAPPED.search(value["text"]):
                    raise ValueError("Switch to Envyous Client mode to use LoRA mappings")
            else:
                peers = value["peers"]
                for index, peer in enumerate(peers):
                    if isinstance(peer.get("seed_value"), list):
                        peer["seed_value"] = _seed(seed_value if not index else peer_seeds.get(f"peer_seed_{index}"))
                settings = value["variables"] or "[]"
                result = preview_clients(dict(seed=master_seed if master_seed is not None else value["master"],
                                              clients=peers, variables=json.loads(settings),
                                              director=director, director_prompt=director_prompt))
                value = result["clients"][0]
        if "error" in value:
            raise ValueError(f"Envyous Client {name}: {value['error']}")
        text = value["text"]
        stack, clean, _ = extract(text, "")
        return text, value["seed"], stack, clean, adapters.bind(adapter, stack, clean)


def preview_clients(data):
    if not isinstance(data, dict) or not isinstance(data.get("clients"), list) or len(data["clients"]) > 256:
        raise ValueError("Expected up to 256 clients")
    group = _literal(data, "director", "Main").strip()
    broadcaster_prompt = data.get("director_prompt")
    if broadcaster_prompt is not None and not isinstance(broadcaster_prompt, str):
        raise ValueError("Expected resolved Director prompt text")
    prompt = {"main": {"class_type": "PromptEnvy", "inputs": {"seed": _seed(data.get("seed")), "director":group}}}
    for index, fields in enumerate(data["clients"]):
        if not isinstance(fields, dict):
            raise ValueError("Invalid client")
        prompt[index] = {"class_type": CLIENT, "inputs": dict(fields, mode="Envyous Client", director=group)}
    main = prompt["main"]["inputs"]
    main["variables"] = json.dumps(data.get("variables", []))
    prepare({"prompt": prompt}, preview=True, broadcaster_prompt=broadcaster_prompt)
    state = json.loads(main["variables"])
    if not isinstance(state, dict) or "values" not in state:
        mapping_table(resolve_variables(data.get("variables", []), main["seed"]), client=True)
        raise ValueError("Invalid variables")
    clients = [json.loads(prompt[i]["inputs"]["snapshot"]) for i in range(len(data["clients"]))]
    return {"clients": clients, "values": state["values"]} if "variables" in data else clients
