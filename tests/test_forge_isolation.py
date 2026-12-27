"""Transport and installer failure tests; no native llama/GPU is imported in this process."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

SOURCE = Path(__file__).resolve().parents[1] / "tools" / "qwen_forge_isolation"


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


client = module("forge_client_test", SOURCE / "client.py")
setup = module("forge_setup_test", SOURCE / "setup.py")


class ForgeTransportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = TemporaryDirectory()
        cls.root = Path(cls.temp.name)
        environment = cls.root / "runtime"
        embedded = Path(sys.executable).parent
        if list(embedded.glob("python*._pth")):
            # Embedded Python has no venv. Copy it, as the real private runtime is also embedded.
            environment.mkdir()
            for file in [embedded / "python.exe", *embedded.glob("*.dll"), *embedded.glob("*.pyd"), *embedded.glob("python*.zip")]:
                shutil.copy2(file, environment)
            stem = f"python{sys.version_info.major}{sys.version_info.minor}"
            (environment / f"{stem}._pth").write_text(f"{stem}.zip\n.\nLib/site-packages\n")
            cls.python = environment / "python.exe"
            site = environment / "Lib" / "site-packages"
        elif os.name == "nt":
            import venv
            venv.EnvBuilder(with_pip=False).create(environment)
            cls.python = environment / "Scripts" / "python.exe"
            site = environment / "Lib" / "site-packages"
        else:
            import venv
            venv.EnvBuilder(with_pip=False).create(environment)
            cls.python = environment / "bin" / "python"
            site = environment / "lib" / f"python{sys.version_info.major}.{sys.version_info.minor}" / "site-packages"
        fake = site / "llama_cpp"
        fake.mkdir(parents=True, exist_ok=True)
        (fake / "__init__.py").write_text(r'''
import os
import time
print("native startup noise")
os.write(1, b"native fd noise\n")
__version__ = "fake"
class Llama:
    def __init__(self, model_path, chat_handler=None):
        self.handler = chat_handler
        print("model load noise")
    def create_chat_completion(self, messages, seed=0):
        if messages[0]["content"] == "error": raise ValueError("fake failure")
        if messages[0]["content"] == "hang": time.sleep(10)
        return {"pid":os.getpid(), "messages":messages, "seed":seed,
                "handler":self.handler.kwargs if self.handler else None}
    def reset(self): print("reset noise")
    def close(self): print("close noise")
def llama_backend_init(): pass
def llama_backend_free(): pass
_plugins_loaded = False
def llama_supports_gpu_offload(): return _plugins_loaded
''', encoding="utf-8")
        (fake / "_ggml.py").write_text('''
import llama_cpp
import os
def ggml_backend_load_all_from_path(path):
    assert path.value.endswith(b"lib")
    print("dynamic CUDA plugin loaded")
    llama_cpp._plugins_loaded = not bool(os.environ.get("QWEN_TEST_NO_GPU"))
''', encoding="utf-8")
        (fake / "llama_chat_format.py").write_text('''
class Qwen3VLChatHandler:
    def __init__(self, clip_model_path): self.kwargs={"clip_model_path":clip_model_path}
    def close(self): pass
''', encoding="utf-8")
        shutil.copy2(SOURCE / "worker.py", cls.root / "worker.py")
        (cls.root / "config.json").write_text(json.dumps({"python":str(cls.python), "timeout":10}), encoding="utf-8")

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def test_chat_images_native_stdout_and_cleanup(self):
        before = sys.modules.get("llama_cpp")
        environment = os.environ.copy()
        with patch.object(client, "ROOT", self.root):
            handler = client.Qwen3VLChatHandler(clip_model_path="projector.gguf", unknown_argument=True)
            model = client.Llama(model_path="fake.gguf", chat_handler=handler, unknown_argument=True)
            process = model._process
            try:
                messages = [{"role":"user", "content":[{"type":"text", "text":"Hello café 雪 “snow”"},
                            {"type":"image_url", "image_url":{"url":"data:image/png;base64,abc"}}]}]
                reply = model.create_chat_completion(messages=messages, seed=123, unsupported_flag=True)
                self.assertNotEqual(reply["pid"], os.getpid())
                self.assertEqual(reply["messages"], messages)
                self.assertEqual(reply["seed"], 123)
                self.assertEqual(reply["handler"], {"clip_model_path":"projector.gguf"})
                model.reset()
                model.close()
                self.assertIsNotNone(process.poll())
                self.assertIn("native startup noise", model.log_path.read_text())
                self.assertIn("native fd noise", model.log_path.read_text())
            finally:
                model.close()
        self.assertIs(sys.modules.get("llama_cpp"), before)
        self.assertEqual(os.environ, environment)

    def test_errors_and_timeouts_stop_worker(self):
        with patch.object(client, "ROOT", self.root):
            for content, expected in [("error", "fake failure"), ("hang", "timed out")]:
                model = client.Llama(model_path="fake")
                process = model._process
                model._timeout = .15
                with self.assertRaisesRegex(RuntimeError, expected):
                    model.create_chat_completion(messages=[{"content":content}])
                self.assertIsNotNone(process.poll())
                self.assertIsNone(model._process)

    def test_probe_uses_private_worker_without_loading_a_model(self):
        import subprocess
        result = subprocess.run([str(self.python), "-I", str(self.root / "worker.py"), "--probe"],
                                capture_output=True, text=True, encoding="utf-8", timeout=10,
                                env=client.worker_environment(self.python.parent))
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads(result.stdout)
        self.assertTrue(report["gpu_offload"])
        self.assertIn("Qwen3VLChatHandler", report["vision_handlers"])
        self.assertNotIn("model load noise", result.stderr)
        self.assertIn("native fd noise", result.stderr)
        self.assertIn("dynamic CUDA plugin loaded", result.stderr)
        env = client.worker_environment(self.python.parent)
        env["QWEN_TEST_NO_GPU"] = "1"
        failed = subprocess.run([str(self.python), "-I", str(self.root / "worker.py"), "--probe"],
                                capture_output=True, text=True, encoding="utf-8", timeout=10, env=env)
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn("GPU/vision backend verification failed", json.loads(failed.stdout)["error"])

    def test_worker_environment_drops_parent_dll_and_python_overrides(self):
        with patch.dict(os.environ, {"PATH":"bad-cuda", "PYTHONPATH":"bad-python", "PYTHONHOME":"bad-home",
                                     "LLAMA_CPP_LIB":"wrong.dll", "CUDA_PATH":"bad-toolkit"}):
            env = client.worker_environment(self.root)
        self.assertNotIn("bad-cuda", env["PATH"])
        for key in ("PYTHONPATH", "PYTHONHOME", "LLAMA_CPP_LIB", "CUDA_PATH"):
            self.assertNotIn(key, env)


class ForgeSetupTests(unittest.TestCase):
    def test_source_patch_is_targeted_and_compiles(self):
        source = ('# café\nfrom llama_cpp import Llama\n'
                  'def load():\n    from llama_cpp.llama_chat_format import (\n'
                  '        Qwen3VLChatHandler, Qwen25VLChatHandler as Legacy\n    )\n'
                  '    return "unchanged"\n')
        result = setup.patched_source(source)
        self.assertIn("from _qwen_forge_isolated.client import Llama", result)
        self.assertIn("Qwen25VLChatHandler as Legacy", result)
        self.assertIn('return "unchanged"', result)
        compile(result, "test", "exec")
        with self.assertRaisesRegex(ValueError, "Unsupported"):
            setup.patched_source("from llama_cpp import unknown_api")

    def test_probe_failure_never_patches_forge_and_success_can_restore(self):
        with TemporaryDirectory() as directory:
            forge = Path(directory)
            source = b"from llama_cpp import Llama\n# keep exact original bytes\r\n"
            for name in setup.SOURCE_FILES:
                (forge / name).write_bytes(source)
            def fetch(url, destination, expected):
                if destination.name == "python.zip":
                    with ZipFile(destination, "w") as archive:
                        archive.writestr("python.exe", b"fake")
                else:
                    destination.write_bytes(b"fake")
            with patch.object(setup, "fetch", side_effect=fetch), patch.object(setup.subprocess, "run") as run:
                with patch.object(setup, "check", side_effect=RuntimeError("native init failed")):
                    with self.assertRaisesRegex(RuntimeError, "native init failed"):
                        setup.install(forge)
                for name in setup.SOURCE_FILES:
                    self.assertEqual((forge / name).read_bytes(), source)
                self.assertFalse((forge / setup.PACKAGE / "manifest.json").exists())
                runtime = next((forge / setup.PACKAGE / "environments").iterdir())
                package = runtime / "Lib" / "site-packages" / "llama_cpp"
                package.mkdir(exist_ok=True)
                (package / "__init__.py").write_text("", encoding="utf-8")
                calls_before = run.call_count
                with patch.object(setup, "check", return_value={}), patch.object(setup, "fetch") as download:
                    setup.install(forge, resume=True)
                    download.assert_not_called()
                    # Only freeze runs when resuming; no pip install or bootstrap.
                    self.assertEqual(run.call_count, calls_before + 1)
                    self.assertIn("freeze", run.call_args.args[0])
                active = json.loads((forge / setup.PACKAGE / "config.json").read_text())
                self.assertEqual(active["python"], str(runtime / "python.exe"))
                for call in run.call_args_list:
                    self.assertTrue(Path(call.args[0][0]).is_relative_to(forge))
                self.assertTrue((forge / setup.PACKAGE / "manifest.json").is_file())
                changed = forge / setup.SOURCE_FILES[0]
                patched = changed.read_bytes()
                changed.write_bytes(patched + b"# newer edit\n")
                with self.assertRaisesRegex(ValueError, "newer edits"):
                    setup.restore(forge)
                changed.write_bytes(patched)
                setup.restore(forge)
                for name in setup.SOURCE_FILES:
                    self.assertEqual((forge / name).read_bytes(), source)
