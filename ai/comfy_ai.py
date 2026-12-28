"""ComfyUI text generation in a separate Python worker."""
import inspect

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
    models = folder_paths.get_filename_list("text_encoders")
    resolve_path = getattr(folder_paths, "get_full_path", None)
    paths = {name: resolve_path("text_encoders", name) for name in models} if resolve_path else {}
    return dict(models=models, paths=paths,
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


def infer(data, messages, options, *, queued=False, debug=None, runs=None):
    """Run text and vision outside the server's Python and CUDA contexts."""
    from pathlib import Path
    import folder_paths
    from server import PromptServer
    from .native_ai import _launch

    # Queued script calls are themselves the active workflow.
    if not queued and PromptServer.instance.prompt_queue.get_tasks_remaining():
        raise ValueError("Wait until the ComfyUI workflow queue is idle.")
    path = Path(folder_paths.get_full_path_or_raise("text_encoders", data["model"]))
    template = data.get("use_default_template", True) is True
    urls, sizes = [], []
    if "images" in data:
        from .vision import prepare_images
        if not template:
            raise ValueError("Enable Use default template to insert reference image tokens.")
        if path.suffix.lower() not in (".safetensors", ".sft"):
            raise ValueError("Select a vision-capable safetensors encoder.")
        urls, sizes = prepare_images(data)
    if debug is not None:
        debug.update(images=sizes, backend="Isolated TextGen", handler=data["encoder_type"])
    body = dict(comfy_root=str(Path(folder_paths.__file__).resolve().parent),
                encoder_type=data["encoder_type"], messages=messages, options=options,
                speed_test=data.get("speed_test") is True, images=urls, thinking=data.get("thinking") is True, thinking_budget=data.get("thinking_budget"), thinking_level=data.get("thinking_level"), mtp=data.get("mtp", "auto"),
                use_default_template=template, embeddings=list(map(str, folder_paths.get_folder_paths("embeddings"))))
    if runs:
        return _launch(path, dict(body, runs=runs), None, None)["results"]
    result = _launch(path, body, None, None)
    return result["text"], result["reasoning"]


class ThinkingLimit(Exception):
    """The model has thought for as long as the chosen level allows."""


def _token_ids(tokens):
    ids = next(iter(tokens.values()), []) if isinstance(tokens, dict) else tokens
    if isinstance(ids, (list, tuple)) and ids:
        if isinstance(ids[-1], int):
            return ids
        if isinstance(ids[-1], (list, tuple)):
            return [item[0] for item in ids[-1] if isinstance(item, tuple) and item and isinstance(item[0], int)]
    return []


def _sampling(generate, data, options):
    """The settings this ComfyUI version's text generator accepts."""
    parameters = inspect.signature(generate).parameters
    accepts_kwargs = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in parameters.values())
    sampling = {k: v for k, v in options.items() if accepts_kwargs or k in parameters}
    if "mtp" in parameters:
        mtp = data.get("mtp", "auto")
        if mtp not in MTP:
            raise ValueError("Invalid speculative decoding mode.")
        sampling["mtp"] = {"auto": True, "off": False}.get(mtp, mtp)
    return sampling


def _count_images(value):
    """How many image tokens there are anywhere in a tokenized prompt."""
    if isinstance(value, dict):
        if value.get("type") == "image":
            return 1
        value = value.values()
    elif not isinstance(value, (list, tuple)):
        return 0
    return sum(_count_images(item) for item in value)


def _tokenize(clip, data, system, prompt, images):
    media = {}
    if images:
        media = {"image": images[0]} if len(images) == 1 else {"images": images}
    tokens = clip.tokenize(prompt, min_length=1, skip_template=data.get("use_default_template", True) is not True, **media,
                           system_prompt=system, thinking=data.get("thinking") is True)
    if images and _count_images(tokens) < len(images):
        raise ValueError("Encoder did not tokenize all references. Check the encoder type and ComfyUI vision support.")
    return tokens


def _generate(clip, data, messages, options, *, images=None, usage=None, limit=None):
    """Generate a reply with a text encoder. Returns the answer and its reasoning. limit can cut the reasoning short."""
    generate = getattr(clip, "generate", None)
    if not callable(generate):
        raise ValueError("Select a text encoder that supports generation.")
    sampling = _sampling(generate, data, options)
    system, prompt = (message["content"] for message in messages)
    if data.get("use_default_template", True) is not True:
        prompt, system = system + "\n\n" + prompt, ""
    tokens = _tokenize(clip, data, system, prompt, images)

    def thinking(decoded):
        # Some chat templates open the reasoning block in the input tokens.
        return "</think>" not in decoded and (decoded.lstrip().startswith("<think>") or prompt.rstrip().endswith("<think>") or
                                              clip.decode(_token_ids(tokens)[-4:]).rstrip().endswith("<think>"))

    if limit:
        limit.check = lambda ids: thinking(clip.decode(ids))
    try:
        generated = generate(tokens, **sampling)
    except ThinkingLimit:
        # Continue from the same thoughts, now closed, so the model answers next.
        limit.written += _token_ids(clip.tokenize(limit.closing, min_length=1, skip_template=True))
        for rows in tokens.values():
            rows[-1].extend((token, 1.0) for token in limit.written)
        rest = generate(tokens, **dict(sampling, max_length=max(1, options["max_length"] - len(limit.written))))
        generated = limit.written + list(rest)
    if usage is not None:
        usage["completion_tokens"] = len(generated)
    decoded = clip.decode(generated)
    reasoning, end, text = decoded.partition("</think>")
    if not end:
        if thinking(decoded):
            raise ValueError("Generation ended during thinking. Increase max length or disable thinking.")
        text, reasoning = decoded, ""
    if not text.strip():
        raise ValueError("Native text generator returned no final answer.")
    return text.strip(), reasoning.strip().removeprefix("<think>").strip()
