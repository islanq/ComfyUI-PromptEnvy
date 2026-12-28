"""Read captured widget values without executing the node watched by a Thief."""
import json
import math
from decimal import Decimal, InvalidOperation

from ..shared.console_output import caution

# What a reader outputs when it can't read its widget. Each fits its type, so the next node still accepts it.
EMPTY = {"STRING": "", "JSON": "null", "INT": 0, "FLOAT": 0.0, "BOOLEAN": False}
# ComfyUI's own KSampler defaults. An empty sampler name or zero steps would stop the workflow at the sampler.
SAMPLER_DEFAULTS = {"seed": 0, "steps": 20, "cfg": 8.0, "sampler_name": "euler", "scheduler": "simple", "denoise": 1.0}


def warn(node_id, message):
    """Report a problem in the terminal and in the tab that queued the workflow, without stopping it."""
    message = f"Envy Thief{f' (node {node_id})' if node_id else ''}: {message}"
    caution(message)
    try:
        from server import PromptServer
        server = PromptServer.instance
        server.send_sync("promptenvy-warning", {"message": message}, server.client_id)
    except Exception:
        pass  # Without ComfyUI's server, the terminal warning is enough.


def reason(exc):
    return str(exc).rstrip(".") + "."


def convert(value, kind):
    if kind == "STRING":
        return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, allow_nan=False)
    if kind == "JSON":
        return json.dumps(json.loads(value) if isinstance(value, str) else value, ensure_ascii=False, allow_nan=False)
    if kind == "BOOLEAN":
        if isinstance(value, bool):
            return value
        if str(value).strip().lower() in ("true", "1", "yes", "on"):
            return True
        if str(value).strip().lower() in ("false", "0", "no", "off"):
            return False
        raise ValueError("Expected a Boolean value")
    if isinstance(value, bool) or value is None:
        raise ValueError("Expected a numeric value")
    if kind == "INT":
        try:
            number = Decimal(str(value).strip())
        except InvalidOperation:
            raise ValueError("Expected a whole integer") from None
        if not number.is_finite() or number != number.to_integral_value():
            raise ValueError("Expected a whole integer")
        return int(number)
    if kind == "FLOAT":
        number = float(value)
        if math.isfinite(number):
            return number
        raise ValueError("Expected a finite number")
    raise ValueError("Unknown output type")


def values(snapshot, names=None):
    data = json.loads(snapshot)
    if data.get("error"):
        raise ValueError(data["error"])
    if isinstance(data.get("widgets"), list):
        return {row["name"]: row.get("value") for row in data["widgets"]}
    if isinstance(data.get("sources"), list):
        if not data["sources"]:
            raise ValueError("No connected Thieves were found in this workflow")
        if names is None:
            return {}  # The receiver passes the catalog through; readers resolve their requested fields.
        requested = set(names)
        matches = [(source, {row["name"]: row.get("value") for row in source["widgets"]})
                   for source in data["sources"] if isinstance(source.get("widgets"), list)]
        matches = [(source, widgets) for source, widgets in matches if requested <= widgets.keys()]
        label = ", ".join(names)
        if not matches:
            raise ValueError(f"No Thief broadcasts the requested widget(s): {label}")
        if len(matches) != 1:
            ids = ", ".join(str(source.get("thief", "?")) for source, _ in matches)
            raise ValueError(f"Multiple Thieves broadcast '{label}' ({ids}). Specify a Thief name or ID on the receiver")
        return matches[0][1]
    raise ValueError("Select a connected Envy Thief or enter its name or node ID")


def regex_widget(snapshot, patterns):
    try:
        import regex
    except ImportError:
        raise ValueError("Install the regex package to use widget regex rules") from None
    data = json.loads(snapshot)
    if data.get("error"):
        raise ValueError(data["error"])
    sources = [{"widgets": data["widgets"]}] if "widgets" in data else data.get("sources", [])
    for index, pattern in enumerate(patterns, 1):
        if not pattern:
            continue
        try:
            compiled = regex.compile(pattern)
            matches = [(source, row) for source in sources for row in source.get("widgets", [])
                       if compiled.search(row["name"], timeout=0.1)]
        except (regex.error, TimeoutError) as exc:
            raise ValueError(f"Widget regex rule {index} failed: {exc}") from exc
        if len(matches) > 1:
            names = ", ".join(f"{source.get('thief', 'source')}:{row['name']}" for source, row in matches)
            raise ValueError(f"Widget regex rule {index} matches multiple widgets ({names}). Narrow the pattern or select a Thief")
        if matches:
            return matches[0][1].get("value")
    raise ValueError("No widget matches the regex rules")


def named_widget(snapshot, name, kind):
    widgets = values(snapshot, [name])
    if name not in widgets:
        raise ValueError(f"The Thief source has no widget named '{name}'")
    return convert(widgets[name], kind)


def empty(name, kind, exc, node_id):
    value = EMPTY.get(kind, "")
    warn(node_id, f"Could not read '{name}' as {kind}. {reason(exc)} Continuing with {json.dumps(value) if value == '' else value}.")
    return value


class EnvyThief:
    CATEGORY = "PromptEnvy"
    DESCRIPTION = "Pass a connected value through when a downstream node runs."
    RETURN_TYPES = ("*",)
    RETURN_NAMES = ("value",)
    FUNCTION = "transmit"

    @classmethod
    def INPUT_TYPES(cls):
        return {"optional": {"source": ("*", {"forceInput": True})}}

    @classmethod
    def VALIDATE_INPUTS(cls, input_types):
        return True

    def transmit(self, source=None):
        return (source,)


class ThiefWidget:
    DEPRECATED = True
    CATEGORY = "PromptEnvy"
    FUNCTION = "read"
    RETURN_TYPES = ("*",)
    RETURN_NAMES = ("value",)
    DESCRIPTION = "Read a widget snapshot from a named or connected Envy Thief. The watched node stays passive."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "thief": ("STRING", {"default": "", "tooltip": "Leave blank to match unique widget names automatically. Or enter a Thief Name or ID, node number, or full path. A source connection takes priority."}),
            "widget_name": ("STRING", {"default": "steps"}),
            "data_type": (["INT", "FLOAT", "STRING", "BOOLEAN", "JSON"],),
            "snapshot": ("ENVY_THIEF_DATA",),
        }, "optional": {"source": ("*", {"forceInput": True, "lazy": True})}, "hidden": {"unique_id": "UNIQUE_ID"}}

    @classmethod
    def VALIDATE_INPUTS(cls, input_types):
        return True

    def check_lazy_status(self, **kwargs):
        return []

    def read(self, thief, widget_name, data_type, snapshot, source=None, unique_id=None):
        # A wrong name or an unreadable value must not hold up the workflow.
        try:
            return (named_widget(snapshot, widget_name, data_type),)
        except Exception as exc:
            return (empty(widget_name, data_type, exc, unique_id),)


class ThiefKSampler(ThiefWidget):
    RETURN_TYPES = ("INT", "INT", "FLOAT", "*", "*", "FLOAT")
    RETURN_NAMES = ("seed", "steps", "cfg", "sampler_name", "scheduler", "denoise")

    @classmethod
    def INPUT_TYPES(cls):
        inputs = super().INPUT_TYPES()
        for key in ("widget_name", "data_type"):
            del inputs["required"][key]
        return inputs

    def read(self, thief, snapshot, source=None, unique_id=None):
        try:
            widgets = values(snapshot, self.RETURN_NAMES)
        except Exception as exc:
            defaults = ", ".join(f"{name} {value}" for name, value in SAMPLER_DEFAULTS.items())
            warn(unique_id, f"Could not read the sampler settings. {reason(exc)} Continuing with ComfyUI's defaults: {defaults}.")
            return tuple(SAMPLER_DEFAULTS.values())
        result, problems = [], []
        for name, kind in zip(self.RETURN_NAMES, ("INT", "INT", "FLOAT", "STRING", "STRING", "FLOAT")):
            try:
                if name not in widgets:
                    raise ValueError("The Thief source has no such widget")
                result.append(convert(widgets[name], kind))
            except Exception as exc:
                result.append(SAMPLER_DEFAULTS[name])
                problems.append(f"Could not read '{name}'. {reason(exc)} Continuing with {SAMPLER_DEFAULTS[name]}.")
        if problems:
            warn(unique_id, " ".join(problems))
        return tuple(result)


class ThiefReceiver(ThiefWidget):
    DEPRECATED = False
    RETURN_TYPES = ("ENVY_THIEF_SNAPSHOT",)
    RETURN_NAMES = ("data",)
    DESCRIPTION = "Leave the Thief name blank to find unique widget broadcasts automatically, or select a named/connected Thief. Connect data to any number of readers."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "thief": ("STRING", {"default": "", "tooltip": "Leave blank to match unique widget names automatically. Or enter a Thief Name or ID, node number, or full path. A source connection takes priority."}),
            "snapshot": ("STRING", {"default": ""}),
        }, "optional": {"source": ("*", {"forceInput": True, "lazy": True})}}

    def read(self, thief, snapshot, source=None):
        return (snapshot,)  # Each reader reports a missing source, along with the widget it wanted.


class ThiefReadWidget(ThiefWidget):
    DEPRECATED = False
    DESCRIPTION = "Read and convert one named widget from an Envy Thief receiver's data output."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "data": ("ENVY_THIEF_SNAPSHOT", {"forceInput": True, "lazy": True}),
            "widget_name": ("STRING", {"default": "steps"}),
            "data_type": (["INT", "FLOAT", "STRING", "BOOLEAN", "JSON"],),
        }, "optional": {
            "rules": ("STRING", {"default": ""}),
            "snapshot": ("STRING", {"default": ""}),
        }, "hidden": {"unique_id": "UNIQUE_ID"}}

    def check_lazy_status(self, data=None, snapshot="", **kwargs):
        return ["data"] if not snapshot and data is None else []

    def read(self, widget_name, data_type, data=None, rules="", snapshot="", unique_id=None):
        data = snapshot or data
        try:
            config = json.loads(rules or "{}")
            if not isinstance(config, dict):
                raise ValueError("The widget rules are not a rules object")
            if config.get("regex"):
                result = convert(regex_widget(data, [widget_name, *config.get("match", [])]), data_type)
            else:
                result = named_widget(data, widget_name, data_type)
            replacements = list(config.get("replace", [])) if data_type == "STRING" else []
        except Exception as exc:
            return (empty(widget_name, data_type, exc, unique_id),)
        from ..prompts.recipes import pattern as replace_regex
        for index, rule in enumerate(replacements, 1):
            try:
                result = replace_regex(result, rule["pattern"], rule.get("replacement", ""))
            except Exception as exc:
                warn(unique_id, f"Skipped string replacement rule {index} for '{widget_name}'. {reason(exc)}")
        return (result,)


class ThiefReadKSampler(ThiefKSampler):
    DEPRECATED = False
    DESCRIPTION = "Extract seed, steps, CFG, sampler, scheduler, and denoise from a Thief receiver."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"data": ("ENVY_THIEF_SNAPSHOT", {"forceInput": True})}, "hidden": {"unique_id": "UNIQUE_ID"}}

    def read(self, data, unique_id=None):
        return super().read("", data, unique_id=unique_id)
