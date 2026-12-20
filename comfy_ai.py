"""Experimental direct invocation of ComfyUI's text generation node."""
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


def _release_encoder(clip):
    """Release only resources belonging to our private CLIPLoader result."""
    patcher = getattr(clip, "patcher", None)
    if patcher is None:
        return
    from comfy import model_management as mm

    # Inline calls have no separate executor cleanup boundary. Zen calls
    # outside the queue have no executor at all. Never drain the global list.
    for state in tuple(getattr(mm, "EPHEMERAL_MODELS", ())):
        if getattr(state, "owner", None) is patcher:
            state.release()  # Comfy's later release is a no-op.
    unload = getattr(mm, "unload_model_and_clones", None)
    if unload is not None:
        unload(patcher, unload_additional_models=False)


def infer(data, messages, options, *, queued=False):
    if not queued:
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
        node = _node()
        parameters = inspect.signature(node.execute).parameters
        values = dict(options)
        maximum = values.pop("max_length")
        do_sample = values.pop("do_sample")
        combo = dict(sampling_mode="on" if do_sample else "off", **values)
        system, prompt = (message["content"] for message in messages)
        template = data.get("use_default_template", True) is True
        kwargs = dict(clip=clip, prompt=prompt, max_length=maximum,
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
        try:
            if clip is not None:
                _activity = (model, "Releasing", started)
                _release_encoder(clip)
        except Exception:
            logging.exception("[EnvyPrompt] Could not release the private TextGen encoder")
        finally:
            _activity = None
            _lock.release()
