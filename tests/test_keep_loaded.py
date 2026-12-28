"""A local model stays loaded between requests and leaves when asked, idle or a workflow needs the VRAM."""
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
import time
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from test_node import package
from fake_backend import fake_llama
from promptenvy.ai import native_ai
from promptenvy.shared import script_settings

BACKEND = """
import os, time
class Llama:
    metadata = {}
    chat_format = ""
    def __init__(self, **kwargs):
        pass
    def reset(self):
        pass
    def create_chat_completion(self, messages, **kwargs):
        if messages == ["fail"]:
            raise ValueError("bad request")
        if messages == ["slow"]:
            time.sleep(1)
        return self.words(messages) if kwargs.get("stream") else {"pid": os.getpid()}
    def words(self, messages):
        if messages == ["stuck"]:
            time.sleep(30)
        for word in ["red ", "fog ", str(os.getpid())]:
            time.sleep(.15)
            yield {"choices": [{"delta": {"content": word}, "finish_reason": None}]}
        while messages == ["endless"]:
            time.sleep(.02)
            yield {"choices": [{"delta": {"content": "."}, "finish_reason": None}]}
        yield {"choices": [{"delta": {}, "finish_reason": "stop"}]}
    def tokenize(self, text, **kwargs):
        return text.split()
"""


class KeepLoaded(TestCase):
    def setUp(self):
        backend = fake_llama(BACKEND)
        self.path = backend.__enter__() / "a.gguf"
        self.addCleanup(backend.__exit__, None, None, None)
        self.queue = Mock()
        self.queue.get_tasks_remaining.return_value = 0
        server = SimpleNamespace(PromptServer=SimpleNamespace(instance=SimpleNamespace(prompt_queue=self.queue)))
        modules = patch.dict("sys.modules", server=server)
        modules.start()
        self.addCleanup(modules.stop)

    def ask(self, message="hi", **options):
        return native_ai.infer(self.path, dict(messages=[message]), options)["pid"]

    def test_reuse_and_reload(self):
        first = self.ask()
        self.assertEqual(native_ai.status()["phase"], "Loaded")
        self.assertEqual(self.ask(), first)
        self.assertNotEqual(self.ask(context=4096), first)
        native_ai.eject(native_ai.status()["job"])
        self.assertEqual(native_ai.status(), {"phase": "Idle"})
        with self.assertRaisesRegex(ValueError, "already ended"):
            native_ai.eject("stale")

    def test_worker_that_died_is_replaced(self):
        first = self.ask()
        native_ai._kept["worker"].process.kill()
        native_ai._kept["worker"].process.wait()
        self.assertNotEqual(self.ask(), first)

    def test_failed_request_unloads(self):
        self.ask()
        with self.assertRaisesRegex(ValueError, "bad request"):
            self.ask("fail")
        self.assertEqual(native_ai.status()["phase"], "Idle")

    def test_gpu_plugin_loads_before_the_gpu_check(self):
        package = self.path.parent / "backend" / "llama_cpp"
        (package / "__init__.py").write_text(BACKEND + "gpu = []\ndef llama_supports_gpu_offload(): return bool(gpu)\n")
        (package / "_ggml.py").write_text("import llama_cpp\nggml_backend_load_all_from_path = llama_cpp.gpu.append\n")
        self.assertTrue(self.ask(layers=-1))

    def stream(self, message, request, seen):
        def run():
            native_ai.watch(request, seen.append)
            return native_ai.infer(self.path, dict(messages=[message]), {})
        return copy_context().run(run)

    def test_stream_and_cancel(self):
        seen = []
        reply = self.stream("hi", "one", seen)
        text = reply["choices"][0]["message"]["content"]
        self.assertEqual((reply["choices"][0]["finish_reason"], reply["usage"]["completion_tokens"]), ("stop", 3))
        self.assertEqual(seen[:2], ["red ", "red fog "])
        with ThreadPoolExecutor(1) as pool:
            for message, reloads in (("endless", False), ("stuck", True)):
                seen.clear()
                task = pool.submit(self.stream, message, message, seen)
                while native_ai.status()["phase"] != "Generating" or (message == "endless" and not seen):
                    time.sleep(.02)
                native_ai.cancel("someone else's")
                self.assertEqual(native_ai.status()["phase"], "Generating")
                start = time.monotonic()
                self.assertEqual(native_ai.cancel(message)["phase"], "Stopping")
                # A new request waits for the old one to stop.
                again = self.stream("hi", "after " + message, [])["choices"][0]["message"]["content"]
                self.assertLess(time.monotonic() - start, 5 if reloads else 1.5)
                self.assertEqual(again != text, reloads)
                with self.assertRaisesRegex(ValueError, "cancelled"):
                    task.result(timeout=5)
        native_ai.cancel("early")
        with self.assertRaisesRegex(ValueError, "cancelled"):
            self.stream("hi", "early", [])

    def test_idle_timeout(self):
        with patch.object(script_settings, "keep_loaded", return_value=0.3 / 60):
            self.ask()
            process = native_ai._kept["worker"].process
            process.wait(timeout=5)
        self.assertEqual(native_ai.status()["phase"], "Idle")
        with patch.object(script_settings, "keep_loaded", return_value=0):
            self.ask()
        self.assertEqual(native_ai.status()["phase"], "Idle")

    def test_workflow_gets_the_vram(self):
        self.ask()
        native_ai.release()
        self.assertEqual(native_ai.status()["phase"], "Idle")
        # A workflow queued while the model is answering frees it afterwards.
        with ThreadPoolExecutor(1) as pool:
            task = pool.submit(self.ask, "slow")
            while native_ai.status()["phase"] != "Generating":
                time.sleep(.02)
            native_ai.release()
            self.assertTrue(task.result(timeout=5))
        self.assertEqual(native_ai.status()["phase"], "Idle")
        self.queue.get_tasks_remaining.return_value = 1
        self.ask()
        self.assertEqual(native_ai.status()["phase"], "Idle")
