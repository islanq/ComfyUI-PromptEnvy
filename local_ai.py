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


class IncompleteReply(ValueError):
    """The model replied but this candidate cannot be applied."""


def run(data):
    if not isinstance(data, dict) or data.get("provider") not in (*PORTS, "native"):
        raise ValueError("Select a local provider.")
    provider = data["provider"]
    action = data.get("action")
    if provider == "native" and action in ("status", "eject"):
        from .native_ai import status, eject
        return status() if action == "status" else eject(data.get("job"))
    if action not in ("models", "rank", "expand", "rewrite"):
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
                if "messages" in body:
                    body["enable_thinking"] = data.get("thinking") is True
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
        payload = dict(prompt=prompt, optional_tags=tags)
        if action == "rewrite":
            modes = {
                "Rewrite": "Improve clarity while preserving meaning.",
                "Expand": "Add concrete visual details.",
                "Condense": "Use fewer words while preserving key details.",
                "Alternatives": "Give three distinct replacements, one per line without numbering.",
                "Custom": "Follow the editing request in the instructions field.",
            }
            mode = data.get("mode")
            if data.get("independent") is True:
                modes["Alternatives"] = "Give exactly one distinct rephrasing with the same meaning."
            custom = data.get("instructions", "")
            if mode not in modes or not isinstance(custom, str) or len(custom) > 500 or (
                    mode == "Custom" and not custom.strip()):
                raise ValueError("Choose a rewrite mode and enter up to 500 custom characters.")
            payload = dict(selection=prompt, instructions=custom if mode == "Custom" else "")
            for key in ("before", "after"):
                value = data.get(key, "")
                if not isinstance(value, str) or len(value) > 300:
                    raise ValueError("Invalid selection context.")
                if data.get("include_context") is True:
                    payload[key] = value[-240:] if key == "before" else value[:240]
            instruction = (
                f"Edit only the selection in a {side} image prompt. "
                f"{modes[mode]} Copy every @@PE0@@ style placeholder exactly once in order per replacement. "
                "Return only replacement text, without commentary, surrounding context or new prompt syntax."
            )
            if "before" in payload:
                instruction += " Use before and after for context only. Never copy them into the answer."
        sampling = _sampling(data, provider)
        if (action == "rewrite" and data.get("sampling", {}).get("variation") is True
                and "seed" in sampling and sampling["temperature"] > 0):
            # Vary wording without passing the numeric seed into the generated prompt.
            styles = ("vary the opening words", "use precise synonyms", "vary the sentence rhythm",
                      "use a different grammatical structure", "favor direct phrasing",
                      "reorder equivalent descriptors", "use natural phrasing", "vary the main verb")
            instruction += (" When consistent with the requested edit, " +
                            styles[sampling["seed"] % len(styles)] + ". Keep the same facts and format.")
        thinking = data.get("thinking") is True
        if thinking:
            instruction += " /think"
        elif action == "rewrite":
            instruction += " /no_think"
        if thinking:
            sampling["max_tokens"] += 1536
            if provider == "native":
                context = data.get("context", 2048)
                if type(context) is not int or not 512 <= context <= 32768:
                    raise ValueError("Invalid native context.")
                data = dict(data, context=max(context, sampling["max_tokens"] + 2048))
        result = complete("chat/completions", dict(model=model, stream=False,
            **sampling, messages=[
                dict(role="system", content=instruction),
                dict(role="user", content=json.dumps(payload, ensure_ascii=False))]))
        text, reasoning = _split_reply(result["choices"][0])
        if action == "rewrite" and mode == "Condense" and len(text) >= len(prompt.strip()):
            raise IncompleteReply("The model did not shorten the selection. Try again or choose another model.")
        return dict(text=text, reasoning=reasoning, seconds=round(time.monotonic() - start, 2),
                    tokens=(result.get("usage") or {}).get("completion_tokens"))
    except (TypeError, KeyError, AttributeError, IndexError) as exc:
        raise ValueError("Unexpected local model response. Check the model type.") from exc


def _sampling(data, provider):
    values = data.get("sampling", {})
    limits = {
        "seed": (0, 2147483647, int), "max_length": (1, 4096, int),
        "min_length": (0, 4095, int), "temperature": (0, 2, float),
        "top_k": (1, 1000, int), "top_p": (0.001, 1, float), "min_p": (0, 1, float),
        "repetition_penalty": (0.1, 3, float), "presence_penalty": (-2, 2, float),
    }
    if not isinstance(values, dict) or type(values.get("do_sample", True)) is not bool:
        raise ValueError("Invalid sampling settings.")
    for key, (low, high, kind) in limits.items():
        value = values.get(key, low)
        if type(value) not in (int, kind) or not low <= value <= high:
            raise ValueError(f"Invalid {key}. Expected {low} to {high}.")
    maximum = values.get("max_length", 512)
    if values.get("min_length", 0) >= maximum:
        raise ValueError("Minimum length must be below maximum length.")
    options = dict(max_tokens=maximum, temperature=values.get("temperature", 0.4)
                   if values.get("do_sample", True) else 0)
    for key in ("seed", "top_p", "presence_penalty"):
        if key in values:
            options[key] = values[key]
    if provider == "native":
        for key in ("min_length", "top_k", "min_p", "repetition_penalty"):
            if key in values:
                options[key] = values[key]
    return options

def _split_reply(choice):
    message = choice["message"]
    text = message.get("content") or ""
    if not isinstance(text, str):
        raise ValueError("Expected a text response.")
    parts = []
    for key in ("reasoning_content", "reasoning", "thinking"):
        value = message.get(key)
        if isinstance(value, str) and value.strip():
            parts.append(value.strip())
            break
    # Some chat templates supply the opening tag in the assistant prefix.
    pattern = r"<(/?)(?:think|thinking)\s*>"
    tags = list(re.finditer(pattern, text, re.I))
    inside = bool(tags and tags[0][1])
    answer, start = [], 0
    for tag in tags:
        if bool(tag[1]) != inside:
            raise IncompleteReply("Malformed thinking tags. Try generating again.")
        (parts if inside else answer).append(text[start:tag.start()].strip())
        inside = not inside
        start = tag.end()
    answer.append(text[start:].strip())
    final = "\n".join(filter(None, answer))
    if inside or not final or choice.get("finish_reason") == "length":
        raise IncompleteReply("No complete final answer. Enable Thinking in Zen or increase Max length and context.")
    return final, "\n\n".join(dict.fromkeys(filter(None, parts)))
