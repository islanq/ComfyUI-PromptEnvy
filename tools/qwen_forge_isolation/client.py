"""Forge-side stdlib proxy. Never imports llama_cpp or edits Python/DLL search paths."""
import atexit
import json
import os
from pathlib import Path
import queue
import subprocess
import sys
import threading
import time
import weakref

ROOT = Path(__file__).parent
_MODELS = weakref.WeakSet()


def worker_environment(runtime):
    keep = {"SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA",
            "CUDA_VISIBLE_DEVICES", "NVIDIA_VISIBLE_DEVICES"}
    env = {key: value for key, value in os.environ.items() if key.upper() in keep}
    system = Path(env.get("SYSTEMROOT", "C:/Windows"))
    env["PATH"] = os.pathsep.join(map(str, [runtime, system / "System32", system]))
    env["PIP_CONFIG_FILE"] = os.devnull
    return env


class _Handler:
    def __init__(self, **kwargs):
        self.kwargs = kwargs

    def close(self):
        pass


class Qwen3VLChatHandler(_Handler):
    pass


class Qwen25VLChatHandler(_Handler):
    pass


class Qwen35ChatHandler(_Handler):
    pass


class Llama:
    """The constructor/chat/reset/close surface used by Forge's GGUF nodes."""
    def __init__(self, **kwargs):
        self._process = None
        self._log = None
        self._lock = threading.Lock()
        self._replies = queue.Queue()
        config = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
        executable = Path(config["python"])
        if not executable.is_file():
            raise RuntimeError("Qwen Forge isolated Python is missing. Run the isolation setup again.")
        self._timeout = float(config.get("timeout", 900))
        logs = ROOT / "logs"
        logs.mkdir(exist_ok=True)
        self.log_path = logs / f"worker-{time.time_ns()}.log"
        self._log = self.log_path.open("ab", buffering=0)
        try:
            self._process = subprocess.Popen(
                # -I ignores PYTHONUTF8, and Windows would garble accents without UTF-8 mode.
                [str(executable), "-I", "-X", "utf8", "-u", str(ROOT / "worker.py")],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self._log,
                text=True, encoding="utf-8", cwd=str(executable.parent),
                env=worker_environment(executable.parent),
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            replies, process = self._replies, self._process
            def read_replies():
                try:
                    for line in process.stdout:
                        replies.put(json.loads(line))
                except Exception as exc:
                    replies.put({"error": f"Worker protocol failed: {exc}"})
                finally:
                    replies.put({"error": "The isolated native worker exited"})
            threading.Thread(target=read_replies, daemon=True).start()
            handler = kwargs.pop("chat_handler", None)
            specification = None
            if handler is not None:
                if not isinstance(handler, _Handler):
                    raise TypeError("An isolated Qwen chat handler is required")
                specification = {"name": type(handler).__name__, "kwargs": handler.kwargs}
            self._call("load", kwargs=kwargs, handler=specification)
            _MODELS.add(self)
        except BaseException:
            self.close()
            raise

    def _call(self, operation, **payload):
        with self._lock:
            try:
                if self._process is None or self._process.poll() is not None:
                    raise RuntimeError("The isolated worker is no longer running")
                self._process.stdin.write(json.dumps({"op": operation, **payload}, ensure_ascii=False) + "\n")
                self._process.stdin.flush()
                deadline = time.monotonic() + self._timeout
                while True:
                    management = sys.modules.get("comfy.model_management")
                    if management and hasattr(management, "throw_exception_if_processing_interrupted"):
                        management.throw_exception_if_processing_interrupted()
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        raise TimeoutError("Isolated Qwen inference timed out")
                    try:
                        reply = self._replies.get(timeout=min(.25, remaining))
                        break
                    except queue.Empty:
                        continue
                if reply.get("error"):
                    raise RuntimeError(reply["error"])
                return reply["result"]
            except BaseException as exc:
                self.close()
                if isinstance(exc, Exception):
                    raise RuntimeError(f"{exc}\nIsolated Qwen log: {self.log_path}") from exc
                raise

    def create_chat_completion(self, **kwargs):
        if kwargs.get("stream"):
            raise ValueError("Forge isolation supports non-streaming completions")
        return self._call("chat", kwargs=kwargs)

    def reset(self):
        return self._call("reset")

    def close(self):
        process, self._process = self._process, None
        if process is not None:
            try:
                process.stdin.close()
                process.wait(timeout=2)
            except (OSError, subprocess.TimeoutExpired):
                process.kill()
                process.wait(timeout=5)
            finally:
                process.stdout.close()
        if self._log is not None:
            self._log.close()
            self._log = None
        _MODELS.discard(self)

    def __del__(self):
        try:
            self.close()
        except Exception:
            pass


def _shutdown():
    for model in list(_MODELS):
        model.close()


atexit.register(_shutdown)
