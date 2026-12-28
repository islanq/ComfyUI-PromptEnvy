"""Data-only endpoint definitions. Python adapters own transport and credentials."""
import json
from pathlib import Path


def load():
    endpoints = {}
    for path in sorted((Path(__file__).parents[1] / "providers").glob("*.json")):
        document = json.loads(path.read_text(encoding="utf-8"))
        for name, spec in document["endpoints"].items():
            namespace = f"api.{document['provider']}.{name}"
            endpoints[namespace] = spec
    return endpoints


ENDPOINTS = load()


def defaults(spec, action):
    values = {name: field["default"] for name, field in spec["parameters"].items()
              if "default" in field and not field.get("managed")}
    values.update(spec["actions"][action].get("defaults", {}))
    return values


def validate(name, field, value):
    kind = field["type"]
    if kind == "integer":
        if type(value) is not int or not field.get("min", -2**53) <= value <= field.get("max", 2**53-1):
            raise ValueError(f"Invalid {name}. Expected {label(field)}")
    elif kind == "enum":
        if value not in field["choices"]:
            raise ValueError(f"Choose {name} from " + ", ".join(field["choices"]))
    elif kind == "boolean":
        if str(value).lower() not in ("true", "false"):
            raise ValueError(f"{name} must be true or false")
        value = str(value).lower() == "true"
    elif kind == "string" and not isinstance(value, str):
        raise ValueError(f"{name} must be a string. Quote numeric strings.")
    return value


def label(field):
    text = field["type"]
    if "min" in field:
        text += f" {field['min']}–{field['max']}" if "max" in field else f" ≥ {field['min']}"
    if "default" in field:
        default = field["default"]
        text += " = " + (str(default).lower() if type(default) is bool else str(default))
    return text


def catalog(namespace, spec):
    for section in ("actions", "parameters", "helpers"):
        for method, field in spec.get(section, {}).items():
            if field.get("managed"):
                continue
            if "alias" in field:
                field = {**spec["parameters"][field["alias"]], **field}
            if method in spec.get("required", {}):
                value = spec["required"][method]
                field = dict(field, choices=[value], default=value, hint="Required for prompt searches")
            params = field.get("params") or [label(field)]
            choices = field.get("choices", [])
            if not choices and "default" in field:
                choices = [field["default"]]
            yield dict(name=namespace + "." + method, params=params, hint=field.get("hint", ""),
                       choices=[str(v).lower() if type(v) is bool else str(v) for v in choices],
                       suggest=field.get("suggest", field.get("type")), terminal=section == "actions")
