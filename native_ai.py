"""On-demand inference from trusted model directories on the ComfyUI host."""
from contextlib import closing
import gc
import hashlib
import importlib.util
import os
from pathlib import Path
import re
import threading

EXTRA = Path(__file__).with_name("ai_paths.txt")
_busy = threading.Lock()


def discover(folders):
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
                          not re.search(r"mmproj|-(?!00001)\d{5}-of-\d{5}\.gguf$", f, re.I)]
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
                paths[key] = path
                entries[key] = dict(label=f"{role} · {label} · {root}", role=role,
                                    backend="llama_cpp" if gguf else "transformers")
        if errors:
            reports.append(f"Unreadable directories · {len(errors)}")
    missing = [name for name in ("llama_cpp", "transformers") if importlib.util.find_spec(name) is None]
    return dict(models=sorted(entries, key=lambda k: entries[k]["label"].lower()),
                entries=entries, roots=reports, missing=missing), paths


def _gguf(path, body, context, layers):
    import llama_cpp
    if layers and not llama_cpp.llama_supports_gpu_offload():
        raise ValueError("This llama-cpp-python build is CPU only. Set GPU layers to 0.")
    embedding = "input" in body
    with closing(llama_cpp.Llama(model_path=str(path), n_ctx=context, n_gpu_layers=layers,
                         embedding=embedding, verbose=False)) as model:
        if embedding:
            result = model.create_embedding(input=body["input"])
            for row in result["data"]:
                vector = row["embedding"]
                if vector and isinstance(vector[0], list):
                    # Some GGUF backends expose one vector per token.
                    row["embedding"] = [sum(col) / len(vector) for col in zip(*vector)]
            return result
        return model.create_chat_completion(messages=body["messages"], max_tokens=body["max_tokens"],
                                            temperature=body["temperature"])


def _hf(path, body, context):
    import torch
    from transformers import AutoModel, AutoModelForCausalLM, AutoTokenizer
    options = dict(local_files_only=True, trust_remote_code=False)
    tokenizer = AutoTokenizer.from_pretrained(str(path), **options)
    embedding = "input" in body
    loader = AutoModel if embedding else AutoModelForCausalLM
    model = loader.from_pretrained(str(path), use_safetensors=True, torch_dtype="auto", **options).eval().cpu()
    limit = min(context, getattr(model.config, "max_position_embeddings", context))
    with torch.inference_mode():
        if embedding:
            rows = []
            for index, text in enumerate(body["input"]):
                tokens = tokenizer(text, return_tensors="pt", truncation=True, max_length=limit)
                vector = model(**tokens).last_hidden_state[0].float().mean(dim=0)
                rows.append(dict(index=index, embedding=vector.tolist()))
            return dict(data=rows)
        text = tokenizer.apply_chat_template(body["messages"], tokenize=False, add_generation_prompt=True)
        tokens = tokenizer(text, return_tensors="pt", add_special_tokens=False)
        length = tokens.input_ids.shape[1]
        budget = min(body["max_tokens"], limit - length)
        if budget <= 0:
            raise ValueError("Prompt exceeds context. Shorten it or increase context.")
        generated = model.generate(**tokens, max_new_tokens=budget, do_sample=True,
                                   temperature=body["temperature"])[0, length:]
        content = tokenizer.decode(generated, skip_special_tokens=True)
        return dict(choices=[dict(message=dict(content=content),
                                  finish_reason="length" if len(generated) == budget else "stop")],
                    usage=dict(completion_tokens=len(generated)))


def infer(path, body, options):
    context, layers = options.get("context", 2048), options.get("layers", 0)
    if (type(context) is not int or not 512 <= context <= 32768 or
            type(layers) is not int or not -1 <= layers <= 256):
        raise ValueError("Use 512–32768 context tokens and -1 to 256 GPU layers.")
    if not _busy.acquire(blocking=False):
        raise ValueError("Another native model is running. Try again shortly.")
    try:
        if path.is_dir():
            return _hf(path, body, context)
        return _gguf(path, body, context, layers)
    except ImportError as exc:
        raise ValueError("Install or update " + ("transformers" if path.is_dir() else "llama-cpp-python") +
                         " in ComfyUI's Python environment.") from exc
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"Model failed ({type(exc).__name__}). Check architecture, memory and model role.") from exc
    finally:
        gc.collect()
        _busy.release()
