"""Explicit OpenAI-compatible requests to inference servers on the ComfyUI host."""
from http.client import HTTPConnection, HTTPException
import json
import math
import os
import re
import time
import threading

from ..shared.user_files import replace_file, write_config

PORTS = {"ollama": 11434, "lmstudio": 1234, "llamacpp": 8080}
# These run model files on this computer. The others are servers on it.
FILE_PROVIDERS = ("native", "comfy")
LIMIT = 16 * 1024 * 1024

MAX_PROMPT_LENGTH = 8192
MAX_CONTEXT_LENGTH = 240
# Tokens a model may spend thinking before it has to answer.
THINKING_EFFORTS = {"light": ("Light", 512), "medium": ("Medium", 1536), "heavy": ("Heavy", 4096), "cram": ("Cram session", 12288)}
# Room for the sentence that ends thinking early.
THINKING_CLOSE = 64

AI_ROLE = "You are an expert image generation prompt editor."
AI_INSTRUCTIONS = {
    "Rewrite": "Rewrite using different wording and sentence structure while preserving visual meaning.",
    "Expand": "Add relevant, concrete visual details.",
    "Condense": "Use fewer words while preserving key details.",
    "Alternatives": "Give three distinct replacements, one per line without numbering.",
    "Custom": "Follow the supplied editing instructions.",
}
AI_INDEPENDENT_ALTERNATIVE = "Give exactly one distinct rephrasing with the same meaning."
AI_CONSTRAINTS = {
    "selection": "Edit only the supplied selection.",
    "syntax": "Preserve existing prompt syntax. Do not introduce new prompt syntax.",
    "placeholders": "These markers stand for fixed parts of the prompt: {}. Copy every marker into each replacement exactly once, in this order.",
    "context": "Use surrounding text for context only. Never copy it into the answer.",
    "output": "Return only replacement text, without commentary.",
    "no_echo": "Do not simply repeat the original or change only punctuation or capitalization.",
    "tags": "Use relevant optional tags only.",
    "meaning": "Preserve the original visual intent.",
}
AI_WORDING_VARIATIONS = (
    "vary the opening words", "use precise synonyms", "vary the sentence rhythm",
    "use a different grammatical structure", "favor direct phrasing",
    "reorder equivalent descriptors", "use natural phrasing", "vary the main verb",
)
AI_THINKING_DIRECTIVES = {True: "/think", False: "/no_think"}
SAMPLING_COMMON = ("seed", "top_p", "presence_penalty")
SAMPLING_NATIVE = ("min_length", "top_k", "min_p", "repetition_penalty")
DEFAULT_MAX_TOKENS = 512
DEFAULT_TEMPERATURE = 0.4
SAMPLING_LIMITS = {
    "seed": (0, 2147483647, int), "max_length": (1, 4096, int),
    "min_length": (0, 4095, int), "temperature": (0, 2, float),
    "top_k": (1, 1000, int), "top_p": (0.001, 1, float), "min_p": (0, 1, float),
    "repetition_penalty": (0.1, 3, float), "presence_penalty": (-2, 2, float),
}




def _request(provider, endpoint, body=None):
    default = PORTS[provider]
    port = int(os.getenv(f"PROMPTENVY_{provider.upper()}_PORT", default))
    if not 1 <= port <= 65535:
        raise ValueError("Invalid local inference port.")
    conn = HTTPConnection("127.0.0.1", port, timeout=120 if body else 5)
    try:
        conn.request("POST" if body else "GET", "/v1/" + endpoint,
                     json.dumps(body) if body else None, {"Content-Type": "application/json", "Cache-Control": "no-cache"})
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



def _rewrite_request(data, role):
    """Directions for the system message, and sections of the user message, for rewriting a selection."""
    mode = data.get("mode")
    custom = data.get("instructions", "")
    if mode not in AI_INSTRUCTIONS or not isinstance(custom, str) or (
            mode == "Custom" and not custom.strip() and not role):
        raise ValueError("Choose a rewrite mode and enter instructions for Custom mode.")
    instruction = AI_INDEPENDENT_ALTERNATIVE if (
        mode == "Alternatives" and data.get("independent") is True) else AI_INSTRUCTIONS[mode]
    parts, sections = [AI_CONSTRAINTS["selection"], instruction], []
    if mode in ("Rewrite", "Alternatives"):
        parts.append(AI_CONSTRAINTS["no_echo"])
    if role and mode != "Custom":
        sections.append(instruction)
    if mode == "Custom" and custom.strip():
        sections.append(custom if role else f"Editing instructions:\n{custom}")
    for key in ("before", "after"):
        value = data.get(key, "")
        if not isinstance(value, str) or len(value) > 300:
            raise ValueError("Invalid selection context.")
        if data.get("include_context") is True and value:
            context = value[-MAX_CONTEXT_LENGTH:] if key == "before" else value[:MAX_CONTEXT_LENGTH]
            sections.append(f"{key.capitalize()} context:\n{context}")
    if data.get("include_context") is True:
        parts.append(AI_CONSTRAINTS["context"])
    return parts, sections


def _build_messages(data, sampling):
    """The system and user messages for a request. A custom system prompt replaces all built-in directions, so the
    user message then carries the task."""
    action, side, prompt = data["action"], data["side"], data["prompt"]
    role = data.get("system_prompt", "")
    if not isinstance(role, str):
        raise ValueError("System prompt must be text.")
    role = role.strip()
    parts = [f"You are editing a {side} image prompt."]
    sections = []
    if "images" in data:
        parts.append("Use the attached reference images as visual evidence in the order supplied.")
    if action == "rewrite":
        directions, sections = _rewrite_request(data, role)
        parts.extend(directions)
    else:
        parts.extend([AI_INSTRUCTIONS["Expand"], AI_CONSTRAINTS["tags"]])
    parts.extend([AI_CONSTRAINTS["meaning"], AI_CONSTRAINTS["syntax"]])
    if (action == "rewrite" and data.get("sampling", {}).get("variation") is True
            and "seed" in sampling and sampling["temperature"] > 0):
        style = AI_WORDING_VARIATIONS[sampling["seed"] % len(AI_WORDING_VARIATIONS)]
        parts.append(f"When consistent with the requested edit, {style}. Keep the same facts and format.")
    parts.append(AI_CONSTRAINTS["output"])
    thinking = data.get("thinking") is True
    if thinking or action == "rewrite":
        parts.append(AI_THINKING_DIRECTIVES[thinking])
    markers = " ".join(re.findall(r"@@PE\d+@@", prompt))
    if markers:
        parts.append(AI_CONSTRAINTS["placeholders"].format(markers))
    if prompt or not role:
        sections.append(prompt if role else f"Text to edit:\n{prompt}")
    if action == "expand" and data.get("tags"):
        sections.append("Optional tags:\n" + ", ".join(data["tags"]))
    # Models often drop markers when adding detail unless they read this last.
    if markers:
        sections.append(f"Keep these markers in your answer: {markers}")
    system = role or "\n".join([AI_ROLE, *parts])
    return [dict(role="system", content=system),
            dict(role="user", content="\n\n".join(sections))]


def _normalize_text(text):
    return " ".join(re.findall(r"\w+", text.casefold()))


def _validate_reply(data, text):
    if data["action"] != "rewrite":
        return
    mode, prompt = data.get("mode"), data["prompt"].strip()
    if mode == "Condense" and len(text) >= len(prompt):
        raise IncompleteReply("The model did not shorten the selection. Try again or choose another model.")
    if mode in ("Rewrite", "Alternatives"):
        candidates = text.splitlines() if mode == "Alternatives" and not data.get("independent") else [text]
        if any(_normalize_text(candidate) == _normalize_text(prompt) for candidate in candidates if candidate.strip()):
            raise IncompleteReply("The model repeated the original text without meaningful changes.")


DETAILS = ("models", "lookup", "lock", "delete", "ding", "keep")
# The same request for every model, long enough to compare writing speed.
SPEED_TEST = dict(action="rewrite", mode="Custom", side="positive", prompt="a cabin in snow at dawn, soft light", runs=1, thinking=False,
                  instructions="Write a long, detailed story of at least 400 words about this scene.",
                  sampling=dict(max_length=128, do_sample=False), speed_test=True)


def _details(data, paths, abilities, folders, projectors=()):
    """Describe every model, or act on one that is in the current list."""
    from . import model_info
    action = data["action"]
    if action == "models":
        return model_info.describe(paths, {key: abilities(path) for key, path in paths.items()})
    path = paths.get(data.get("model"))
    if path is None:
        raise ValueError("Model unavailable. Rescan models.")
    if action == "lock":
        return model_info.lock(path, data.get("locked"))
    if action == "ding":
        return model_info.ding(path, data)
    if action == "keep":
        return model_info.keep(path, data.get("settings"))
    if action == "delete":
        roots = [folders.models_dir, *(p for key in folders.folder_names_and_paths for p in folders.get_folder_paths(key))]
        return model_info.delete(path, [p for p in (*paths.values(), *projectors) if p != path], roots)
    return model_info.lookup(path, abilities(path))


def _zen_settings(data):
    """The settings that may affect how well a model follows instructions, or None for requests outside Zen."""
    template = data.get("template")
    if not isinstance(template, str):
        return None
    on = lambda value: "On" if value else "Off"
    values = data.get("sampling") or {}
    settings = {"Instructions": template[:120], "System prompt": on((data.get("system_prompt") or "").strip()), "Thinking": THINKING_EFFORTS[data.get("effort", "medium")][0] if data.get("thinking") is True else "Off",
                "Temperature": f"{values.get('temperature', DEFAULT_TEMPERATURE):g}" if values.get("do_sample", True) else "No sampling",
                "Images": on("images" in data)}
    if data["provider"] == "comfy":
        settings.update({"Encoder type": data["encoder_type"], "Chat template": on(data.get("use_default_template", True) is True)})
    return settings


def _counted(path, data, result, count=1):
    """Count Zen's usable replies by their settings."""
    settings = _zen_settings(data)
    if settings and count:
        from .model_info import count_replies
        count_replies(path, settings, count)
        result["settings"] = settings
    return result


def _count_try(path, data, texts):
    """Count one Zen generation, flagging replies that went wrong. Includes finished replies that can't be used."""
    settings = _zen_settings(data)
    if settings and texts:
        from .model_info import record_try, reply_flag
        original = _normalize_text(data["prompt"])
        record_try(path, settings, ["Unchanged" if _normalize_text(text) == original else reply_flag(text) for text in texts])


def _control_worker(data):
    """Cancel a request, or read or stop the worker that runs models from files on this computer."""
    from . import native_ai
    action, comfy = data["action"], data["provider"] == "comfy"
    if action == "cancel":
        if not isinstance(data.get("request"), str):
            raise ValueError("Choose a request to cancel.")
        return native_ai.cancel(data["request"])
    if action == "eject":
        return native_ai.eject(data.get("job"), comfy=True) if comfy else native_ai.eject(data.get("job"))
    worker = native_ai.status()
    # Both providers share the worker, so ComfyUI encoders only report their own work.
    return dict(phase="Idle") if comfy and worker.get("device") != "Isolated TextGen" else worker


class _Job:
    """One request to a model, with what its steps share: the model's file, its settings and the debug record."""

    def __init__(self, data, debug, test):
        self.data = data
        self.debug = debug
        self.test = test
        self.provider = data["provider"]
        self.vision = None
        self.start = time.monotonic()

    @property
    def model(self):
        return self.data.get("model")

    @property
    def thinking(self):
        return self.data.get("thinking") is True

    def find_models(self):
        """List the provider's models. Servers list only names, so their models have no paths."""
        self.paths = {}
        if self.provider == "comfy":
            from .comfy_ai import discover
            self.catalog = discover(refresh=self.data["action"] == "models" and self.data.get("refresh") is True)
            self.paths = self.catalog.get("paths", {})
        elif self.provider == "native":
            import folder_paths
            from .native_models import discover
            self.projectors = {}
            self.catalog, self.paths = discover(folder_paths, self.projectors)
        else:
            self.catalog = dict(models=sorted({m["id"] for m in _request(self.provider, "models")["data"]
                                               if isinstance(m["id"], str) and 0 < len(m["id"]) <= 512}))

    def details(self):
        """Describe every model, or act on one of them."""
        everything = self.data["action"] == "models"
        if self.provider not in FILE_PROVIDERS:
            if not everything:
                raise ValueError("This works only with files on this computer.")
            from .model_info import FAMILIES, family
            return dict(models=self.catalog["models"], details={
                name: dict(family=(label := family(name)), note=FAMILIES.get(label, ("", ""))[1])
                for name in self.catalog["models"]})
        import folder_paths
        if self.provider == "comfy":
            from pathlib import Path
            from .vision import encoder_abilities
            paths = {name: Path(path) for name, path in self.paths.items() if path}
            details = _details(self.data, paths, encoder_abilities, folder_paths)
            return dict(self.catalog, details=details) if everything else details
        from .vision import abilities
        details = _details(self.data, self.paths, lambda path: abilities(path, self.projectors), folder_paths,
                           self.projectors.values())
        if not everything:
            return details
        for key, entry in self.catalog["entries"].items():
            entry.update(details[key])
        return self.catalog

    def complete(self, endpoint, body):
        """Send a request to a local server, or run it with a GGUF file."""
        if self.debug is not None:
            self.debug.update(provider=self.provider, model=body["model"], seed=body.get("seed"),
                              messages=body.get("messages"), inputs=body.get("input"))
        if self.provider != "native":
            return _request(self.provider, endpoint, body)
        if "messages" in body:
            body.update(enable_thinking=self.thinking, thinking_budget=self.data.get("thinking_budget"),
                        thinking_level=self.data.get("thinking_level"))
        if self.vision:
            body["vision"] = self.vision
            if self.debug is not None:
                self.debug.update(images=self.vision["sizes"], handler=self.vision["handler"],
                                  projector=self.vision["projector"])
        from .native_ai import infer
        return infer(self.paths[body["model"]], body, self.data)

    def score(self):
        """Score saved prompt test replies with an embedding model."""
        if self.provider != "native":
            raise ValueError("Prompt tests work only with files on this computer.")
        from .prompt_tests import score

        def embed(texts):
            return [_unit(r["embedding"]) for r in self.complete("embeddings", dict(model=self.model, input=texts))["data"]]
        return score(self.data.get("ids"), self.paths[self.model], embed)

    def prepare(self):
        """Check the images, prompt and tags, and set how long the model may think."""
        data = self.data
        prompt, tags = data.get("prompt"), data.get("tags", [])
        own_system_prompt = isinstance(data.get("system_prompt"), str) and bool(data["system_prompt"].strip())
        if "images" in data:
            if self.provider == "native":
                from .vision import prepare
                self.vision = prepare(data, self.paths[self.model], self.projectors)
            if prompt == "" and not own_system_prompt:
                prompt = "Create an image prompt from the attached reference images."
        # Images with the user's own system prompt are enough to work from.
        allow_empty = own_system_prompt and "images" in data and data["action"] == "rewrite"
        if not isinstance(prompt, str) or len(prompt) > MAX_PROMPT_LENGTH or (not prompt.strip() and not allow_empty):
            raise ValueError("Enter a prompt of up to 8192 characters.")
        if not isinstance(tags, list) or len(tags) > 32 or any(
                not isinstance(t, str) or not 0 < len(t) <= 128 for t in tags):
            raise ValueError("Invalid suggestion list.")
        # Preparing images is not part of the time a reply takes.
        self.start = time.monotonic()
        if data.get("effort", "medium") not in THINKING_EFFORTS:
            raise ValueError("Choose a thinking level.")
        level, budget = THINKING_EFFORTS[data.get("effort", "medium")] if self.thinking else ("", 0)
        self.data = dict(data, prompt=prompt, thinking_level=level, thinking_budget=budget)

    def rank(self):
        """Compare each tag with the prompt by the angle between their embeddings."""
        tags = self.data.get("tags", [])
        if not tags:
            raise ValueError("Add candidate tags before ranking.")
        rows = self.complete("embeddings", dict(model=self.model, input=[self.data["prompt"], *tags],
                                                encoding_format="float"))["data"]
        rows = sorted(rows, key=lambda r: r["index"])
        if [r["index"] for r in rows] != list(range(len(tags) + 1)):
            raise ValueError("Missing embedding results.")
        query, *vectors = [_unit(r["embedding"]) for r in rows]
        if any(len(v) != len(query) for v in vectors):
            raise ValueError("Embedding sizes differ.")
        scores = [round(sum(a*b for a, b in zip(query, v)), 4) for v in vectors]
        return dict(scores=scores, dimensions=len(query))

    def write(self):
        """Expand or rewrite the prompt."""
        if self.data.get("side") not in ("positive", "negative"):
            raise ValueError("Choose a prompt side.")
        count = self.data.get("runs", 1)
        if type(count) is not int or not 1 <= count <= 8:
            raise ValueError("Choose 1–8 runs.")
        return self.write_with_encoder(count) if self.provider == "comfy" else self.write_with_chat(count)

    def write_with_encoder(self, count):
        """Write with a text encoder through ComfyUI's own text generation."""
        from . import comfy_ai
        data, debug = self.data, self.debug
        options = comfy_ai.sampling(data)
        if data["thinking_budget"]:
            options["max_length"] += data["thinking_budget"] + THINKING_CLOSE
        # Without sampling the temperature has no effect, so the messages treat it as zero.
        wording = dict(options, temperature=options["temperature"] if options["do_sample"] else 0)
        messages = _build_messages(data, wording)
        if debug is not None:
            debug.update(provider=self.provider, model=self.model, seed=options.get("seed"),
                         messages=messages, template=data.get("use_default_template", True) is True)
        if data.get("encoder_type") not in self.catalog["encoder_types"]:
            raise ValueError("Choose an installed encoder type.")
        if count > 1:
            runs = self.batch(wording, count)
            results = comfy_ai.infer(data, messages, options, debug=debug, runs=runs)
            return self.replies(runs, results, lambda result: (result["text"], result["reasoning"]))
        text, reasoning = comfy_ai.infer(data, messages, options, debug=debug)
        if "speed_test" in data:
            return self.speeds()
        return self.finish(text, reasoning)

    def write_with_chat(self, count):
        """Write with a GGUF file or a local server, which share one chat format."""
        sampling = _sampling(self.data, self.provider)
        messages = _build_messages(self.data, sampling)
        if self.thinking:
            sampling["max_tokens"] += self.data["thinking_budget"] + THINKING_CLOSE
            if self.provider == "native":
                context = self.data.get("context", 2048)
                if type(context) is not int or not 512 <= context <= 32768:
                    raise ValueError("Invalid native context.")
                # Leave room for the prompt beside the thinking and the answer.
                self.data = dict(self.data, context=max(context, sampling["max_tokens"] + 2048))
        body = dict(model=self.model, stream=False, **sampling, messages=messages)

        def split(result):
            return _split_reply(result["choices"][0], thinking=self.thinking)
        # Servers get one request per run from the browser instead.
        if count > 1 and self.provider == "native":
            body["runs"] = self.batch(sampling, count)
            return self.replies(body["runs"], self.complete("chat/completions", body)["results"], split)
        if "speed_test" in self.data:
            self.complete("chat/completions", dict(body, speed_test=True))
            return self.speeds()
        result = self.complete("chat/completions", body)
        if self.debug is not None and self.vision and result.get("vision_info"):
            self.debug.update(result["vision_info"])
        text, reasoning = split(result)
        return self.finish(text, reasoning, (result.get("usage") or {}).get("completion_tokens"))

    def batch(self, sampling, count):
        """Seeds and messages for several runs. The seed also varies the wording of the instructions."""
        seeds = [(sampling.get("seed", 0) + i) % 2147483648 for i in range(count)]
        return [dict(seed=seed, messages=_build_messages(self.data, dict(sampling, seed=seed))) for seed in seeds]

    def replies(self, runs, results, split):
        """Check each reply of a batch. One that can't be used carries its error, so the others still count."""
        rows, texts = [], []
        for item, result in zip(runs, results):
            row = {"seed": item["seed"]}
            if self.debug is not None:
                row["debug"] = dict(self.debug, **item)
            try:
                text, reasoning = split(result)
                texts.append(text)
                _validate_reply(self.data, text)
                row.update(text=text, reasoning=reasoning)
            except ValueError as error:
                row.update(error=str(error))
            rows.append(row)
        _count_try(self.paths.get(self.model), self.data, texts)
        return _counted(self.paths.get(self.model), self.data, dict(results=rows), sum("text" in row for row in rows))

    def speeds(self):
        from .model_info import speeds
        return dict(speeds=speeds(self.paths[self.model]))

    def seconds(self):
        return round(time.monotonic() - self.start, 2)

    def finish(self, text, reasoning, tokens=None):
        """Check a single reply and record it for its prompt test or the model's statistics."""
        if self.provider in FILE_PROVIDERS and not self.test:
            _count_try(self.paths.get(self.model), self.data, [text])
        _validate_reply(self.data, text)
        reply = dict(text=text, reasoning=reasoning, seconds=self.seconds(), tokens=tokens)
        if self.test:
            return self.save(reply)
        return _counted(self.paths.get(self.model), self.data, reply) if self.provider in FILE_PROVIDERS else reply

    def save(self, reply):
        from .prompt_tests import save
        return save(self.paths[self.model], self.test, self.data, reply)


def run(data, *, debug=None):
    """Answer one Local AI request. A debug dictionary is filled with what the model received."""
    if not isinstance(data, dict) or data.get("provider") not in (*PORTS, *FILE_PROVIDERS):
        raise ValueError("Select a local provider.")
    provider, action = data["provider"], data.get("action")
    if "images" in data and (provider not in FILE_PROVIDERS or action != "rewrite"):
        raise ValueError("Reference images require a local GGUF or ComfyUI vision encoder.")
    if provider in FILE_PROVIDERS and action in ("cancel", "status", "eject"):
        return _control_worker(data)
    if action == "tests":
        from .prompt_tests import manage
        return manage(data)
    # Prompt tests and speed tests are rewrites with settings of their own.
    test = None
    if action == "evaluate":
        if provider not in FILE_PROVIDERS:
            raise ValueError("Prompt tests work only with files on this computer.")
        from .prompt_tests import request
        test, data = data, request(data)
    elif action == "speed":
        if provider not in FILE_PROVIDERS:
            raise ValueError("Speed tests work only with files on this computer.")
        data = dict({k: data[k] for k in ("provider", "model", "layers", "encoder_type", "request") if k in data}, **SPEED_TEST)
    elif action not in (*DETAILS, "rank", "score", "expand", "rewrite"):
        raise ValueError("Unknown local AI action.")
    action = data["action"]
    job = _Job(data, debug, test)
    try:
        job.find_models()
        if action in DETAILS:
            return job.details()
        if provider == "comfy" and action in ("rank", "score"):
            raise ValueError("ComfyUI text generation does not support ranking.")
        if job.model not in job.catalog["models"]:
            raise ValueError("Model unavailable. Discover models again.")
        if action == "score":
            return job.score()
        job.prepare()
        return job.rank() if action == "rank" else job.write()
    except IncompleteReply:
        if not test:
            raise
        # An unfinished reply is a result too. Leaving it out would raise the model's average.
        return job.save(dict(text="", seconds=job.seconds()))
    except (TypeError, KeyError, AttributeError, IndexError) as exc:
        raise ValueError("Unexpected local model response. Check the model type.") from exc


def _sampling(data, provider):
    values = data.get("sampling", {})
    if not isinstance(values, dict) or type(values.get("do_sample", True)) is not bool:
        raise ValueError("Invalid sampling settings.")
    for key, (low, high, kind) in SAMPLING_LIMITS.items():
        value = values.get(key, low)
        if type(value) not in (int, kind) or not low <= value <= high:
            raise ValueError(f"Invalid {key}. Expected {low} to {high}.")
    maximum = values.get("max_length", DEFAULT_MAX_TOKENS)
    if values.get("min_length", 0) >= maximum:
        raise ValueError("Minimum length must be below maximum length.")
    options = dict(max_tokens=maximum, temperature=values.get("temperature", DEFAULT_TEMPERATURE)
                   if values.get("do_sample", True) else 0)
    for key in SAMPLING_COMMON:
        if key in values:
            options[key] = values[key]
    if provider == "native":
        for key in SAMPLING_NATIVE:
            if key in values:
                options[key] = values[key]
    return options

def _split_reply(choice, thinking=True):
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
            if tag[1] and not inside:
                answer.append(text[start:tag.start()].strip())
                start = tag.end()
                continue
            if not thinking and inside and not tag[1] and not text[start:tag.start()].strip():
                start = tag.end()
                continue
            raise IncompleteReply("Malformed thinking tags. Try generating again.")
        (parts if inside else answer).append(text[start:tag.start()].strip())
        inside = not inside
        start = tag.end()
    answer.append(text[start:].strip())
    final = "\n".join(filter(None, answer))
    if inside or choice.get("finish_reason") == "length":
        raise IncompleteReply("The reply was cut off. Increase Max length" + (" or turn Thinking off." if thinking or inside else "."))
    if not final:
        raise IncompleteReply("The model returned an empty reply. Try again or choose another model.")
    return final, "\n\n".join(dict.fromkeys(filter(None, parts)))


_preset_lock = threading.Lock()


def manage_system_prompt(path, data):
    """Read or save Zen's system prompt in the active ComfyUI profile."""
    if not isinstance(data, dict):
        raise ValueError("Invalid system prompt request.")
    if data.get("action") == "load":
        if path.is_symlink():
            raise ValueError("System prompt file cannot be a symlink.")
        try:
            return {"prompt": path.read_bytes().decode("utf-8")}
        except FileNotFoundError:
            return {"prompt": None}
    if data.get("action") != "save" or not isinstance(data.get("prompt"), str):
        raise ValueError("System prompt must be text.")
    prompt = data["prompt"]
    write_config(path, prompt.encode("utf-8"))
    return {"prompt": prompt}


def _preset(name, instructions):
    if not isinstance(name, str) or not name.strip() or len(name) > 100:
        raise ValueError("Enter a preset name of up to 100 characters.")
    if not isinstance(instructions, str) or not instructions.strip():
        raise ValueError("Enter instructions.")
    return dict(name=name.strip(), instructions=instructions.strip())


def _migrate_presets(presets, legacy):
    """Add instructions that older versions kept in the browser. Each is named after how it begins."""
    for value in legacy:
        if not isinstance(value, str) or not value.strip():
            continue
        if any(p["instructions"] == value.strip() for p in presets):
            continue
        base = value.strip()[:85]
        name, index = base, 2
        while any(p["name"] == name for p in presets):
            name = f"{base} ({index})"
            index += 1
        presets.append(_preset(name, value))


def _change_presets(presets, action, data):
    """Save a new preset, or update or delete the one called old_name."""
    name = data.get("name")
    old = data.get("old_name", name)
    index = next((i for i, p in enumerate(presets) if p["name"] == old), None)
    if action == "delete":
        if index is None:
            raise ValueError("Preset no longer exists.")
        presets.pop(index)
        return
    entry = _preset(name, data.get("instructions"))
    if any(p["name"] == entry["name"] and (action == "save" or i != index)
           for i, p in enumerate(presets)):
        raise ValueError("Preset name already exists. Use Update.")
    if action == "save":
        presets.append(entry)
    elif index is None:
        raise ValueError("Select a preset to update.")
    else:
        presets[index] = entry


def merge_presets(path, incoming):
    """Add presets from a backup. Returns the names kept because a different local one has the same name."""
    incoming = [_preset(item["name"], item["instructions"]) for item in incoming]
    with _preset_lock:
        store = json.loads(path.read_text(encoding="utf-8")) if path.exists() else dict(version=1, presets=[])
        local = {p["name"]: p["instructions"] for p in store["presets"]}
        added = [p for p in incoming if p["name"] not in local]
        if len(local) + len(added) > 1000:
            raise ValueError("Maximum 1000 presets.")
        if added:
            store["presets"] += added
            replace_file(path, json.dumps(store, ensure_ascii=False, indent=2).encode("utf-8"))
    return [p["name"] for p in incoming if local.get(p["name"], p["instructions"]) != p["instructions"]]


def manage_presets(path, data):
    """Manage named instructions in the current ComfyUI user profile."""
    if not isinstance(data, dict):
        raise ValueError("Invalid preset request.")
    action = data.get("action")
    if action not in ("list", "save", "update", "delete", "migrate"):
        raise ValueError("Unknown preset action.")
    with _preset_lock:
        store = json.loads(path.read_text(encoding="utf-8")) if path.exists() else dict(version=1, presets=[])
        presets = store["presets"]
        if action == "list":
            return store
        if action == "migrate":
            legacy = data.get("presets")
            if not isinstance(legacy, list) or len(legacy) > 1000:
                raise ValueError("Invalid legacy presets.")
            if not store.get("legacy_migrated"):
                _migrate_presets(presets, legacy)
                store["legacy_migrated"] = True
        else:
            _change_presets(presets, action, data)
        if len(presets) > 1000:
            raise ValueError("Maximum 1000 presets.")
        replace_file(path, json.dumps(store, ensure_ascii=False, indent=2).encode("utf-8"))
        return store
