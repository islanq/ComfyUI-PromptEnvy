"""Seeded generation for prompt expressions using installed models only."""
from ..shared import script_settings


def _request(rng, instructions, text, seed, max_length, temperature, top_k, top_p):
    if not isinstance(instructions, str) or not instructions.strip():
        raise ValueError("Provide generation instructions")
    text = str(text)
    if not text.strip() or len(text) > 8192:
        raise ValueError("Provide input text of up to 8192 characters")
    if seed is None or seed == -1:
        seed = rng.randrange(2**31)
    sampling = dict(seed=seed, max_length=max_length, temperature=temperature, top_k=top_k, top_p=top_p)
    messages = [dict(role="system", content=instructions), dict(role="user", content=text)]
    return sampling, messages


def _model(requested, candidates, setting):
    requested = str(requested or "").replace("\\", "/").casefold()
    matches = [key for key, name in candidates.items() if requested in
               (key.casefold(), name.replace("\\", "/").casefold())]
    if not matches:
        matches = [key for key, name in candidates.items()
                   if not requested or name.replace("\\", "/").split("/")[-1].casefold() == requested]
    if len(matches) != 1:
        raise ValueError(f"Choose one installed {setting} in PromptEnvy → Scripts or pass its exact model name")
    return matches[0]


def text_gen(rng, instructions, text, model="", seed=-1, max_length=512, temperature=0.7,
             top_k=40, top_p=0.95, encoder_type=""):
    from ..ai import comfy_ai
    values, messages = _request(rng, instructions, text, seed, max_length, temperature, top_k, top_p)
    options = comfy_ai.sampling({"sampling": values})
    default, encoder, _, _ = script_settings.models()
    try:
        catalog = comfy_ai.discover()
    except ImportError as exc:
        raise ValueError("ComfyUI TextGen is unavailable on this installation") from exc
    model = _model(model or default, {m: m for m in catalog["models"]}, "TextGen model")
    types = catalog["encoder_types"]
    encoder = encoder_type or encoder or ("krea2" if "krea2" in types else types[0])
    if encoder not in types:
        raise ValueError("Choose an installed encoder type.")
    result, _ = comfy_ai.infer(dict(model=model, encoder_type=encoder), messages, options,
                               queued=script_settings.in_worker())
    return result


def gguf_gen(rng, instructions, text, model="", seed=-1, max_length=512, temperature=0.7,
             top_k=40, top_p=0.95, layers=None, context=2048):
    from ..ai import local_ai, native_ai, native_models
    values, messages = _request(rng, instructions, text, seed, max_length, temperature, top_k, top_p)
    options = local_ai._sampling({"sampling": values}, "native")
    _, _, default, offload = script_settings.models()
    import folder_paths
    catalog, paths = native_models.discover(folder_paths)
    available = {k: str(paths[k]) for k, entry in catalog["entries"].items()
                 if entry["backend"] == "llama_cpp" and entry["role"] != "Embedding"}
    model = _model(model or default, available, "GGUF model")
    data = dict(context=context, layers=offload if layers is None else layers)
    response = native_ai.infer(paths[model], dict(model=model, messages=messages, **options), data)
    try:
        answer, _ = local_ai._split_reply(response["choices"][0], thinking=False)
    except (TypeError, KeyError, IndexError) as exc:
        raise ValueError("Invalid GGUF generation response") from exc
    return answer
