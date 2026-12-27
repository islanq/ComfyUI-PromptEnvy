"""On-demand inference from trusted model directories on the ComfyUI host."""
from collections import deque
from contextlib import closing, nullcontext, suppress
from contextvars import ContextVar
import json
import subprocess
import sys
import time
import uuid
import traceback
import hashlib
import inspect
import importlib.util
import os
from pathlib import Path
import queue
import re
import threading

if __package__:
    from .user_files import config_path, write_config
    from .model_info import record, record_length, record_thinking
    from .vision import gguf_info
else:
    # Windows embedded Python can omit the script directory from sys.path.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from user_files import config_path, write_config

EXTRA = config_path("ai_paths.txt")
_lock = threading.Lock()
_active = None
_kept = None
_finished = threading.Condition(_lock)
_cancelled = deque(maxlen=32)
_watching = ContextVar("promptenvy_watching", default=(None, None))


def watch(request, send):
    """Send this request's text as it is generated, and let cancel() stop it."""
    _watching.set((request, send))


def _backend_root(gpu=False):
    config = config_path("gguf_backend.txt", Path(__file__).parent)
    gpu_config = config_path("gguf_gpu_backend.txt", Path(__file__).parent)
    if gpu and gpu_config.is_file():
        config = gpu_config
    if not config.is_file():
        return None
    root = Path(config.read_text(encoding="utf-8-sig").strip())
    if not root.is_absolute() or not (root / "llama_cpp" / "__init__.py").is_file():
        raise ValueError(f"{config.name} must point to an absolute folder containing llama_cpp.")
    return root


def _load_llama(gpu=False, candidate=None):
    # Only the diagnostic or dedicated GGUF worker may import this local override.
    root = candidate or _backend_root(gpu)
    if root:
        # The backend folder may bundle these compiled for another Python version.
        for name in ("numpy", "PIL.Image"):
            with suppress(ImportError):
                importlib.import_module(name)
        sys.path.insert(0, str(root))
    if gpu and os.name == "nt" and root:
        # Windows wheels use LoadLibrary with PATH for transitive dependencies.
        folders = [root / "llama_cpp" / "lib", *root.glob("nvidia/*/bin")]
        torch = importlib.util.find_spec("torch")
        if torch and torch.origin:
            folders.append(Path(torch.origin).parent / "lib")
        os.environ["PATH"] = os.pathsep.join([*map(str, folders), os.environ.get("PATH", "")])
    import llama_cpp
    if root and Path(llama_cpp.__file__).resolve().parent != (root / "llama_cpp").resolve():
        raise ValueError("Could not activate the configured GGUF backend.")
    if gpu:
        # Newer builds ship CUDA as a plugin, which otherwise loads with the first model.
        with suppress(ImportError):
            from llama_cpp._ggml import ggml_backend_load_all_from_path
            ggml_backend_load_all_from_path(str(Path(llama_cpp.__file__).parent / "lib").encode())
    return llama_cpp


def discover(folders, projectors=None):
    projectors = {} if projectors is None else projectors
    roots = [Path(folders.models_dir)]
    for key in sorted(folders.folder_names_and_paths):
        if key not in ("custom_nodes", "configs"):
            roots.extend(map(Path, folders.get_folder_paths(key)))
    if EXTRA.is_file():
        for line in EXTRA.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if line and not line.startswith("#"):
                if not Path(line).is_absolute():
                    raise ValueError("Use one absolute directory per line in ai_paths.txt.")
                roots.append(Path(line))

    entries, paths, scanned = {}, {}, []
    reports = []
    for root in dict.fromkeys(p.resolve() for p in roots):
        if any(root.is_relative_to(parent) for parent in scanned):
            continue
        if not root.is_dir():
            reports.append(f"Missing · {root}")
            continue
        scanned.append(root)
        errors = []
        reports.append(str(root))
        for directory, dirs, files in os.walk(root, onerror=errors.append):
            base = Path(directory)
            dirs[:] = [d for d in dirs if not (base/d).is_symlink() and
                       not getattr(os.path, "isjunction", os.path.islink)(base/d)]
            candidates = [base/f for f in files if f.lower().endswith(".gguf") and
                          not re.search(r"-(?!00001)\d{5}-of-\d{5}\.gguf$", f, re.I)]
            if ("config.json" in files and {"tokenizer.json", "tokenizer.model", "vocab.txt", "vocab.json"} & set(files)
                    and {"model.safetensors", "model.safetensors.index.json"} & set(files)):
                candidates.append(base)
            for path in candidates:
                if path.is_symlink() or not path.resolve().is_relative_to(root):
                    continue
                gguf = path != base
                label = str(path.relative_to(root)) if path != root else path.name
                role = "Embedding" if re.search(r"embed|bge|miniLM|e5-|nomic|gte-", label, re.I) else (
                    "Chat" if re.search(r"chat|instruct|it[-.]", label, re.I) else "Unknown")
                key = hashlib.sha256(os.fsencode(path)).hexdigest()
                if gguf and "mmproj" in path.name.lower():
                    projectors[key] = path
                    continue
                paths[key] = path
                entries[key] = dict(label=f"{role} · {label} · {root}", role=role,
                                    short_label=f"{role} · {path.name}", path=str(path),
                                    backend="llama_cpp" if gguf else "transformers")
        if errors:
            reports.append(f"Unreadable directories · {len(errors)}")
    missing = [name for name in ("llama_cpp", "transformers") if importlib.util.find_spec(name) is None]
    try:
        if _backend_root() and "llama_cpp" in missing:
            missing.remove("llama_cpp")
    except ValueError as exc:
        reports.append(str(exc))
    return dict(models=sorted(entries, key=lambda k: entries[k]["label"].lower()),
                entries=entries, projectors={k:str(v) for k,v in projectors.items()}, roots=reports, missing=missing), paths


VISION_CONFIG = Path(__file__).resolve().parent / "user" / "gguf_vision_backend.txt"


def _vision_root(vision):
    choice = vision.get("backend", "auto")
    if choice == "default" or (choice == "auto" and (
            vision["handler"] not in ("qwen3", "qwen35") or not VISION_CONFIG.is_file())):
        return None
    if not VISION_CONFIG.is_file():
        raise ValueError("Configure the private vision backend with --set-vision-backend or select Default.")
    root = Path(VISION_CONFIG.read_text(encoding="utf-8-sig").strip())
    if not root.is_absolute() or not (root / "llama_cpp" / "__init__.py").is_file():
        raise ValueError("Invalid gguf_vision_backend.txt. Select Default or reconfigure the private backend.")
    return root


VISION_HANDLERS = {
    "qwen3": "Qwen3VLChatHandler", "qwen35": "Qwen35ChatHandler",
    "mtmd": "MTMDChatHandler", "qwen25": "Qwen25VLChatHandler",
    "llava15": "Llava15ChatHandler", "llava16": "Llava16ChatHandler",
}


def _vision_handler(vision, layers, thinking=False):
    from llama_cpp import llama_chat_format as formats
    family = vision["handler"]
    name = VISION_HANDLERS[family]
    if vision.get("auto") and family.startswith("qwen") and not hasattr(formats, name):
        name = VISION_HANDLERS["mtmd"]
    if name == "MTMDChatHandler" and hasattr(formats, "GenericMTMDChatHandler"):
        name = "GenericMTMDChatHandler"
    handler = getattr(formats, name, None)
    if handler is None:
        raise ValueError(f"Installed llama-cpp-python lacks {name}. Choose a supported handler or configure a compatible vision build.")
    # Fork releases use either projector keyword, sometimes inherited via **kwargs.
    params = set()
    for cls in getattr(handler, "__mro__", ()):
        if cls is object:
            break
        signature = inspect.signature(cls.__init__).parameters
        params.update(signature)
        if not any(p.kind == inspect.Parameter.VAR_KEYWORD for p in signature.values()):
            break
    options = {"mmproj_path" if "mmproj_path" in params else "clip_model_path": vision["projector"]}
    if "use_gpu" in params:
        options["use_gpu"] = bool(layers)
    if name == "GenericMTMDChatHandler":
        options["chat_format"] = None
    for key in ("force_reasoning", "enable_thinking"):
        if key in params:
            options[key] = thinking
    return handler(verbose=False, **options)


# Vicuna's format, with the system message that llama-cpp-python's own version drops.
PLAIN_TEMPLATE = ("{{ bos_token }}{% for m in messages %}{{ {'system':'', 'user':'USER: ', 'assistant':'ASSISTANT: '}[m.role] }}"
                  "{{ m.content }} {% endfor %}ASSISTANT:")


def _set_chat_format(model, name, thinking):
    """Set what create_chat_completion cannot: a template's thinking switch, or a format for files without a template."""
    template = model.metadata.get("tokenizer.chat_template", "")
    if not template and model.chat_format == "llama-2" and not re.search(r"llama-?2.*chat", name, re.I):
        # llama-cpp-python assumes Llama 2 chat here, which makes other models return nothing.
        template = PLAIN_TEMPLATE
    elif "enable_thinking" not in template:
        return
    from llama_cpp import llama_chat_format as formats
    eos, bos = (model.detokenize([token], special=True).decode() if token != -1 else ""
                for token in (model.token_eos(), model.token_bos()))
    formatter = formats.Jinja2ChatFormatter(template, eos, bos, stop_token_ids=[model.token_eos()])
    model.chat_handler = formats.chat_formatter_to_chat_completion_handler(
        lambda **kwargs: formatter(enable_thinking=thinking, **kwargs))


def _each_run(body, generate):
    runs = body.get("runs")
    if not runs:
        return generate(body)
    results = []
    for item in runs:
        _stage("Generating")
        request = dict(body, **item)
        if "options" in body:
            request["options"] = dict(body["options"], seed=item["seed"])
        results.append(generate(request))
    return {"results": results}


def _thinking_limit(budget, decode, closing, end, thought):
    """Return a function that gives the token to write next once thinking has used its budget, or None.

    `end` holds the tokens of </think>. `thought` receives how long thinking took and whether it was stopped."""
    start = queue = began = None

    def forced(ids):
        nonlocal start, queue, began
        if start is None:
            start, began = len(ids), time.monotonic()
        if "seconds" not in thought and len(ids) >= start + len(end) and list(ids[-len(end):]) == end:
            thought["seconds"] = time.monotonic() - began
        if queue is None and len(ids) - start >= budget:
            written = decode(ids[start:])
            opened = "<think>" in written or decode(ids[max(0, start - 8):start]).rstrip().endswith("<think>")
            queue = list(closing) if opened and "</think>" not in written else []
            thought["stopped"] = bool(queue)
        return queue.pop(0) if queue else None
    return forced


def _at_least(generate, minimum, end):
    """Wrap a model's generate so the `end` token is blocked until `minimum` tokens are written."""
    written = 0

    def longer(tokens, **options):
        nonlocal written
        tokens = list(tokens)
        if written < minimum:
            with closing(generate(tokens, **dict(options, logit_bias={end: float("-inf")}))) as started:
                for token in started:
                    written += 1
                    tokens.append(token)
                    yield token
                    if written >= minimum:
                        break
        yield from generate(tokens, **options)
    return longer


def _gguf(path, body, context, layers):
    """Load a GGUF and return a function that answers requests with it."""
    _stage("Importing llama-cpp-python")
    vision = body.get("vision")
    # Qwen3.5 text also needs the newer private build when one is configured.
    root = _vision_root(vision or dict(handler=body.get("family")))
    llama_cpp = _load_llama(bool(layers), root)
    if layers and not llama_cpp.llama_supports_gpu_offload():
        raise ValueError("GPU offload unavailable. Check the GPU backend and driver or set GPU layers to 0.")
    embedding = "input" in body
    extra = {}
    if vision:
        _stage("Loading vision projector")
        extra["chat_handler"] = _vision_handler(vision, layers, body.get("enable_thinking", False))
    _stage("Loading GGUF")
    model = llama_cpp.Llama(model_path=str(path), n_ctx=context, n_gpu_layers=layers,
                            embedding=embedding, seed=body.get("seed", 0xffffffff), verbose=False, **extra)

    def embed(body):
        rows = []
        # BERT-style GGUFs can't decode several texts in one batch.
        for index, text in enumerate(body["input"]):
            vector = model.create_embedding(input=text)["data"][0]["embedding"]
            if vector and isinstance(vector[0], list):
                # Some GGUF backends expose one vector per token.
                vector = [sum(col) / len(vector) for col in zip(*vector)]
            rows.append(dict(index=index, embedding=vector))
        return {"data": rows}

    def generate(body):
        if vision:
            messages = list(body["messages"])
            parts = [{"type":"image_url", "image_url":{"url":url}} for url in body["vision"]["urls"]]
            parts.append({"type":"text", "text":messages[-1]["content"]})
            messages[-1] = dict(role="user", content=parts)
            body = dict(body, messages=messages)
        options = {k: body[k] for k in ("messages", "seed", "temperature", "max_tokens",
                                         "top_k", "top_p", "min_p", "presence_penalty") if k in body}
        if "repetition_penalty" in body:
            options["repeat_penalty"] = body["repetition_penalty"]
        # A kept model may still have the previous request's minimum.
        vars(model).pop("generate", None)
        # Newer builds block tokens natively, but loop over the whole vocabulary in Python when given a logits processor.
        if body.get("min_length") and "logit_bias" in inspect.signature(model.generate).parameters:
            model.generate = _at_least(model.generate, body["min_length"], model.token_eos())
        elif body.get("min_length"):
            from llama_cpp.llama import LogitsProcessorList, MinTokensLogitsProcessor
            options["logits_processor"] = LogitsProcessorList([
                MinTokensLogitsProcessor(body["min_length"], model.token_eos())])
        if not vision:
            _set_chat_format(model, path.name, body.get("enable_thinking", False))
        # Reusing the previous prompt's cache can change the result of a fixed seed.
        model.reset()
        if body.get("stream") or body.get("thinking_budget"):
            result = _collect(model, options, body.get("stream"), body.get("thinking_budget"))
        else:
            result = model.create_chat_completion(**options)
        if vision and isinstance(result, dict):
            result["vision_info"] = dict(handler=type(extra["chat_handler"]).__name__,
                                         backend="Private" if root else "Default",
                                         version=str(getattr(llama_cpp, "__version__", "unknown")))
        return result

    return embed if embedding else generate


# Qwen's own wording for ending its thoughts early.
ENOUGH_THINKING = "\n\nConsidering the limited time, I have to give the answer based on this thinking directly now.\n</think>\n\n"


def _still_thinking(model, count):
    """Whether the last `count` tokens are inside a thinking block. The prompt may have opened it."""
    # Image placeholders have negative IDs.
    ids = [int(i) for i in model.input_ids[:model.n_tokens][-count - 16:] if i >= 0]
    written = model.detokenize(ids, special=True).decode("utf-8", "ignore")
    return written.rfind("<think>") > written.rfind("</think>")


def _collect(model, options, stream, budget):
    """Generate a chat reply, reporting its text, and make the model answer once it has thought for `budget` tokens."""
    message, thought, finish, began = {}, {}, None, None
    def text():
        reasoning, answer = "".join(v for k, v in message.items() if k != "content"), message.get("content", "")
        return f"<think>{reasoning}" + (f"</think>{answer}" if answer else "") if reasoning else answer
    count, stopped = 0, False
    with closing(model.create_chat_completion(stream=True, **options)) as chunks:
        for chunk in chunks:
            choice = chunk["choices"][0]
            finish = choice.get("finish_reason") or finish
            for key, value in choice["delta"].items():
                if key != "role" and isinstance(value, str) and value:
                    began, count = began or time.monotonic(), count + 1
                    if "seconds" not in thought and ("</think>" in value or key == "content" and len(message) > ("content" in message)):
                        thought["seconds"] = time.monotonic() - began
                    message[key] = message.get(key, "") + value
            if stream:
                _report(text)
            if budget and count == budget and "seconds" not in thought and _still_thinking(model, count):
                stopped = True
                break
    if stopped:
        thought.update(seconds=time.monotonic() - began, stopped=True)
        # Some builds return thoughts in their own field.
        separate = next((key for key in message if key != "content"), None)
        if separate:
            message[separate] += ENOUGH_THINKING.replace("</think>", "").rstrip()
        else:
            message["content"] += ENOUGH_THINKING
        # The model still holds the prompt and its thoughts, so only the closing sentence is new.
        prompt = [int(i) for i in model.input_ids[:model.n_tokens]] + model.tokenize(ENOUGH_THINKING.encode(), add_bos=False, special=True)
        rest = {k: v for k, v in options.items() if k != "messages"}
        rest["max_tokens"] -= budget
        with closing(model.create_completion(prompt, stream=True, **rest)) as chunks:
            for chunk in chunks:
                choice = chunk["choices"][0]
                finish = choice.get("finish_reason") or finish
                message["content"] = message.get("content", "") + choice["text"]
                if stream:
                    _report(text)
    tokens = model.tokenize("".join(message.values()).encode(), add_bos=False, special=True)
    return dict(choices=[dict(message=message, finish_reason=finish)], usage=dict(completion_tokens=len(tokens)), thought=thought)


def _comfy_textgen(path, body):
    """Run only in a fresh interpreter, without starting ComfyUI or importing custom nodes."""
    _stage("Importing ComfyUI")
    import base64
    from io import BytesIO
    from types import SimpleNamespace
    from comfy_ai import ThinkingLimit, _generate, _token_ids
    sys.path.insert(0, body["comfy_root"])
    import numpy as np
    from PIL import Image
    import torch
    import comfy.sd

    encoder = getattr(comfy.sd.CLIPType, body["encoder_type"].upper(), None)
    if encoder is None:
        raise ValueError("Unknown ComfyUI encoder type.")
    _stage("Loading vision encoder" if body["images"] else "Loading text encoder")
    with torch.inference_mode():
        extra = {"disable_dynamic": True} if "disable_dynamic" in inspect.signature(comfy.sd.load_clip).parameters else {}
        clip = comfy.sd.load_clip(ckpt_paths=[str(path)], clip_type=encoder, embedding_directory=body["embeddings"], **extra)

    def generate(body):
        images = []
        for url in body["images"]:
            with Image.open(BytesIO(base64.b64decode(url.split(",", 1)[1]))) as image:
                images.append(torch.from_numpy(np.array(image.convert("RGB"))).float().div_(255).unsqueeze(0))
        preview = nullcontext()
        limit = SimpleNamespace(written=[], check=None, closing=ENOUGH_THINKING)
        thought, began, end = {}, None, None
        if body.get("thinking_budget"):
            end = _token_ids(clip.tokenize("</think>", min_length=1, skip_template=True))[-1]
        def seen(ids):
            nonlocal began
            began = began or time.monotonic()
            # Speculative decoding can report several tokens at once.
            if end is not None and "seconds" not in thought and end in ids[-16:]:
                thought["seconds"] = time.monotonic() - began
            if limit.written:
                ids = limit.written + ids
            if body.get("stream"):
                _report(lambda: clip.decode(ids))
            if limit.check and len(ids) >= body["thinking_budget"]:
                check, limit.check = limit.check, None
                if check(ids):
                    limit.written = list(ids)
                    thought.update(seconds=time.monotonic() - began, stopped=True)
                    raise ThinkingLimit
        if body.get("stream") or body.get("thinking_budget"):
            # Older ComfyUI versions cannot report tokens while generating.
            with suppress(ImportError):
                from comfy.text_encoders.token_stream import stream_generated_tokens
                preview = stream_generated_tokens(seen)
        usage = {}
        with torch.inference_mode(), preview:
            text, reasoning = _generate(clip, body, body["messages"], body["options"], images=images, usage=usage,
                                        limit=limit if body.get("thinking_budget") else None)
        return dict(text=text, reasoning=reasoning, usage=usage, thought=thought)

    return generate


def _hf(path, body, context):
    _stage("Importing Transformers")
    import torch
    from transformers import AutoModel, AutoModelForCausalLM, AutoTokenizer
    options = dict(local_files_only=True, trust_remote_code=False)
    _stage("Loading Transformers model")
    tokenizer = AutoTokenizer.from_pretrained(str(path), **options)
    embedding = "input" in body
    loader = AutoModel if embedding else AutoModelForCausalLM
    model = loader.from_pretrained(str(path), use_safetensors=True, torch_dtype="auto", **options).eval().cpu()
    limit = min(context, getattr(model.config, "max_position_embeddings", context))
    def embed(body):
        rows = []
        for index, text in enumerate(body["input"]):
            tokens = tokenizer(text, return_tensors="pt", truncation=True, max_length=limit)
            vector = model(**tokens).last_hidden_state[0].float().mean(dim=0)
            rows.append(dict(index=index, embedding=vector.tolist()))
        return dict(data=rows)

    def generate(body):
        text = tokenizer.apply_chat_template(body["messages"], tokenize=False, add_generation_prompt=True,
                                             enable_thinking=body.get("enable_thinking", False))
        tokens = tokenizer(text, return_tensors="pt", add_special_tokens=False)
        length = tokens.input_ids.shape[1]
        budget = min(body["max_tokens"], limit - length)
        if budget <= 0:
            raise ValueError("Prompt exceeds context. Shorten it or increase context.")
        if "seed" in body:
            torch.manual_seed(body["seed"])
        if body.get("min_length", 0) >= budget:
            raise ValueError("Increase context or reduce minimum length.")
        options = dict(max_new_tokens=budget, min_new_tokens=body.get("min_length", 0),
                       do_sample=body["temperature"] > 0,
                       repetition_penalty=body.get("repetition_penalty", 1.0))
        if options["do_sample"]:
            options.update({k: body[k] for k in ("temperature", "top_k", "top_p", "min_p") if k in body})
        thought = {}
        if body.get("presence_penalty"):
            def penalize(ids, scores):
                seen = ids[0, length:].unique()
                scores[0, seen] -= body["presence_penalty"]
                return scores
            options["logits_processor"] = [penalize]
        if body.get("thinking_budget"):
            forced = _thinking_limit(body["thinking_budget"], tokenizer.decode,
                                     *(tokenizer(text, add_special_tokens=False).input_ids for text in (ENOUGH_THINKING, "</think>")), thought)
            def end_thinking(ids, scores):
                token = forced(ids[0].tolist())
                if token is not None:
                    scores[:] = -float("inf")
                    scores[:, token] = 0
                return scores
            options.setdefault("logits_processor", []).append(end_thinking)
        if body.get("stream"):
            def report(ids, scores):
                _report(lambda: tokenizer.decode(ids[0, length:], skip_special_tokens=True))
                return torch.zeros(len(ids), dtype=torch.bool)
            options["stopping_criteria"] = [report]
        generated = model.generate(**tokens, **options)[0, length:]
        # Preserve reasoning delimiters even when the tokenizer marks them special.
        special = set(tokenizer.all_special_ids)
        keep = {i for i in special if tokenizer.convert_ids_to_tokens(i) in
                ("<think>", "</think>", "<thinking>", "</thinking>")}
        content = tokenizer.decode([i for i in generated.tolist() if i not in special or i in keep],
                                   skip_special_tokens=False)
        return dict(choices=[dict(message=dict(content=content),
                                  finish_reason="length" if len(generated) == budget else "stop")],
                    usage=dict(completion_tokens=len(generated)), thought=thought)

    return torch.inference_mode()(embed if embedding else generate)


def infer(path, body, options):
    context, layers = options.get("context", 2048), options.get("layers", 0)
    if (type(context) is not int or not 512 <= context <= 32768 or
            type(layers) is not int or not -1 <= layers <= 256):
        raise ValueError("Use 512–32768 context tokens and -1 to 256 GPU layers.")
    if "vision" not in body and (gguf_info(path)[0] or "").startswith("qwen35"):
        body = dict(body, family="qwen35")
    return _launch(path, body, context, layers)


def status():
    with _lock:
        if _active:
            return dict(job=_active["job"], model=_active["model"], phase=_active["phase"],
                        device=_active["device"], seconds=int(time.monotonic() - _active["start"]))
        if _kept:
            return dict(job=_kept["job"], model=_kept["model"], phase="Loaded", device=_kept["device"],
                        expires=max(0, int(_kept["until"] - time.monotonic())))
        return dict(phase="Idle")


def eject(job, *, comfy=False):
    with _lock:
        current = _active or _kept
        if not current or job != current["job"] or (comfy and current["device"] != "Isolated TextGen"):
            raise ValueError("That native request has already ended.")
        if not _active:
            _drop_kept()
        elif _active["worker"].process.poll() is None:
            _active["worker"].process.kill()
            _active["phase"] = "Ejecting"
    return status()


def cancel(request):
    """Stop a request. A model that is already generating stays loaded."""
    with _lock:
        if not _active or _active["request"] != request:
            # It may still be on its way to the worker.
            _cancelled.append(request)
        elif _active["phase"] == "Generating":
            _active["phase"] = "Stopping"
            _active["worker"].interrupt()
            timer = threading.Timer(2, _kill, [_active])
            timer.daemon = True
            timer.start()
        elif _active["phase"] != "Stopping":
            _active["worker"].process.kill()
            _active["phase"] = "Ejecting"
    return status()


def _kill(job):
    with _lock:
        if _active is job:
            job["worker"].process.kill()
            job["phase"] = "Ejecting"


def release(job=None):
    """Free the loaded model, now or as soon as the current request ends."""
    with _lock:
        if _active and job is None:
            _active["keep"] = 0
        if _kept and job in (None, _kept["job"]):
            _drop_kept()


def let_go(path):
    """Stop using a model file that is about to be deleted."""
    with _lock:
        if _active and _active["model"] == path.name:
            raise ValueError("This model is in use. Cancel its request first.")
        if _kept and _kept["model"] == path.name:
            _drop_kept()


def _drop_kept():
    global _kept
    kept, _kept = _kept, None
    kept["timer"].cancel()
    kept["worker"].stop()


def _keep(job, minutes):
    global _kept
    timer = threading.Timer(minutes * 60, release, [job["job"]])
    timer.daemon = True
    _kept = dict(job=job["job"], model=job["model"], device=job["device"], worker=job["worker"],
                 until=time.monotonic() + minutes * 60, timer=timer)
    timer.start()


def _workflow_active():
    """Workflows need the VRAM for image models."""
    from .script_settings import in_worker

    if in_worker():
        return True
    try:
        from server import PromptServer
    except ImportError:
        return False
    queue = getattr(getattr(PromptServer, "instance", None), "prompt_queue", None)
    return bool(queue and queue.get_tasks_remaining())


def _free_vram_before_load():
    """Offload ComfyUI models while retaining the workflow execution cache."""
    try:
        from server import PromptServer
        from comfy import model_management
    except ImportError:
        return

    from .script_settings import in_worker

    queue = getattr(getattr(PromptServer, "instance", None), "prompt_queue", None)
    if queue is None or (queue.get_tasks_remaining() and not in_worker()):
        return
    model_management.unload_all_models()
    model_management.soft_empty_cache()


class _Worker:
    """A process that loads one model and answers requests until it is stopped."""

    def __init__(self, key):
        self.key = key
        self.process = subprocess.Popen([sys.executable, "-u", str(Path(__file__).resolve())],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        # A detached Windows worker cannot rely on inherited console handles.
        # Drain stderr concurrently so verbose native libraries cannot block inference.
        self.reader = threading.Thread(target=self._log_errors, daemon=True)
        self.reader.start()

    def _log_errors(self):
        for line in self.process.stderr:
            print("[EnvyPrompt] " + line.decode("utf-8", "replace").rstrip(), file=sys.stderr)

    def ask(self, request):
        """Send a request and yield its messages. Ends early if the process exits."""
        with suppress(BrokenPipeError, OSError):
            self.process.stdin.write(json.dumps(request).encode() + b"\n")
            self.process.stdin.flush()
        for line in self.process.stdout:
            if line.startswith(b"PE:"):
                message = json.loads(line[3:])
                yield message
                if "result" in message or "error" in message or "stopped" in message:
                    return

    def interrupt(self):
        with suppress(OSError):
            self.process.stdin.write(b'"stop"\n')
            self.process.stdin.flush()

    def stop(self):
        if self.process.poll() is None:
            self.process.kill()
        self.process.wait()
        self.reader.join(timeout=1)
        for stream in (self.process.stdin, self.process.stdout, self.process.stderr):
            with suppress(OSError):
                stream.close()


def _load_key(path, body, context, layers):
    """Requests with the same key can share a loaded model."""
    vision = body.get("vision")
    return (str(path), context, layers, "input" in body, body.get("encoder_type"), body.get("embeddings"),
            vision and (vision["projector"], vision["handler"], vision["backend"], body.get("enable_thinking")))


def _measure(body, answer):
    """Time a reply after a short warm-up, since the first one can include moving the model to the GPU."""
    short = dict(options=dict(body["options"], max_length=8)) if "options" in body else dict(max_tokens=8)
    with suppress(ValueError):
        answer(dict(body, **short))
    start = time.monotonic()
    result = answer(body)
    return dict(result, seconds=time.monotonic() - start)


def _answer(result):
    """The finished reply without its thoughts, or nothing if it was cut off."""
    if "choices" not in result:
        return result.get("text") or ""
    choice = result["choices"][0]
    text = (choice["message"].get("content") or "").rpartition("</think>")[2].strip()
    return "" if choice.get("finish_reason") == "length" or text.startswith("<think>") else text


def _record_speed(path, body, layers, result, start, load):
    seconds = result.get("seconds") or time.monotonic() - start
    results = result.get("results") or [result]
    kind = "Speed test" if body.get("speed_test") else "Images" if body.get("vision") or body.get("images") else "Text"
    if body.get("enable_thinking") or body.get("thinking"):
        kind += " with Thinking"
    device = ("ComfyUI" if "comfy_root" in body else "CPU" if path.is_dir() or not layers else
              "GPU" if layers == -1 else f"{layers} GPU layers")
    record(path, kind, device, len(results), seconds,
           sum((r.get("usage") or {}).get("completion_tokens") or 0 for r in results), load)
    answers = [] if body.get("speed_test") else list(filter(None, map(_answer, results)))
    if answers:
        record_length(path, device, len(answers), sum(len(text.split()) for text in answers), sum(map(len, answers)))
    # Replies that never thought have no time.
    thoughts = [r["thought"] for r in results if (r.get("thought") or {}).get("seconds")]
    if thoughts:
        record_thinking(path, body["thinking_level"], device, len(thoughts), sum(t["seconds"] for t in thoughts), sum(t.get("stopped", False) for t in thoughts))


def _launch(path, body, context, layers):
    global _active, _kept
    from .script_settings import keep_loaded

    key = _load_key(path, body, context, layers)
    request, send = _watching.get()
    body = dict(body, stream=send is not None)
    with _lock:
        _finished.wait_for(lambda: not _active or _active["phase"] not in ("Stopping", "Ejecting"), timeout=5)
        if request in _cancelled:
            raise ValueError("Generation cancelled.")
        if _active:
            raise ValueError(f'{_active["model"]} is busy. Wait or use Force eject.')
        worker = None
        if _kept and _kept["worker"].key == key and _kept["worker"].process.poll() is None:
            worker = _kept["worker"]
            _kept["timer"].cancel()
            _kept = None
        elif _kept:
            _drop_kept()
        fresh = worker is None
        if fresh:
            _free_vram_before_load()
            worker = _Worker(key)
        _active = job = dict(job=uuid.uuid4().hex, model=path.name, phase="Loading",
            device="Isolated TextGen" if "comfy_root" in body else "CPU" if path.is_dir() or not layers else f"GPU layers {layers}",
            start=time.monotonic(), worker=worker, keep=keep_loaded(), request=request)
    result = error = stopped = generating = None
    try:
        for message in worker.ask([str(path), body, context, layers]):
            result, error, stopped = message.get("result"), message.get("error"), message.get("stopped")
            with _lock:
                if "phase" in message and job["phase"] not in ("Stopping", "Ejecting"):
                    job["phase"] = message["phase"]
            if message.get("phase") == "Generating":
                generating = generating or time.monotonic()
            if "text" in message:
                send(message["text"])
        if job["phase"] == "Ejecting":
            raise ValueError("Native model ejected. Request cancelled.")
        if error:
            raise ValueError(error)
        if stopped:
            raise ValueError("Generation cancelled.")
        if result is None:
            code = worker.process.wait()
            if path.suffix.lower() == ".gguf" and _illegal_instruction(code):
                raise ValueError(_backend_error(job["phase"], path))
            raise ValueError(f"Native worker exited ({code}). Check memory and the ComfyUI console.")
        if generating:
            _record_speed(path, body, layers, result, generating, generating - job["start"] if fresh else None)
        return result
    finally:
        with _lock:
            try:
                if (stopped or result is not None) and job["phase"] != "Ejecting" and job["keep"] and not _workflow_active():
                    _keep(job, job["keep"])
                else:
                    worker.stop()
            finally:
                _active = None
                _finished.notify_all()


def _send(**message):
    _output.write(b"PE:" + json.dumps(message).encode() + b"\n")
    _output.flush()


class _Stopped(Exception):
    """The user cancelled this request."""


def _report(text):
    """Called for every token. Sends the text so far about ten times per second."""
    global _next_report
    if _stop.is_set():
        raise _Stopped
    if time.monotonic() >= _next_report:
        _next_report = time.monotonic() + 0.1
        _send(text=text().rstrip("\ufffd"))


def _read_requests(stream, requests):
    for line in stream:
        message = json.loads(line)
        if message == "stop":
            _stop.set()
        else:
            _stop.clear()
            requests.put(message)
    requests.put(None)


def _stage(name):
    global _current_stage
    _current_stage = name
    _send(phase=name)


def _phase(body):
    _stage("Embedding" if "input" in body else "Generating")


def _windows_dll_paths():
    # The child does not inherit DLL directories registered by ComfyUI/PyTorch.
    handles = []
    for package in ("torch", "nvidia"):
        spec = importlib.util.find_spec(package)
        if not spec:
            continue
        for root in spec.submodule_search_locations or ():
            for directory in Path(root).glob("lib" if package == "torch" else "*/bin"):
                if directory.is_dir():
                    try:
                        handles.append(os.add_dll_directory(str(directory.resolve())))
                    except OSError as exc:
                        print(f"Skipping optional DLL directory {directory}: {exc}", file=sys.stderr)
    return handles


def _illegal_instruction(code):
    return isinstance(code, int) and (code & 0xffffffff) == 0xc000001d


def _backend_error(stage, path):
    return (f"{stage} · {path.name} · Illegal CPU instruction (0xc000001d). "
            "Check llama-cpp-python CPU compatibility or serve this GGUF through LM Studio.")


def _failure(stage, path, exc):
    detail = " ".join(str(exc).split())[:700]
    message = f"{stage} · {path.name} · {type(exc).__name__}: {detail}"
    code = getattr(exc, "winerror", None)
    if path.suffix.lower() == ".gguf" and (_illegal_instruction(code) or "0xc000001d" in detail.lower()):
        if any(frame.name == "__init__" and "llama_backend_init(" in (frame.line or "")
               for frame in traceback.extract_tb(exc.__traceback__)):
            stage = "Initializing llama.cpp before loading weights"
        return _backend_error(stage, path)
    if code in (126, 127, 193) or "dll" in detail.lower():
        message += " Check the backend wheel, its CUDA dependencies and the x64 Visual C++ runtime."
    elif code in (8, 14, 1455) or isinstance(exc, MemoryError):
        message += " Check available RAM and Windows paging file capacity."
    elif isinstance(exc, ImportError):
        dependency = "transformers" if path.is_dir() else "llama-cpp-python"
        message += f" Check {dependency} in ComfyUI's Python environment."
    elif isinstance(exc, PermissionError):
        message += " Check model file permissions."
    return message


def _check_gguf(gpu=False, candidate=None, require_qwen=False):
    """Exercise the same backend startup without opening a model or ComfyUI."""
    import platform
    print("Python", sys.version.split()[0], platform.machine(), flush=True)
    if os.name == "nt":
        import winreg
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE,
                            r"HARDWARE\DESCRIPTION\System\CentralProcessor\0") as cpu:
            print("CPU", winreg.QueryValueEx(cpu, "ProcessorNameString")[0], flush=True)
        dll_handles = _windows_dll_paths()
    llama_cpp = _load_llama(gpu, candidate)
    print("Backend path", llama_cpp.__file__, flush=True)
    print("llama-cpp-python", llama_cpp.__version__, flush=True)
    llama_cpp.llama_backend_init()
    try:
        supported = llama_cpp.llama_supports_gpu_offload()
        print("Backend initialized. GPU offload supported:", supported)
        try:
            from llama_cpp import llama_chat_format as formats
        except ImportError:
            formats = None
        available = [name for name in VISION_HANDLERS.values() if hasattr(formats, name)]
        print("Vision handler classes:", ", ".join(available) or "none detected")
        if require_qwen and not any(VISION_HANDLERS[k] in available for k in ("qwen3", "qwen35")):
            raise SystemExit("Vision backend needs Qwen3VLChatHandler or Qwen35ChatHandler.")
        if gpu and not supported:
            raise SystemExit("No GPU offload detected. Check your NVIDIA driver.")
    finally:
        llama_cpp.llama_backend_free()


def _setup_cuda():
    """Install only into a private directory and probe in a disposable process."""
    import tempfile
    if sys.platform != "win32" or sys.maxsize < 2**32:
        raise SystemExit("CUDA setup requires 64-bit Windows.")
    subprocess.run(["nvidia-smi", "--query-gpu=name,driver_version", "--format=csv"], check=True)
    root = Path(tempfile.mkdtemp(prefix="promptenvy-cu124-", dir=Path(sys.executable).parent))
    print("Installing in", root, flush=True)
    wheel = ("https://github.com/abetlen/llama-cpp-python/releases/download/v0.3.22-cu124/"
             "llama_cpp_python-0.3.22-py3-none-win_amd64.whl"
             "#sha256=26def557296606b7866c53b2b2189b68cbd2317dcc638ab0fd9cc2cc10ba2070")
    packages = [wheel]
    torch = importlib.util.find_spec("torch")
    lib = Path(torch.origin).parent / "lib" if torch and torch.origin else None
    if not lib or not all((lib / dll).is_file() for dll in
                          ("cudart64_12.dll", "cublas64_12.dll", "cublasLt64_12.dll")):
        packages.extend(["nvidia-cuda-runtime-cu12==12.4.127", "nvidia-cublas-cu12==12.4.5.8"])
    subprocess.run([sys.executable, "-m", "pip", "install", "--no-deps", "--only-binary=:all:",
                    "--target", str(root), *packages], check=True)
    result = subprocess.run([sys.executable, __file__, "--probe-cuda", str(root)])
    if result.returncode:
        raise SystemExit("CUDA probe failed. Existing settings unchanged. Unused folder: " + str(root))
    write_config(Path(__file__).parent / "user" / "gguf_gpu_backend.txt", str(root).encode())
    print("GPU backend enabled. Select -1 for full offload or 0 for your original CPU backend.")


if __name__ == "__main__" and len(sys.argv) > 1:
    if sys.argv[1] == "--setup-cuda":
        _setup_cuda()
    elif sys.argv[1] == "--set-vision-backend":
        if len(sys.argv) not in (3, 4) or (len(sys.argv) == 4 and sys.argv[3] != "--gpu"):
            raise SystemExit("Usage: --set-vision-backend DIRECTORY [--gpu]")
        root = Path(sys.argv[2]).resolve()
        if not (root / "llama_cpp" / "__init__.py").is_file():
            raise SystemExit("Specify the directory containing llama_cpp.")
        subprocess.run([sys.executable, __file__, "--probe-vision", str(root), *sys.argv[3:]], check=True)
        write_config(VISION_CONFIG, str(root).encode())
        print("Vision backend saved to", VISION_CONFIG)
    elif sys.argv[1] == "--probe-vision":
        _check_gguf("--gpu" in sys.argv[3:], Path(sys.argv[2]), require_qwen=True)
    elif sys.argv[1] == "--probe-cuda":
        _check_gguf(True, Path(sys.argv[2]))
    elif sys.argv[1] in ("--check-gguf", "--check-gpu"):
        _check_gguf(sys.argv[1] == "--check-gpu")
    else:
        raise SystemExit("Unknown diagnostic option.")
    sys.exit(0)


if __name__ == "__main__":
    # Keep backend logging separate from the worker protocol, including native stdout.
    _output = os.fdopen(os.dup(sys.stdout.fileno()), "wb")
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    # Loading a DLL can hang on Windows while another thread waits on standard input.
    _input = os.fdopen(os.dup(sys.stdin.fileno()), "rb")
    with open(os.devnull, "rb") as nothing:
        os.dup2(nothing.fileno(), sys.stdin.fileno())
    _stop, _next_report = threading.Event(), 0
    requests = queue.Queue()
    threading.Thread(target=_read_requests, args=(_input, requests), daemon=True).start()
    answer = None
    for filename, body, context, layers in iter(requests.get, None):
        path = Path(filename)
        try:
            if answer is None:
                _current_stage = "Preparing native backend"
                if os.name == "nt" and not path.is_dir():
                    dll_handles = _windows_dll_paths()
                if "comfy_root" in body:
                    answer = _comfy_textgen(path, body)
                else:
                    answer = _hf(path, body, context) if path.is_dir() else _gguf(path, body, context, layers)
            _phase(body)
            _send(result=_measure(body, answer) if body.get("speed_test") else _each_run(body, answer))
        except _Stopped:
            _send(stopped=True)
        except Exception as exc:
            # The server stops this process once it reads the error.
            traceback.print_exc()
            _send(error=_failure(_current_stage, path, exc))
