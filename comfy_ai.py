"""Direct text generation with ComfyUI CLIP encoders."""
from concurrent.futures import ThreadPoolExecutor
import inspect
import logging
import threading
import time

_lock = threading.Lock()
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


def discover(*, refresh=False):
    import folder_paths
    from nodes import CLIPLoader
    from comfy.sd import CLIP
    if not callable(getattr(CLIP, "generate", None)):
        raise ValueError("This ComfyUI version lacks CLIP text generation.")
    if refresh:
        # Comfy can serve a temporary list during node discovery as well as its normal cache.
        helper = getattr(folder_paths, "cache_helper", None)
        for cache in (getattr(folder_paths, "filename_list_cache", None), getattr(helper, "cache", None)):
            if isinstance(cache, dict):
                cache.pop("text_encoders", None)
    parameters = inspect.signature(CLIP.generate).parameters
    return dict(models=folder_paths.get_filename_list("text_encoders"),
                encoder_types=list(CLIPLoader.INPUT_TYPES()["required"]["type"][0]),
                sampling=SAMPLING, mtp=MTP if "mtp" in parameters else [],
                supports_template=True)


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


def _load_encoder(model, encoder, queued):
    from nodes import CLIPLoader
    if queued:
        # Use a conventional patcher for private script encoders. Selecting it
        # at load time avoids building a second encoder via CLIP.clone().
        import comfy.sd
        loader = comfy.sd.load_clip
        if "disable_dynamic" in inspect.signature(loader).parameters:
            import folder_paths
            path = folder_paths.get_full_path_or_raise("text_encoders", model)
            return loader(ckpt_paths=[path], embedding_directory=folder_paths.get_folder_paths("embeddings"),
                          clip_type=getattr(comfy.sd.CLIPType, encoder.upper(), comfy.sd.CLIPType.STABLE_DIFFUSION),
                          disable_dynamic=True)
    return CLIPLoader().load_clip(model, type=encoder)[0]


def _release_generation_state(clip):
    """Discard temporary generation state. ComfyUI owns model eviction."""
    patcher = getattr(clip, "patcher", None)
    if patcher is None:
        return
    from comfy import model_management as mm

    # Inline calls have no separate executor cleanup boundary. Zen calls
    # outside the queue have no executor at all. Never drain the global list.
    for state in tuple(getattr(mm, "EPHEMERAL_MODELS", ())):
        if getattr(state, "owner", None) is patcher:
            state.release()  # Comfy's later release is a no-op.


def infer(data, messages, options, *, queued=False):
    if not queued:
        import torch
        with torch.inference_mode():
            return _infer(data, messages, options, queued=False)

    # Keep native generation off the long-lived Comfy execution thread.
    # Join before returning so the sampler never races this encoder.
    def generate():
        import torch
        with torch.inference_mode():
            return _infer(data, messages, options, queued=True)

    with ThreadPoolExecutor(max_workers=1, thread_name_prefix="EnvyTextGen") as worker:
        return worker.submit(generate).result()


def _infer(data, messages, options, *, queued):
    global _activity
    from server import PromptServer
    catalog = discover()
    model = data.get("model")
    encoder = data.get("encoder_type")
    if model not in catalog["models"] or encoder not in catalog["encoder_types"]:
        raise ValueError("Choose an installed text encoder and encoder type.")
    if not _lock.acquire(blocking=False):
        raise ValueError("ComfyUI text generation is already running.")
    clip = None
    started = time.monotonic()
    _activity = (model, "Preparing", started)
    try:
        server = PromptServer.instance
        if not queued and server.prompt_queue.get_tasks_remaining():
            raise ValueError("Wait until the ComfyUI workflow queue is idle.")
        _activity = (model, "Loading", started)
        clip = _load_encoder(model, encoder, queued)
        _activity = (model, "Generating", started)
        return _generate(clip, data, messages, options)
    except RuntimeError as exc:
        raise ValueError(f"ComfyUI text generation failed: {exc}") from exc
    finally:
        try:
            if clip is not None:
                _activity = (model, "Releasing", started)
                _release_generation_state(clip)
        except Exception:
            logging.exception("[EnvyPrompt] Could not release temporary TextGen state")
        finally:
            _activity = None
            _lock.release()

def isolated_vision(data, messages, options, debug):
    """Only pass server-resolved paths and validated settings into the disposable worker."""
    from pathlib import Path
    import folder_paths
    from server import PromptServer
    from .native_ai import _launch
    from .vision import prepare_images

    if data.get("use_default_template", True) is not True:
        raise ValueError("Enable Use default template to insert reference image tokens.")
    if not _lock.acquire(blocking=False):
        raise ValueError("ComfyUI text generation is already running.")
    try:
        if PromptServer.instance.prompt_queue.get_tasks_remaining():
            raise ValueError("Wait until the ComfyUI workflow queue is idle.")
        path = Path(folder_paths.get_full_path_or_raise("text_encoders", data["model"]))
        if path.suffix.lower() not in (".safetensors", ".sft"):
            raise ValueError("Select a vision-capable safetensors encoder.")
        urls, sizes = prepare_images(data)
        if debug is not None:
            debug.update(images=sizes, backend="Isolated TextGen", handler=data["encoder_type"])
        body = dict(comfy_root=str(Path(folder_paths.__file__).resolve().parent),
                    encoder_type=data["encoder_type"], messages=messages, options=options,
                    images=urls, thinking=data.get("thinking") is True, mtp=data.get("mtp", "auto"))
        result = _launch(path, body, None, None)
        return result["text"], result["reasoning"]
    finally:
        _lock.release()


def _generate(clip, data, messages, options, *, images=None):
    generate = getattr(clip, "generate", None)
    if not callable(generate):
        raise ValueError("Select a text encoder that supports generation.")
    parameters = inspect.signature(generate).parameters
    accepts_kwargs = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in parameters.values())
    sampling = {k: v for k, v in options.items() if accepts_kwargs or k in parameters}
    if "mtp" in parameters:
        mtp = data.get("mtp", "auto")
        if mtp not in MTP:
            raise ValueError("Invalid speculative decoding mode.")
        sampling["mtp"] = {"auto": True, "off": False}.get(mtp, mtp)

    system, prompt = (message["content"] for message in messages)
    template = data.get("use_default_template", True) is True
    if not template:
        prompt, system = system + "\n\n" + prompt, ""
    media = {}
    if images:
        media = {"image": images[0]} if len(images) == 1 else {"images": images}
    tokens = clip.tokenize(prompt, min_length=1, skip_template=not template, **media,
                           system_prompt=system, thinking=data.get("thinking") is True)
    if images:
        def count_images(value):
            if isinstance(value, dict):
                if value.get("type") == "image":
                    return 1
                value = value.values()
            elif not isinstance(value, (list, tuple)):
                return 0
            return sum(count_images(item) for item in value)
        if count_images(tokens) < len(images):
            raise ValueError("Encoder did not tokenize all references. Check the encoder type and ComfyUI vision support.")
    decoded = clip.decode(generate(tokens, **sampling))
    reasoning, end, text = decoded.partition("</think>")
    if not end:
        # Some chat templates open the reasoning block in the input tokens.
        ids = next(iter(tokens.values()), []) if isinstance(tokens, dict) else tokens
        tail = []
        if isinstance(ids, (list, tuple)) and ids:
            if isinstance(ids[-1], int):
                tail = ids[-4:]
            elif isinstance(ids[-1], (list, tuple)):
                tail = [item[0] for item in ids[-1] if isinstance(item, tuple) and item and isinstance(item[0], int)][-4:]
        if (decoded.lstrip().startswith("<think>") or prompt.rstrip().endswith("<think>") or
                (tail and clip.decode(tail).rstrip().endswith("<think>"))):
            raise ValueError("Generation ended during thinking. Increase max length or disable thinking.")
        text, reasoning = decoded, ""
    if not text.strip():
        raise ValueError("Native text generator returned no final answer.")
    return text.strip(), reasoning.strip().removeprefix("<think>").strip()
