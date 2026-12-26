"""Read captured widget values without executing the node watched by a Thief."""
import json
import math
from decimal import Decimal, InvalidOperation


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


def values(snapshot):
    data = json.loads(snapshot)
    if data.get("error"):
        raise ValueError(data["error"])
    if not isinstance(data.get("widgets"), list):
        raise ValueError("Select a connected Envy Thief or enter its name or node ID")
    return {row["name"]: row.get("value") for row in data["widgets"]}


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
            "thief": ("STRING", {"default": "", "tooltip": "Thief Name or ID, or its canvas node number. A source connection takes priority."}),
            "widget_name": ("STRING", {"default": "steps"}),
            "data_type": (["INT", "FLOAT", "STRING", "BOOLEAN", "JSON"],),
            "snapshot": ("ENVY_THIEF_DATA",),
        }, "optional": {"source": ("*", {"forceInput": True, "lazy": True})}}

    @classmethod
    def VALIDATE_INPUTS(cls, input_types):
        return True

    def check_lazy_status(self, **kwargs):
        return []

    def read(self, thief, widget_name, data_type, snapshot, source=None):
        widgets = values(snapshot)
        if widget_name not in widgets:
            raise ValueError(f"The Thief source has no widget named '{widget_name}'")
        try:
            return (convert(widgets[widget_name], data_type),)
        except (ValueError, TypeError, OverflowError) as exc:
            raise ValueError(f"Cannot read '{widget_name}' as {data_type}: {exc}") from exc


class ThiefKSampler(ThiefWidget):
    RETURN_TYPES = ("INT", "INT", "FLOAT", "*", "*", "FLOAT")
    RETURN_NAMES = ("seed", "steps", "cfg", "sampler_name", "scheduler", "denoise")

    @classmethod
    def INPUT_TYPES(cls):
        inputs = super().INPUT_TYPES()
        for key in ("widget_name", "data_type"):
            del inputs["required"][key]
        return inputs

    def read(self, thief, snapshot, source=None):
        widgets = values(snapshot)
        names = self.RETURN_NAMES
        kinds = ("INT", "INT", "FLOAT", "STRING", "STRING", "FLOAT")
        for name in names:
            if name not in widgets:
                raise ValueError(f"The Thief source has no widget named '{name}'")
        return tuple(convert(widgets[name], kind) for name, kind in zip(names, kinds))


class ThiefReceiver(ThiefWidget):
    DEPRECATED = False
    RETURN_TYPES = ("ENVY_THIEF_SNAPSHOT",)
    RETURN_NAMES = ("data",)
    DESCRIPTION = "Passively receive the widget snapshot from a named or connected Envy Thief. Connect data to any number of readers."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "thief": ("STRING", {"default": "", "tooltip": "Thief Name or ID, or its canvas node number. A source connection takes priority."}),
            "snapshot": ("STRING", {"default": ""}),
        }, "optional": {"source": ("*", {"forceInput": True, "lazy": True})}}

    def read(self, thief, snapshot, source=None):
        values(snapshot)  # Report an invalid/missing source at the receiver.
        return (snapshot,)


class ThiefReadWidget(ThiefWidget):
    DEPRECATED = False
    DESCRIPTION = "Read and convert one named widget from an Envy Thief receiver's data output."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "data": ("ENVY_THIEF_SNAPSHOT", {"forceInput": True}),
            "widget_name": ("STRING", {"default": "steps"}),
            "data_type": (["INT", "FLOAT", "STRING", "BOOLEAN", "JSON"],),
        }}

    def read(self, data, widget_name, data_type):
        return super().read("", widget_name, data_type, data)


class ThiefReadKSampler(ThiefKSampler):
    DEPRECATED = False
    DESCRIPTION = "Extract seed, steps, CFG, sampler, scheduler, and denoise from a Thief receiver."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"data": ("ENVY_THIEF_SNAPSHOT", {"forceInput": True})}}

    def read(self, data):
        return super().read("", data)
