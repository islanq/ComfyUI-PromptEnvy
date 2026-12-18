"""Explicit OpenAI-compatible requests to inference servers on the ComfyUI host."""
from http.client import HTTPConnection, HTTPException
import json
import math
import os
import re
import time

PORTS = {"ollama": 11434, "lmstudio": 1234, "llamacpp": 8080}
LIMIT = 16 * 1024 * 1024


def _request(provider, endpoint, body=None):
    default = PORTS[provider]
    port = int(os.getenv(f"PROMPTENVY_{provider.upper()}_PORT", default))
    if not 1 <= port <= 65535:
        raise ValueError("Invalid local inference port.")
    conn = HTTPConnection("127.0.0.1", port, timeout=120 if body else 5)
    try:
        conn.request("POST" if body else "GET", "/v1/" + endpoint,
                     json.dumps(body) if body else None, {"Content-Type": "application/json"})
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError(f"Local server returned HTTP {response.status}. Check the model and endpoint.")
        raw = response.read(LIMIT + 1)
        if len(raw) > LIMIT:
            raise ValueError("Local model response too large.")
        return json.loads(raw)
    except (HTTPException, OSError, json.JSONDecodeError, UnicodeError) as exc:
        raise ValueError(f"Check the local inference server on port {port}.") from exc
    finally:
        conn.close()


def _unit(values):
    if not isinstance(values, list) or not values or len(values) > 32768 or any(
            type(v) not in (int, float) or not -1e30 < v < 1e30 for v in values):
        raise ValueError("Invalid embedding vector.")
    length = math.hypot(*values)
    if not length:
        raise ValueError("Empty embedding vector.")
    return [v / length for v in values]


def run(data):
    if not isinstance(data, dict) or data.get("provider") not in (*PORTS, "native"):
        raise ValueError("Select a local provider.")
    provider = data["provider"]
    action = data.get("action")
    if action not in ("models", "rank", "expand"):
        raise ValueError("Unknown local AI action.")
    try:
        if provider == "native":
            import folder_paths
            from .native_ai import discover, infer
            catalog, paths = discover(folder_paths)
            if action == "models":
                return catalog
            models = catalog["models"]
        else:
            models = sorted({m["id"] for m in _request(provider, "models")["data"]
                             if isinstance(m["id"], str) and 0 < len(m["id"]) <= 512})
            if action == "models":
                return dict(models=models)

        def complete(endpoint, body):
            if provider == "native":
                return infer(paths[body["model"]], body, data)
            return _request(provider, endpoint, body)

        model, prompt = data.get("model"), data.get("prompt")
        tags = data.get("tags", [])
        if model not in models:
            raise ValueError("Model unavailable. Discover models again.")
        if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 8192:
            raise ValueError("Enter a prompt of up to 8192 characters.")
        if not isinstance(tags, list) or len(tags) > 32 or any(
                not isinstance(t, str) or not 0 < len(t) <= 128 for t in tags):
            raise ValueError("Invalid suggestion list.")
        start = time.monotonic()
        if action == "rank":
            if not tags:
                raise ValueError("Add candidate tags before ranking.")
            rows = complete("embeddings", dict(model=model, input=[prompt, *tags],
                                                          encoding_format="float"))["data"]
            rows = sorted(rows, key=lambda r: r["index"])
            if [r["index"] for r in rows] != list(range(len(tags) + 1)):
                raise ValueError("Missing embedding results.")
            query, *vectors = [_unit(r["embedding"]) for r in rows]
            if any(len(v) != len(query) for v in vectors):
                raise ValueError("Embedding sizes differ.")
            scores = [round(sum(a*b for a, b in zip(query, v)), 4) for v in vectors]
            return dict(scores=scores, dimensions=len(query))
        side = data.get("side")
        if side not in ("positive", "negative"):
            raise ValueError("Choose a prompt side.")
        instruction = (f"Expand the {side} image prompt. Preserve intent and all existing prompt syntax. "
                       "Use relevant optional tags only. Return only the revised prompt, without commentary.")
        result = complete("chat/completions", dict(model=model, stream=False,
            temperature=0.4, max_tokens=512, messages=[
                dict(role="system", content=instruction),
                dict(role="user", content=json.dumps(dict(prompt=prompt, optional_tags=tags), ensure_ascii=False))]))
        choice = result["choices"][0]
        text = choice["message"]["content"]
        if not isinstance(text, str) or choice.get("finish_reason") == "length":
            raise ValueError("Incomplete result. Try a shorter prompt or a non-thinking model.")
        text = re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()
        if not text or "<think>" in text:
            raise ValueError("No complete prompt returned.")
        return dict(text=text, seconds=round(time.monotonic() - start, 2),
                    tokens=(result.get("usage") or {}).get("completion_tokens"))
    except (TypeError, KeyError, AttributeError, IndexError) as exc:
        raise ValueError("Unexpected local model response. Check the model type.") from exc
