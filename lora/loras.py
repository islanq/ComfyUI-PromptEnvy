"""ComfyUI LoRA discovery, stack extraction and application."""
from ..shared.console_output import PREFIX, announce, caution
from collections import OrderedDict
import logging
import math
import os
from pathlib import Path, PureWindowsPath
import re

# Fallback for workflows whose frontend omits the hidden loader widget.
_display_by_client = OrderedDict()


def set_display(client, enabled):
    if isinstance(client, str) and 0 < len(client) <= 128 and type(enabled) is bool:
        _display_by_client[client] = enabled
        _display_by_client.move_to_end(client)
        if len(_display_by_client) > 512:
            _display_by_client.popitem(last=False)


def apply_display(data):
    client = data.get("client_id")
    if not isinstance(client, str) or client not in _display_by_client:
        return
    for node in data.get("prompt", {}).values():
        if isinstance(node, dict) and node.get("class_type") in ("PromptEnvyApplyLoRAs", "EnvyAdaptationLoader"):
            fields = node.get("inputs")
            if isinstance(fields, dict) and type(fields.get("display_loras")) is not bool:
                fields["display_loras"] = _display_by_client[client]


NUMBER = r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)"
TAG = re.compile(rf"<lora(?P<off>-off)?:(?P<name>[^:<>\r\n]+):(?P<weight>{NUMBER})(?::(?P<clip>{NUMBER}))?>", re.I)



def register_paths(folders, config=None):
    """Only the server operator can extend the global ComfyUI model registry."""
    if config is None:
        from ..shared.user_files import config_path
        config = config_path("lora_paths.txt")
    if not config.is_file():
        return
    try:
        lines = config.read_text(encoding="utf-8-sig").splitlines()
    except (OSError, UnicodeError):
        logging.exception("%s could not read %s", PREFIX, config)
        return
    for line in lines:
        value = line.strip()
        if not value or value.startswith("#"):
            continue
        path = Path(os.path.expandvars(os.path.expanduser(value)))
        if not path.is_absolute():
            logging.warning("%s skipped non-absolute LoRA root %s", PREFIX, value)
            continue
        folders.add_model_folder_path("loras", str(path))


def roots(folders):
    result = []
    for path in folders.get_folder_paths("loras"):
        try:
            with os.scandir(path):
                state = "Available"
        except FileNotFoundError:
            state = "Missing"
        except OSError:
            state = "Inaccessible"
        result.append(dict(path=str(path), state=state))
    return result


def extract(positive, negative, *, tags=None):
    stack = []

    def clean(text):
        def remove(match):
            if not match["off"]:
                weight = float(match["weight"])
                clip = float(match["clip"] or match["weight"])
                if weight or clip:
                    stack.append((match["name"], weight, clip))
                    if tags is not None:
                        tags.append(match[0])
            return ""

        stripped = TAG.sub(remove, text)
        if stripped == text:
            return text
        # Retain newlines and the spacing inside ordinary prompt text.
        stripped = re.sub(r",[ \t]*(?=,)", "", stripped)
        return re.sub(r"^[ \t]*,[ \t]*|,[ \t]*$", "", stripped, flags=re.M).strip()

    pos, neg = clean(positive), clean(negative)
    return stack, pos, neg


def resolve_stack(stack, files):
    from .lora_catalog import match_name

    files = tuple(files)
    result = []
    for name, model, clip in stack:
        if not isinstance(name, str) or not name or PureWindowsPath(name).anchor or ".." in PureWindowsPath(name).parts:
            raise ValueError("LoRA names must be relative paths inside registered folders")
        if not all(isinstance(w, (int, float)) and math.isfinite(w) for w in (model, clip)):
            raise ValueError(f"Invalid LoRA strength for {name}")
        if not model and not clip:
            continue
        resolved = match_name(name, files)
        if resolved is None:
            caution(f"Could not find a unique LoRA '{name}', removing from this run.".replace("\n", " ").replace("\r", " "))
            continue
        result.append((resolved, model, clip))
    return result


class ApplyLoRAs:
    CATEGORY = "PromptEnvy"
    FUNCTION = "apply_stack"
    RETURN_TYPES = ("MODEL", "CLIP")
    RETURN_NAMES = ("model", "clip")

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"model": ("MODEL",), "lora_stack": ("LORA_STACK",)},
                "optional": {"clip": ("CLIP",), "display_loras": ("PROMPTENVY_LOG_LORAS",)}, "hidden": {"unique_id": "UNIQUE_ID"}}

    def apply_stack(self, model, lora_stack, clip=None, unique_id=None, display_loras=False):
        if not lora_stack:
            return model, clip
        import folder_paths
        from nodes import LoraLoader

        entries = resolve_stack(lora_stack, folder_paths.get_filename_list("loras"))
        loader = LoraLoader()
        applied = []
        messages = []
        for name, strength, clip_strength in entries:
            if not strength and (clip is None or not clip_strength):
                continue
            try:
                model, clip = loader.load_lora(model, clip, name, strength, clip_strength if clip is not None else 0)
            except FileNotFoundError:
                caution(f"Could not find LoRA '{name}', removing from this run.".replace("\n", " ").replace("\r", " "))
                continue
            applied.append(name)
            if display_loras is True:
                message = f"loaded: {name!s}:{strength}".replace("\n", " ").replace("\r", " ")
                announce(message)
                messages.append(message)
        if unique_id is not None:
            return {"ui": {"promptenvy_applied": applied, "promptenvy_load_log": messages}, "result": (model, clip)}
        return model, clip
