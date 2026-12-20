"""Experimental direct invocation of ComfyUI's text generation node."""
import inspect
import threading
import time

_lock = threading.Lock()
_cached_key = None
_cached_clip = None
_activity = None


def status():
    activity = _activity
    if activity is None:
        return dict(phase="Idle")
    model, phase, started = activity
    return dict(model=model, phase=phase, seconds=round(time.monotonic() - started, 1))

SAMPLING = {
    "max_length": (512, 1, 32768),
    "temperature": (0.7, 0.01, 2.0),
    "top_k": (64, 0, 1000),
    "top_p": (0.95, 0, 1),
    "min_p": (0.05, 0, 1),
    "repetition_penalty": (1.05, 0, 5),
    "presence_penalty": (0, 0, 5),
    "seed": (0, 0, 2147483647),
}
MTP = ["auto", "off", "dflash8", "dflash16", "dflash auto", "2", "3", "4", "5",
       "tree2s1", "tree2s2", "tree3s1", "tree4s1m8"]


def _node():
    from comfy_extras import nodes_textgen
    node = getattr(nodes_textgen, "TextGenerateV2", None) or getattr(nodes_textgen, "TextGenerate", None)
    if node is None:
        raise ValueError("This ComfyUI version does not expose a native text generator.")
    return node


def discover():
    import folder_paths
    from nodes import CLIPLoader
    node = _node()
    parameters = inspect.signature(node.execute).parameters
    return dict(models=folder_paths.get_filename_list("text_encoders"),
                encoder_types=list(CLIPLoader.INPUT_TYPES()["required"]["type"][0]),
                sampling=SAMPLING, mtp=MTP if "mtp" in parameters else [],
                supports_template="use_default_template" in parameters)


def sampling(data):
    values = data.get("sampling", {})
    if not isinstance(values, dict) or type(values.get("do_sample", True)) is not bool:
        raise ValueError("Invalid native sampling settings.")
    result = {}
    for key, (default, low, high) in SAMPLING.items():
        value = values.get(key, default)
        if type(value) not in (int, float) or not low <= value <= high or (
                key in ("seed", "max_length", "top_k") and type(value) is not int):
            raise ValueError(f"Invalid {key}. Expected {low} to {high}.")
        result[key] = value
    result["do_sample"] = values.get("do_sample", True)
    return result


def infer(data, messages, options, *, queued=False):
    global _cached_key, _cached_clip, _activity
    from nodes import CLIPLoader
    from server import PromptServer
    catalog = discover()
    model = data.get("model")
    encoder = data.get("encoder_type")
    if model not in catalog["models"] or encoder not in catalog["encoder_types"]:
        raise ValueError("Choose an installed text encoder and encoder type.")
    if not _lock.acquire(blocking=False):
        raise ValueError("ComfyUI text generation is already running.")
    started = time.monotonic()
    _activity = (model, "Preparing", started)
    try:
        server = PromptServer.instance
        if not queued and server.prompt_queue.get_tasks_remaining():
            raise ValueError("Wait until the ComfyUI workflow queue is idle.")
        key = (model, encoder)
        if key != _cached_key or _cached_clip is None:
            _cached_clip = None
            _cached_key = None
            _activity = (model, "Loading", started)
            _cached_clip = CLIPLoader().load_clip(model, type=encoder)[0]
            _cached_key = key
        node = _node()
        parameters = inspect.signature(node.execute).parameters
        values = dict(options)
        maximum = values.pop("max_length")
        do_sample = values.pop("do_sample")
        combo = dict(sampling_mode="on" if do_sample else "off", **values)
        system, prompt = (message["content"] for message in messages)
        template = data.get("use_default_template", True) is True
        kwargs = dict(clip=_cached_clip, prompt=prompt, max_length=maximum,
                      sampling_mode=combo, thinking=data.get("thinking") is True,
                      use_default_template=template)
        if "system_prompt" in parameters and template:
            kwargs["system_prompt"] = system
        else:
            kwargs["prompt"] = system + "\n\n" + prompt
        if "mtp" in parameters:
            mtp = data.get("mtp", "auto")
            if mtp not in MTP:
                raise ValueError("Invalid speculative decoding mode.")
            kwargs["mtp"] = mtp
        _activity = (model, "Generating", started)
        output = node.execute(**{k:v for k,v in kwargs.items() if k in parameters})
        args = getattr(output, "args", output)
        text = args[0]
        reasoning = args[1] if len(args) > 1 else ""
        if not isinstance(text, str) or not text.strip():
            raise ValueError("Native text generator returned no final answer.")
        return text.strip(), reasoning or ""
    except RuntimeError as exc:
        raise ValueError(f"ComfyUI text generation failed: {exc}") from exc
    finally:
        _activity = None
        _lock.release()
