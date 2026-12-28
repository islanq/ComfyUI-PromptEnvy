"""On-demand inference from trusted model directories on the ComfyUI host. Models run in native_worker.py."""
from collections import deque
from contextlib import suppress
from contextvars import ContextVar
import json
from pathlib import Path
import subprocess
import sys
import threading
import time
import uuid

if not __package__:
    # The guide's setup commands name this file.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from native_backend import main
    main()
    sys.exit(0)

from .model_info import record, record_length, record_thinking
from .native_backend import backend_error, illegal_instruction
from .vision import gguf_info

_lock = threading.Lock()
_active = None
_kept = None
_finished = threading.Condition(_lock)
_cancelled = deque(maxlen=32)
_watching = ContextVar("promptenvy_watching", default=(None, None))


def watch(request, send):
    """Send this request's text as it is generated, and let cancel() stop it."""
    _watching.set((request, send))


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
        self.process = subprocess.Popen([sys.executable, "-u", str(Path(__file__).resolve().with_name("native_worker.py"))],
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


def _claim_worker(path, body, context, layers, request):
    """Make this request the active job, on the kept worker if it has the same model loaded. Call with the lock held.
    Returns the job and whether its worker is new."""
    global _active, _kept
    from .script_settings import keep_loaded

    key = _load_key(path, body, context, layers)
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
    _active = dict(job=uuid.uuid4().hex, model=path.name, phase="Loading",
        device="Isolated TextGen" if "comfy_root" in body else "CPU" if path.is_dir() or not layers else f"GPU layers {layers}",
        start=time.monotonic(), worker=worker, keep=keep_loaded(), request=request)
    return _active, fresh


def _follow(job, message, send):
    """Show the worker's progress and pass on the text so far."""
    with _lock:
        if "phase" in message and job["phase"] not in ("Stopping", "Ejecting"):
            job["phase"] = message["phase"]
    if "text" in message:
        send(message["text"])


def _check_outcome(job, path, last):
    """Raise what went wrong, going by the worker's last message."""
    if job["phase"] == "Ejecting":
        raise ValueError("Native model ejected. Request cancelled.")
    if last.get("error"):
        raise ValueError(last["error"])
    if last.get("stopped"):
        raise ValueError("Generation cancelled.")
    if last.get("result") is None:
        code = job["worker"].process.wait()
        if path.suffix.lower() == ".gguf" and illegal_instruction(code):
            raise ValueError(backend_error(job["phase"], path))
        raise ValueError(f"Native worker exited ({code}). Check memory and the ComfyUI console.")


def _launch(path, body, context, layers):
    """Run one request in the worker and return its result. The worker then stays loaded or stops."""
    global _active
    request, send = _watching.get()
    body = dict(body, stream=send is not None)
    with _lock:
        _finished.wait_for(lambda: not _active or _active["phase"] not in ("Stopping", "Ejecting"), timeout=5)
        job, fresh = _claim_worker(path, body, context, layers, request)
    worker, last, generating = job["worker"], {}, None
    try:
        for last in worker.ask([str(path), body, context, layers]):
            _follow(job, last, send)
            if last.get("phase") == "Generating":
                generating = generating or time.monotonic()
        _check_outcome(job, path, last)
        result = last["result"]
        if generating:
            _record_speed(path, body, layers, result, generating, generating - job["start"] if fresh else None)
        return result
    finally:
        with _lock:
            try:
                finished = last.get("stopped") or last.get("result") is not None
                if finished and job["phase"] != "Ejecting" and job["keep"] and not _workflow_active():
                    _keep(job, job["keep"])
                else:
                    worker.stop()
            finally:
                _active = None
                _finished.notify_all()
