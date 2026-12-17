"""Ordered wildcard formats shared by resolution, discovery and editing."""
import csv
import io
import json
import math
import re


def plain(text):
    return [line.strip() for line in text.splitlines()
            if line.strip() and not line.lstrip().startswith("#")]


def markdown(text):
    items = []
    for line in text.splitlines():
        match = re.match(r"^\s*(?:[-+*]|\d+[.)])\s+(.+)", line)
        if match:
            items.append(match[1].strip())
    return items or plain(text)


def table(text):
    rows = csv.reader(io.StringIO(text, newline=""), strict=True)
    items = []
    column, weight = None, None
    for row in rows:
        if not row or not any(field.strip() for field in row):
            continue
        if column is None:
            fields = [field.strip().lower() for field in row]
            header = next((key for key in ("text", "prompt", "value", "option") if key in fields), None)
            if header:
                column = fields.index(header)
                weight = fields.index("weight") if "weight" in fields else None
                continue
            column = 0
        if len(row) <= column or (weight is not None and len(row) <= weight):
            raise ValueError(f"Missing CSV field at line {rows.line_num}")
        value = row[column].strip()
        if value:
            if weight is not None and row[weight].strip():
                number = float(row[weight])
                if not math.isfinite(number) or number < 0:
                    raise ValueError(f"Invalid CSV weight at line {rows.line_num}")
                value = row[weight].strip() + "::" + value
            items.append(value)
    return items


def sequence(data):
    if isinstance(data, dict):
        data = data.get("options")
    if not isinstance(data, list) or not all(isinstance(item, str) for item in data):
        raise ValueError("Expected a list of strings or an options list")
    return [item.strip() for item in data if item.strip()]


def yaml_options(text):
    try:
        import yaml
    except ImportError:
        raise ValueError("YAML wildcards require PyYAML in ComfyUI's Python environment") from None
    try:
        # Preserve words like 'yes' and 'on' as text. Never construct Python objects.
        class ListLoader(yaml.BaseLoader):
            def compose_node(self, parent, index):
                if self.check_event(yaml.AliasEvent):
                    raise ValueError("YAML aliases are not supported")
                return super().compose_node(parent, index)

        return sequence(yaml.load(text, Loader=ListLoader))
    except yaml.YAMLError as exc:
        raise ValueError(f"Invalid YAML: {exc}") from exc


READERS = {
    ".txt": plain,
    ".csv": table,
    ".json": lambda text: sequence(json.loads(text)),
    ".yaml": yaml_options,
    ".yml": yaml_options,
    ".md": markdown,
    ".markdown": markdown,
}


def parse_options(suffix, text, name):
    try:
        options = READERS[suffix](text)
    except (ValueError, csv.Error, RecursionError) as exc:
        raise ValueError(f"Invalid wildcard {name}{suffix}: {exc}") from exc
    if not options:
        raise ValueError(f"Empty wildcard: {name}")
    return options


def wildcard_path(root, name):
    if any(part in ("", ".", "..") for part in name.split("/")) or "\\" in name:
        raise ValueError(f"Unknown or unsafe wildcard: {name}")
    for suffix in READERS:
        path = root / (name + suffix)
        if root in path.resolve().parents and path.is_file():
            return path
    raise ValueError(f"Unknown or unsafe wildcard: {name}")


def wildcard_files(root):
    root = root.resolve()
    for path in root.rglob("*"):
        if path.suffix in READERS and path.is_file() and root in path.resolve().parents:
            yield path


def wildcard_signature(root):
    entries = []
    for path in wildcard_files(root):
        stat = path.stat()
        entries.append((str(path), stat.st_mtime_ns, stat.st_size))
    return sorted(entries)


def read_list(root, name):
    path = wildcard_path(root.resolve(), name)
    return parse_options(path.suffix, path.read_text(encoding="utf-8-sig"), name)
