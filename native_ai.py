"""On-demand inference from trusted model directories on the ComfyUI host."""
from contextlib import closing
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
import re
import threading

if __package__:
    from .user_files import config_path, write_config
else:
    # Windows embedded Python can omit the script directory from sys.path.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from user_files import config_path, write_config

EXTRA = config_path("ai_paths.txt")
_lock = threading.Lock()
_active = None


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


def _gguf(path, body, context, layers):
    _stage("Importing llama-cpp-python")
    vision = body.get("vision")
    root = _vision_root(vision) if vision else None
    llama_cpp = _load_llama(bool(layers), root)
    if layers and not llama_cpp.llama_supports_gpu_offload():
        raise ValueError("GPU offload unavailable. Check the GPU backend and driver or set GPU layers to 0.")
    embedding = "input" in body
    extra = {}
    if vision:
        _stage("Loading vision projector")
        extra["chat_handler"] = _vision_handler(vision, layers, body.get("enable_thinking", False))
    _stage("Loading GGUF")
    with closing(llama_cpp.Llama(model_path=str(path), n_ctx=context, n_gpu_layers=layers,
                         embedding=embedding, seed=body.get("seed", 0xffffffff), verbose=False, **extra)) as model:
        _phase(body)
        if embedding:
            result = model.create_embedding(input=body["input"])
            for row in result["data"]:
                vector = row["embedding"]
                if vector and isinstance(vector[0], list):
                    # Some GGUF backends expose one vector per token.
                    row["embedding"] = [sum(col) / len(vector) for col in zip(*vector)]
            return result
        def generate(body):
            if vision:
                messages = list(body["messages"])
                parts = [{"type":"image_url", "image_url":{"url":url}} for url in vision["urls"]]
                parts.append({"type":"text", "text":messages[-1]["content"]})
                messages[-1] = dict(role="user", content=parts)
                body = dict(body, messages=messages)
            options = {k: body[k] for k in ("messages", "seed", "temperature", "max_tokens",
                                             "top_k", "top_p", "min_p", "presence_penalty") if k in body}
            if "repetition_penalty" in body:
                options["repeat_penalty"] = body["repetition_penalty"]
            if body.get("min_length"):
                from llama_cpp.llama import LogitsProcessorList, MinTokensLogitsProcessor
                options["logits_processor"] = LogitsProcessorList([
                    MinTokensLogitsProcessor(body["min_length"], model.token_eos())])
            result = model.create_chat_completion(**options)
            if vision and isinstance(result, dict):
                result["vision_info"] = dict(handler=type(extra["chat_handler"]).__name__,
                                             backend="Private" if root else "Default",
                                             version=str(getattr(llama_cpp, "__version__", "unknown")))
            return result

        return _each_run(body, generate)


def _comfy_textgen(path, body):
    """Run only in a fresh interpreter, without starting ComfyUI or importing custom nodes."""
    _stage("Importing ComfyUI")
    import base64
    from io import BytesIO
    from comfy_ai import _generate
    sys.path.insert(0, body["comfy_root"])
    import numpy as np
    from PIL import Image
    import torch
    import comfy.sd

    encoder = getattr(comfy.sd.CLIPType, body["encoder_type"].upper(), None)
    if encoder is None:
        raise ValueError("Unknown ComfyUI encoder type.")
    images = []
    for url in body["images"]:
        with Image.open(BytesIO(base64.b64decode(url.split(",", 1)[1]))) as image:
            images.append(torch.from_numpy(np.array(image.convert("RGB"))).float().div_(255).unsqueeze(0))
    _stage("Loading vision encoder" if images else "Loading text encoder")
    with torch.inference_mode():
        extra = {"disable_dynamic": True} if "disable_dynamic" in inspect.signature(comfy.sd.load_clip).parameters else {}
        clip = comfy.sd.load_clip(ckpt_paths=[str(path)], clip_type=encoder, embedding_directory=body["embeddings"], **extra)
        _stage("Generating")
        def generate(body):
            text, reasoning = _generate(clip, body, body["messages"], body["options"], images=images)
            return dict(text=text, reasoning=reasoning)

        return _each_run(body, generate)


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
    _phase(body)
    with torch.inference_mode():
        if embedding:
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
            if body.get("presence_penalty"):
                def penalize(ids, scores):
                    seen = ids[0, length:].unique()
                    scores[0, seen] -= body["presence_penalty"]
                    return scores
                options["logits_processor"] = [penalize]
            generated = model.generate(**tokens, **options)[0, length:]
            # Preserve reasoning delimiters even when the tokenizer marks them special.
            special = set(tokenizer.all_special_ids)
            keep = {i for i in special if tokenizer.convert_ids_to_tokens(i) in
                    ("<think>", "</think>", "<thinking>", "</thinking>")}
            content = tokenizer.decode([i for i in generated.tolist() if i not in special or i in keep],
                                       skip_special_tokens=False)
            return dict(choices=[dict(message=dict(content=content),
                                      finish_reason="length" if len(generated) == budget else "stop")],
                        usage=dict(completion_tokens=len(generated)))

        return _each_run(body, generate)


def infer(path, body, options):
    context, layers = options.get("context", 2048), options.get("layers", 0)
    if (type(context) is not int or not 512 <= context <= 32768 or
            type(layers) is not int or not -1 <= layers <= 256):
        raise ValueError("Use 512–32768 context tokens and -1 to 256 GPU layers.")
    return _launch(path, body, context, layers)


def status():
    with _lock:
        if not _active:
            return dict(phase="Idle")
        return dict(job=_active["job"], model=_active["model"], phase=_active["phase"],
                    device=_active["device"], seconds=int(time.monotonic() - _active["start"]))


def eject(job, *, comfy=False):
    with _lock:
        if not _active or job != _active["job"] or (comfy and _active["device"] != "Isolated TextGen"):
            raise ValueError("That native request has already ended.")
        process = _active["process"]
        if process.poll() is None:
            process.kill()
            _active["phase"] = "Ejecting"
    return status()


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


def _launch(path, body, context, layers):
    global _active
    with _lock:
        if _active:
            raise ValueError(f'{_active["model"]} is busy. Wait or use Force eject.')
        _free_vram_before_load()
        process = subprocess.Popen([sys.executable, "-u", str(Path(__file__).resolve())],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        _active = job = dict(job=uuid.uuid4().hex, model=path.name, phase="Loading",
            device="Isolated TextGen" if "comfy_root" in body else "CPU" if path.is_dir() or not layers else f"GPU layers {layers}",
            start=time.monotonic(), process=process)
    # A detached Windows worker cannot rely on inherited console handles.
    # Drain stderr concurrently so verbose native libraries cannot block inference.
    def log_errors():
        for line in process.stderr:
            print("[EnvyPrompt] " + line.decode("utf-8", "replace").rstrip(), file=sys.stderr)

    reader = threading.Thread(target=log_errors, daemon=True)
    reader.start()
    result = error = None
    try:
        try:
            with process.stdin:
                process.stdin.write(json.dumps([str(path), body, context, layers]).encode())
            for line in process.stdout:
                if not line.startswith(b"PE:"):
                    continue
                message = json.loads(line[3:])
                if "error" in message:
                    error = message["error"]
                    continue
                with _lock:
                    if job["phase"] != "Ejecting":
                        job["phase"] = message.get("phase", "Unloading")
                if "result" in message:
                    result = message["result"]
        except BrokenPipeError:
            pass
        code = process.wait()
        if job["phase"] == "Ejecting":
            raise ValueError("Native model ejected. Request cancelled.")
        if error:
            raise ValueError(error)
        if path.suffix.lower() == ".gguf" and _illegal_instruction(code):
            raise ValueError(_backend_error(job["phase"], path))
        if code or result is None:
            raise ValueError(f"Native worker exited ({code}). Check memory and the ComfyUI console.")
        return result
    finally:
        try:
            with process:
                if process.poll() is None:
                    process.kill()
                reader.join(timeout=1)
        finally:
            with _lock:
                _active = None


def _send(**message):
    _output.write(b"PE:" + json.dumps(message).encode() + b"\n")
    _output.flush()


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
    filename, body, context, layers = json.load(sys.stdin.buffer)
    path = Path(filename)
    _current_stage = "Preparing native backend"
    try:
        if os.name == "nt" and not path.is_dir():
            dll_handles = _windows_dll_paths()
        if "comfy_root" in body:
            result = _comfy_textgen(path, body)
        else:
            result = _hf(path, body, context) if path.is_dir() else _gguf(path, body, context, layers)
        _send(result=result)
    except Exception as exc:
        _send(error=_failure(_current_stage, path, exc))
        traceback.print_exc()
