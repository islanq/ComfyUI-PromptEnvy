"""The process that loads one local model and answers requests. native_ai.py starts it and reads its replies."""
from contextlib import closing, nullcontext, suppress
import inspect
import json
import os
from pathlib import Path
import queue
import re
import sys
import threading
import time
import traceback

if __package__:
    from .native_backend import VISION_HANDLERS, failure, load_llama, vision_root, windows_dll_paths
else:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from native_backend import VISION_HANDLERS, failure, load_llama, vision_root, windows_dll_paths

# Vicuna's format, with the system message that llama-cpp-python's own version drops.
PLAIN_TEMPLATE = ("{{ bos_token }}{% for m in messages %}{{ {'system':'', 'user':'USER: ', 'assistant':'ASSISTANT: '}[m.role] }}"
                  "{{ m.content }} {% endfor %}ASSISTANT:")

# Qwen's own wording for ending its thoughts early.
ENOUGH_THINKING = "\n\nConsidering the limited time, I have to give the answer based on this thinking directly now.\n</think>\n\n"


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


def _measure(body, answer):
    """Time a reply after a short warm-up, since the first one can include moving the model to the GPU."""
    short = dict(options=dict(body["options"], max_length=8)) if "options" in body else dict(max_tokens=8)
    with suppress(ValueError):
        answer(dict(body, **short))
    start = time.monotonic()
    result = answer(body)
    return dict(result, seconds=time.monotonic() - start)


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


def _gguf_embeddings(model, texts):
    rows = []
    # BERT-style GGUFs can't decode several texts in one batch.
    for index, text in enumerate(texts):
        vector = model.create_embedding(input=text)["data"][0]["embedding"]
        if vector and isinstance(vector[0], list):
            # Some GGUF backends expose one vector per token.
            vector = [sum(col) / len(vector) for col in zip(*vector)]
        rows.append(dict(index=index, embedding=vector))
    return {"data": rows}


def _with_images(messages, urls):
    """Put the reference images before the text of the last message."""
    parts = [{"type":"image_url", "image_url":{"url":url}} for url in urls]
    parts.append({"type":"text", "text":messages[-1]["content"]})
    return [*messages[:-1], dict(role="user", content=parts)]


def _gguf_options(model, body):
    """Settings for llama-cpp-python. A minimum length may also wrap the model's generate."""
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
    return options


def _gguf(path, body, context, layers):
    """Load a GGUF and return a function that answers requests with it."""
    _stage("Importing llama-cpp-python")
    vision = body.get("vision")
    # Qwen3.5 text also needs the newer private build when one is configured.
    root = vision_root(vision or dict(handler=body.get("family")))
    llama_cpp = load_llama(bool(layers), root)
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

    def generate(body):
        if vision:
            body = dict(body, messages=_with_images(body["messages"], body["vision"]["urls"]))
        options = _gguf_options(model, body)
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

    return (lambda body: _gguf_embeddings(model, body["input"])) if embedding else generate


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


def _load_images(urls):
    """Data URLs as ComfyUI image tensors."""
    import base64
    from io import BytesIO
    import numpy as np
    from PIL import Image
    import torch

    images = []
    for url in urls:
        with Image.open(BytesIO(base64.b64decode(url.split(",", 1)[1]))) as image:
            images.append(torch.from_numpy(np.array(image.convert("RGB"))).float().div_(255).unsqueeze(0))
    return images


def _token_watcher(clip, body, limit, thought):
    """Returns a function for ComfyUI to call with the tokens so far. It reports the text, times the thoughts in `thought`, and
    stops the model once it has thought for long enough."""
    from comfy_ai import ThinkingLimit, _token_ids
    began = end = None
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
    return seen


def _comfy_textgen(path, body):
    """Run only in a fresh interpreter, without starting ComfyUI or importing custom nodes."""
    _stage("Importing ComfyUI")
    from types import SimpleNamespace
    from comfy_ai import _generate
    sys.path.insert(0, body["comfy_root"])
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
        images = _load_images(body["images"])
        preview = nullcontext()
        limit = SimpleNamespace(written=[], check=None, closing=ENOUGH_THINKING)
        thought = {}
        watch = _token_watcher(clip, body, limit, thought)
        if body.get("stream") or body.get("thinking_budget"):
            # Older ComfyUI versions cannot report tokens while generating.
            with suppress(ImportError):
                from comfy.text_encoders.token_stream import stream_generated_tokens
                preview = stream_generated_tokens(watch)
        usage = {}
        with torch.inference_mode(), preview:
            text, reasoning = _generate(clip, body, body["messages"], body["options"], images=images, usage=usage,
                                        limit=limit if body.get("thinking_budget") else None)
        return dict(text=text, reasoning=reasoning, usage=usage, thought=thought)

    return generate


def _hf_options(tokenizer, body, length, budget, thought):
    """Settings for Transformers. The prompt is `length` tokens, and `thought` receives how long the model thought."""
    import torch
    options = dict(max_new_tokens=budget, min_new_tokens=body.get("min_length", 0),
                   do_sample=body["temperature"] > 0,
                   repetition_penalty=body.get("repetition_penalty", 1.0))
    if options["do_sample"]:
        options.update({k: body[k] for k in ("temperature", "top_k", "top_p", "min_p") if k in body})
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
        # Transformers calls this after every token. It never asks to stop.
        def report(ids, scores):
            _report(lambda: tokenizer.decode(ids[0, length:], skip_special_tokens=True))
            return torch.zeros(len(ids), dtype=torch.bool)
        options["stopping_criteria"] = [report]
    return options


def _hf_text(tokenizer, generated):
    """The reply without special tokens. Reasoning delimiters stay even when the tokenizer marks them special."""
    special = set(tokenizer.all_special_ids)
    keep = {i for i in special if tokenizer.convert_ids_to_tokens(i) in
            ("<think>", "</think>", "<thinking>", "</thinking>")}
    return tokenizer.decode([i for i in generated.tolist() if i not in special or i in keep],
                            skip_special_tokens=False)


def _hf(path, body, context):
    """Load a Hugging Face model folder and return a function that answers requests with it."""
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
        thought = {}
        options = _hf_options(tokenizer, body, length, budget, thought)
        generated = model.generate(**tokens, **options)[0, length:]
        return dict(choices=[dict(message=dict(content=_hf_text(tokenizer, generated)),
                                  finish_reason="length" if len(generated) == budget else "stop")],
                    usage=dict(completion_tokens=len(generated)), thought=thought)

    return torch.inference_mode()(embed if embedding else generate)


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
                    dll_handles = windows_dll_paths()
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
            _send(error=failure(_current_stage, path, exc))
