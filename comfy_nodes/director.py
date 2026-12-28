"""Resolve a fresh, branch-local snapshot before ComfyUI validates each queue entry."""
from collections import defaultdict
import hashlib
import json
from ..shared import script_settings
import re
from pathlib import PureWindowsPath

from ..prompts.engine import BROADCAST_PROMPT, LIMIT, VARIABLE, resolve, without_comments
from ..lora.loras import TAG, extract, apply_display
from ..lora.lora_catalog import stem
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


def _links(fields):
    """The connected inputs among a node's fields, as [node ID, output index]."""
    return [value for value in fields.values() if isinstance(value, list) and len(value) == 2]


def _upstream(prompt, node):
    pending, visited = [node], set()
    while pending:
        key = pending.pop()
        if key in visited:
            continue
        visited.add(key)
        entry = prompt.get(key)
        if isinstance(entry, dict) and isinstance(entry.get("inputs"), dict):
            pending.extend(str(source) for source, slot in _links(entry["inputs"]) if type(slot) is int)
    return visited


class _Group:
    """The PromptEnvy nodes that broadcast under one Director name, and the clients that follow them."""

    def __init__(self, name):
        self.name = name
        self.directors = []
        self.clients = defaultdict(list)
        self.adapter = None
        # The Director's variables as saved, then their resolved values and the LoRA settings saved with them.
        self.variables = None
        self.values = {}
        self.table = {}
        self.family = ""
        self.error = None
        # The Director's finished prompt, by the reference that stands for it. Only known in a preview or while running.
        self.broadcast = {}
        self.resolved = {}

    @property
    def director(self):
        """The ID and seed of the group's only Director, or None twice without exactly one."""
        return self.directors[0] if self.name and len(self.directors) == 1 else (None, None)

    def add_director(self, node_id, fields):
        self.directors.append((node_id, fields.get("seed")))
        self.adapter = fields.get("adapter")
        self.variables = fields.get("variables", "[]")
        # With a connected seed, clients resolve the variables once the seed is known.
        if isinstance(fields.get("seed"), list) or not fields.get("variables"):
            return
        try:
            state = resolve_variables(_literal(fields, "variables"), fields.get("seed"))
            self.table = mapping_table(state, client=True)
            self.family = state["family"]
            self.values = state["values"]
            fields["variables"] = json.dumps(state, ensure_ascii=False)
        except (ValueError, OSError) as exc:
            self.error = str(exc)

    def is_unique(self, name):
        return len(self.clients.get(name, ())) == 1

    def resolve(self, name, trail=()):
        """The text and seed of a variable or client. `trail` holds the references that led to it."""
        if not self.name or len(self.directors) != 1:
            raise ValueError(f"Enable Director broadcast on exactly one PromptEnvy node named '{self.name}'")
        if not re.fullmatch(r"[A-Za-z_]\w*", name):
            raise ValueError("Use a client name like Hair_Color without spaces")
        if name in trail or len(trail) >= 32:
            raise ValueError("Circular or deep client reference " + " → ".join((*trail, name)))
        if self.error is not None:
            raise ValueError(self.error)
        if name in self.values:
            if self.clients.get(name):
                raise ValueError(f"Variable and client share the name {name}")
            return self.values[name], 0
        # Every client that refers to this one gets the same text.
        if name not in self.resolved:
            if not self.is_unique(name):
                raise ValueError(f"Expected exactly one client named '{name}' in '{self.name}'")
            fields = self.clients[name][0]
            seed = client_seed(self.director[1], name, fields)
            template = _literal(fields, "template")
            values = {ref: self.resolve(ref, (*trail, name))[0]
                      for ref in dict.fromkeys(VARIABLE.findall(without_comments(template)))}
            self.resolved[name] = resolve(template, seed, values, broadcaster=self.broadcast), seed
        return self.resolved[name]

    def reachable(self, fields):
        """This client, then every client its template refers to, directly or not.

        Leaving out the others keeps ComfyUI's cached result when an unrelated client changes.
        """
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
                    pending.extend(self.clients.get(ref, []))
        return peers


def _find_groups(prompt):
    """Sort the graph into groups. Returns them by Director name, and each client as (ID, group, fields)."""
    groups, clients = {}, []
    for node_id, node in prompt.items():
        if not isinstance(node, dict) or not isinstance(node.get("inputs"), dict):
            continue
        fields = node["inputs"]
        name = fields.get("director", "Main")
        name = name.strip() if isinstance(name, str) else ""
        group = groups.setdefault(name, _Group(name))
        if node.get("class_type") == "PromptEnvy" and fields.get("broadcast", True) is True:
            group.add_director(str(node_id), fields)
        elif node.get("class_type") == CLIENT:
            fields.pop("snapshot", None)
            fields.pop("director_prompt", None)
            clients.append((str(node_id), group, fields))
            if fields.get("mode") == "Envyous Client" and isinstance(fields.get("name"), str):
                group.clients[fields["name"].strip()].append(fields)
    return groups, clients


def _share_adapter(prompt, group, fields, lent):
    """Give a client the Director's model and CLIP, except those its own Envy Load Adapter replaces.

    `lent` holds the group each Envy Load Adapter already takes from. Returns why it can't take from this one, or None.
    """
    if not isinstance(group.adapter, list):
        return None
    loader, visited, own = None, set(), set()
    while isinstance(fields.get("adapter"), list):
        loader = str(fields["adapter"][0])
        node = prompt.get(loader)
        if loader in visited or not isinstance(node, dict) or node.get("class_type") != "EnvyLoadAdapter":
            return None
        if lent.get(loader, group) is not group:
            return "Use a separate Envy Load Adapter for each Director, or connect both a model and a CLIP to this one."
        visited.add(loader)
        fields = node["inputs"]
        own.update(fields)
    if loader:
        # The Director's own route can't take from itself.
        if ("model" in fields and "clip" in own) or loader in _upstream(prompt, str(group.adapter[0])):
            return None
        lent[loader] = group
    fields["adapter"] = group.adapter.copy()
    return None


def _broadcast_problem(prompt, node_id, group, fields, peers, preview):
    """Why this client can't use the Director's prompt, or None. Connects the prompt if a queued client needs it."""
    references = {match["broadcaster"] for peer in peers if isinstance(peer.get("template"), str)
                  for match in BROADCAST_PROMPT.finditer(without_comments(peer["template"]))}
    if not references:
        return None
    if fields.get("mode") == "Standalone" or references != {group.name}:
        return f"Use Envyous Client mode and {{{{{group.name}.prompt}}}} for this Director"
    if preview:
        return None if group.broadcast else "Resolve the Director prompt to preview this client."
    director_id = group.director[0]
    if node_id in _upstream(prompt, director_id):
        return "Circular dependency between the Director and client."
    fields["director_prompt"] = [director_id, 0]
    return None


def _deferred(group, fields, peers, master):
    """A snapshot the client resolves when it runs, because it waits for connected seeds or the Director's prompt."""
    records = []
    for index, peer in enumerate(peers):
        record = {key: peer[key] for key in ("name", "template", "family", "seed_mode", "seed_value") if key in peer}
        if isinstance(record.get("seed_value"), list):
            record["seed_mode"] = "fixed"
            # The client's own seed is connected already. The others need a socket each.
            if index:
                fields[f"peer_seed_{index}"] = record["seed_value"]
        records.append(record)
    return dict(deferred=True, peers=records, variables=group.variables, master=master)


def _client_result(group, fields):
    if fields.get("mode") == "Standalone":
        seed = _seed(fields.get("seed_value", 0))
        text = resolve(_literal(fields, "template"), seed, {})
        if MAPPED.search(text):
            raise ValueError("Switch to Envyous Client mode to use LoRA mappings")
    else:
        text, seed = group.resolve(_literal(fields, "name").strip())
        family = _literal(fields, "family").strip() or group.family
        text = map_loras(text, group.table, family, client=True)
    return dict(text=text, seed=seed)


def _snapshot(prompt, node_id, group, fields, preview):
    """What a client puts out: its text and seed, an error, or what it needs to resolve itself later."""
    standalone = fields.get("mode") == "Standalone"
    master = group.director[1]
    if standalone or master is not None:
        name = fields.get("name")
        if not standalone and isinstance(name, str) and not group.is_unique(name.strip()):
            return dict(error="Expected exactly one client named " + name)
        peers = [fields] if standalone else group.reachable(fields)
        problem = _broadcast_problem(prompt, node_id, group, fields, peers, preview)
        if problem:
            return dict(error=problem)
        connected = isinstance(master, list) and len(master) == 2 and str(master[0]) in prompt
        if connected and not standalone:
            fields["master_seed"] = master
        if ("director_prompt" in fields or (connected and not standalone)
                or any(isinstance(peer.get("seed_value"), list) for peer in peers)):
            return _deferred(group, fields, peers, None if connected else master)
    try:
        return _client_result(group, fields)
    except (ValueError, OSError) as exc:
        # A broken unused branch should not prevent another output from running.
        return dict(error=str(exc))


def prepare(data, *, preview=False, broadcaster_prompt=None):
    """Give every client in a queued graph its snapshot, so all of them share one draw of each value.

    A preview has no graph to run, so it passes the Director's finished prompt as `broadcaster_prompt`.
    """
    prompt = data.get("prompt", {})
    if not isinstance(prompt, dict):
        return data
    apply_display(data)
    bind_seeds(prompt)
    # Only add a graph dependency for clients with a consumed adapter output.
    adapter_slot = EnvyousClient.RETURN_NAMES.index("adapter")
    adapter_users = {str(source) for node in prompt.values() if isinstance(node, dict) and isinstance(node.get("inputs"), dict)
                     for source, slot in _links(node["inputs"]) if slot == adapter_slot}
    groups, clients = _find_groups(prompt)
    if broadcaster_prompt is not None:
        tags = []
        _, text, _ = extract(broadcaster_prompt, "", tags=tags)
        for name, group in groups.items():
            group.broadcast = {(name, "prompt"): broadcaster_prompt, (name, "text"): text, (name, "loras"): ", ".join(tags)}

    lent = {}
    for node_id, group, fields in clients:
        problem = None
        if fields.get("mode") != "Standalone" and node_id in adapter_users:
            problem = _share_adapter(prompt, group, fields, lent)
        if isinstance(fields.get("seed_value"), list):
            fields["seed_mode"] = "fixed"
        snapshot = dict(error=problem) if problem else _snapshot(prompt, node_id, group, fields, preview)
        fields["snapshot"] = json.dumps(snapshot, ensure_ascii=False)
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
