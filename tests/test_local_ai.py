import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest import TestCase
from unittest.mock import patch

from test_node import package
from promptenvy.ai import local_ai


def setUpModule():
    from promptenvy.ai import model_info
    folder = TemporaryDirectory()
    unittest.addModuleCleanup(folder.cleanup)
    database = patch.object(model_info, "DATABASE", Path(folder.name, "models.sqlite3"))
    database.start()
    unittest.addModuleCleanup(database.stop)


class LocalAITests(TestCase):
    def test_system_prompt_replaces_entire_system_message(self):
        request = dict(action="rewrite", mode="Custom", side="positive", prompt="forest",
                       instructions="Add fog.", system_prompt="Use short visual phrases.")
        system, user = local_ai._build_messages(request, {})
        self.assertEqual(system, {"role": "system", "content": request["system_prompt"]})
        self.assertEqual(user["content"], "Add fog.\n\nforest")
        image_only = dict(request, prompt="", instructions="", images=["reference"])
        self.assertEqual(local_ai._build_messages(image_only, {})[1]["content"], "")
        request["system_prompt"] = ""
        self.assertTrue(local_ai._build_messages(request, {})[0]["content"].startswith(local_ai.AI_ROLE))

    def test_system_prompt_file_and_backup(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory

        with TemporaryDirectory() as folder:
            path = Path(folder) / "ai_system_prompt.txt"
            backup = path.with_suffix(".txt.bak")
            load = {"action": "load"}
            self.assertIsNone(local_ai.manage_system_prompt(path, load)["prompt"])
            self.assertFalse(path.exists())
            original = "First line\nKeep unicode: café"
            local_ai.manage_system_prompt(path, {"action": "save", "prompt": original})
            self.assertEqual(path.read_text(encoding="utf-8"), original)
            self.assertFalse(backup.exists())
            local_ai.manage_system_prompt(path, {"action": "save", "prompt": ""})
            self.assertEqual(local_ai.manage_system_prompt(path, load)["prompt"], "")
            self.assertEqual(backup.read_text(encoding="utf-8"), original)
            with self.assertRaises(ValueError):
                local_ai.manage_system_prompt(path, {"action": "save", "prompt": None})

    def test_loopback(self):
        calls = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                calls.append(self.path)
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"data":[{"id":"embed"},{"id":"chat"}]}')

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                calls.append((self.path, body))
                if self.path == "/v1/embeddings":
                    data = dict(data=[dict(index=i, embedding=v) for i, v in
                                      [(2, [0, 3]), (0, [2, 0]), (1, [1, 0])]])
                else:
                    data = dict(choices=[dict(message=dict(content="<think>skip</think>fog"))],
                                usage=dict(completion_tokens=6))
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps(data).encode())

        with HTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                for provider in local_ai.PORTS:
                    with patch.dict(os.environ, {f"PROMPTENVY_{provider.upper()}_PORT":str(server.server_port)}):
                        args = dict(provider=provider, prompt="sky", tags=["fog", "rain"])
                        result = local_ai.run(dict(args, action="rank", model="embed"))
                        self.assertEqual(result["scores"], [1.0, 0.0])
                        self.assertEqual(calls[-2], "/v1/models")
                        self.assertEqual(calls[-1][1]["input"], ["sky", "fog", "rain"])
                        result = local_ai.run(dict(args, action="expand", side="negative", model="chat"))
                        self.assertEqual((result["text"], result["tokens"]), ("fog", 6))
                        self.assertEqual(calls[-1][0], "/v1/chat/completions")
                        self.assertIn("negative", calls[-1][1]["messages"][0]["content"])
                        with self.assertRaises(ValueError):
                            local_ai.run(dict(args, action="expand", model="unknown"))
            finally:
                server.shutdown()
                thread.join()

    def test_invalid_inputs(self):
        with patch.object(local_ai, "_request") as fetch:
            for data in [None, {"provider":"http://example.org"}, {"provider":"ollama","action":"download"}]:
                with self.assertRaises(ValueError):
                    local_ai.run(data)
            fetch.assert_not_called()
        for values in [[], [0], [float("nan")], ["one"]]:
            with self.assertRaises(ValueError):
                local_ai._unit(values)

    def test_force_encoder_discovery(self):
        from types import SimpleNamespace
        cache = {"text_encoders": ["old"], "loras": ["keep"]}
        temporary = cache.copy()
        folders = SimpleNamespace(filename_list_cache=cache, cache_helper=SimpleNamespace(cache=temporary),
            get_filename_list=lambda key: temporary.get(key, cache.get(key, ["new"])))
        loader = SimpleNamespace(INPUT_TYPES=lambda: {"required":{"type":(["krea2"],)}})
        modules = {"folder_paths": folders, "nodes": SimpleNamespace(CLIPLoader=loader),
                   "comfy.sd": SimpleNamespace(CLIP=SimpleNamespace(generate=lambda: None))}
        with patch.dict("sys.modules", modules):
            request = dict(provider="comfy", action="models")
            self.assertEqual(local_ai.run(request)["models"], ["old"])
            self.assertEqual(local_ai.run(dict(request, refresh=True))["models"], ["new"])
            self.assertEqual(cache, {"loras":["keep"]})
            self.assertEqual(temporary, cache)

    def test_native_discovery(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from types import SimpleNamespace
        from promptenvy.ai import native_ai, native_models

        with TemporaryDirectory() as tmp:
            base = Path(tmp)
            root = base / "models"
            sub = root / "llm"
            sub.mkdir(parents=True)
            (sub / "chat.gguf").touch()
            (sub / "chat-00002-of-00002.gguf").touch()
            (sub / "mmproj.gguf").touch()
            extra = base / "extra"
            extra.mkdir()
            (extra / "BGE.GGUF").touch()
            hf = base / "registered"
            hf.mkdir()
            for filename in ("tokenizer.json", "config.json", "model.safetensors"):
                (hf / filename).touch()
            config = base / "ai_paths.txt"
            config.write_text(f"# extra\n{extra}\n{root}\n", encoding="utf8")
            folders = SimpleNamespace(models_dir=root, folder_names_and_paths={"llm":None},
                                      get_folder_paths=lambda key: [sub, hf])
            with patch.object(native_models, "EXTRA", config), patch.dict("sys.modules", folder_paths=folders):
                catalog = local_ai.run(dict(provider="native", action="models"))
                self.assertEqual(len(catalog["models"]), 3)
                entries = catalog["entries"]
                self.assertEqual({e["role"] for e in entries.values()}, {"Chat", "Embedding", "Unknown"})
                chat = next(k for k, e in entries.items() if e["role"] == "Chat")
                args = dict(provider="native", action="expand", prompt="sky", side="positive", model=chat)
                with patch.object(native_ai, "_launch", return_value={"choices":[{"message":{"content":"clouds"}}]}) as load:
                    self.assertEqual(local_ai.run(dict(args, context=4096, layers=12))["text"], "clouds")
                    self.assertEqual(load.call_args.args[2:], (4096, 12))
                    with self.assertRaises(ValueError):
                        local_ai.run(dict(args, model="/tmp/unknown.gguf"))
                    with self.assertRaises(ValueError):
                        local_ai.run(dict(args, context=-1))
                    load.assert_called_once()
                (sub / "chat.gguf").unlink()
                (sub / "replacement.gguf").touch()
                refreshed = local_ai.run(dict(provider="native", action="models", refresh=True))
                self.assertNotIn(chat, refreshed["models"])
                self.assertTrue(any("replacement.gguf" in e["label"] for e in refreshed["entries"].values()))

    def test_long_instructions_and_debug(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        instructions = "Keep line breaks.\n" * 300 + "End."
        with TemporaryDirectory() as folder:
            path = Path(folder) / "ai_presets.json"
            local_ai.manage_presets(path, dict(action="save", name="Long", instructions=instructions))
            saved = local_ai.manage_presets(path, dict(action="list"))["presets"][0]
            self.assertEqual(saved["instructions"], instructions)
        debug = {}
        with patch.object(local_ai, "_request", side_effect=[
            {"data":[{"id":"one"}]}, {"choices":[{"message":{"content":"mist"}}]}
        ]) as call:
            local_ai.run(dict(provider="ollama", action="rewrite", model="one", side="positive",
                              mode="Custom", instructions=instructions, prompt="fog"), debug=debug)
            self.assertEqual(debug["messages"], call.call_args.args[2]["messages"])
            self.assertIn(instructions, debug["messages"][1]["content"])

    def test_selection_rewrite(self):
        data = dict(provider="ollama", action="rewrite", model="one", side="positive",
                    mode="Custom", instructions="Make it crisp", prompt="fog @@PE0@@",
                    include_context=True, before="forest, ", after=", sunset")
        with patch.object(local_ai, "_request", side_effect=[
            {"data":[{"id":"one"}]}, {"choices":[{"message":{"content":"mist @@PE0@@"}}]}
        ]) as call:
            self.assertEqual(local_ai.run(data)["text"], "mist @@PE0@@")
            messages = call.call_args.args[2]["messages"]
            self.assertEqual(messages[1]["content"], "Editing instructions:\nMake it crisp\n\n"
                             "Before context:\nforest, \n\nAfter context:\n, sunset\n\nText to edit:\nfog @@PE0@@\n\n"
                             "Keep these markers in your answer: @@PE0@@")
            self.assertIn("fixed parts of the prompt: @@PE0@@.", messages[0]["content"])
        with patch.object(local_ai, "_request", return_value={"data":[{"id":"one"}]}):
            for invalid in (dict(mode="bad"), dict(before="x"*301), dict(instructions="")):
                with self.assertRaises(ValueError):
                    local_ai.run({**data, **invalid})

    def test_condense_rejects_longer_result(self):
        with patch.object(local_ai, "_request", side_effect=[
            {"data":[{"id":"one"}]}, {"choices":[{"message":{"content":"a very long story"}}]}
        ]):
            with self.assertRaisesRegex(ValueError, "did not shorten"):
                local_ai.run(dict(provider="ollama", action="rewrite", model="one", side="positive",
                                  mode="Condense", prompt="pine trees"))

    def test_eject_native_worker(self):
        from concurrent.futures import ThreadPoolExecutor
        from pathlib import Path
        from fake_backend import fake_llama
        import time
        from promptenvy.ai import native_ai

        with fake_llama("""
import time
class Llama:
    metadata = {}
    chat_format = ""
    def __init__(self, model_path, **kwargs):
        self.path = model_path
    def reset(self):
        pass
    def create_chat_completion(self, **kwargs):
        if self.path.endswith('slow.gguf'):
            time.sleep(15)
        return {"done": True}
    def close(self):
        pass
""") as tmp:
            body = dict(messages=[], max_tokens=32, temperature=0.4)
            with ThreadPoolExecutor(1) as pool:
                task = pool.submit(native_ai.infer, Path(tmp, "slow.gguf"), body, {})
                for _ in range(200):
                    state = local_ai.run(dict(provider="native", action="status"))
                    if state["phase"] == "Generating":
                        break
                    time.sleep(.02)
                self.assertEqual(state["phase"], "Generating")
                with self.assertRaises(ValueError):
                    native_ai.eject("stale")
                with self.assertRaisesRegex(ValueError, "busy"):
                    native_ai.infer(Path(tmp, "fast.gguf"), body, {})
                local_ai.run(dict(provider="native", action="eject", job=state["job"]))
                with self.assertRaisesRegex(ValueError, "ejected"):
                    task.result(timeout=3)
                self.assertEqual(native_ai.status()["phase"], "Idle")
                self.assertTrue(native_ai.infer(Path(tmp, "fast.gguf"), body, {})["done"])

    def test_worker_os_error_details(self):
        from pathlib import Path
        from fake_backend import fake_llama
        from contextlib import redirect_stderr
        from io import StringIO
        from promptenvy.ai import native_ai

        with fake_llama("""
class Llama:
    metadata = {}
    chat_format = ""
    def __init__(self, **kwargs):
        raise OSError("[WinError 126] missing CUDA DLL")
""") as tmp:
            log = StringIO()
            with redirect_stderr(log), self.assertRaisesRegex(
                    ValueError, "Loading GGUF .* Qwen.gguf .* OSError: .*WinError 126.*CUDA DLL"):
                native_ai.infer(Path(tmp, "Qwen.gguf"), {}, {})
            self.assertIn("Traceback", log.getvalue())
            self.assertEqual(native_ai.status()["phase"], "Idle")

    def test_windows_illegal_instruction(self):
        from pathlib import Path
        from promptenvy.ai import native_backend
        for code in (-1073741795, 0xc000001d):
            self.assertTrue(native_backend.illegal_instruction(code))
            error = OSError("Windows Error")
            error.winerror = code
            message = native_backend.failure("Loading GGUF", Path("Qwen.gguf"), error)
            self.assertIn("Illegal CPU instruction", message)
            self.assertIn("LM Studio", message)
        self.assertFalse(native_backend.illegal_instruction(0xc0000005))

    def test_isolated_backend(self):
        import subprocess
        import sys
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from promptenvy.ai import native_ai

        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            script = root / "native_ai.py"
            for name in ("native_ai.py", "ai/native_backend.py", "shared/user_files.py"):
                (root / name).parent.mkdir(exist_ok=True)
                (root / name).write_bytes((Path(native_ai.__file__).parents[1] / name).read_bytes())
            backend = root / "trusted backend"
            package_dir = backend / "llama_cpp"
            package_dir.mkdir(parents=True)
            (package_dir / "__init__.py").write_text("""
__version__ = "isolated"
def llama_backend_init(): pass
def llama_backend_free(): pass
def llama_supports_gpu_offload(): return False
""")
            config = root / "gguf_backend.txt"
            config.write_text(str(backend), encoding="utf-8-sig")
            command = [sys.executable, str(script), "--check-gguf"]
            self.assertIn("llama-cpp-python isolated", subprocess.check_output(command, text=True))
            setup = [sys.executable, str(script), "--set-vision-backend", str(backend)]
            vision_config = root / "user" / "gguf_vision_backend.txt"
            self.assertNotEqual(subprocess.run(setup, capture_output=True).returncode, 0)
            self.assertFalse(vision_config.exists())
            (package_dir / "llama_chat_format.py").write_text("class Qwen3VLChatHandler: pass")
            self.assertIn("Qwen3VLChatHandler", subprocess.check_output(setup, text=True))
            self.assertEqual(vision_config.read_text(), str(backend.resolve()))
            self.assertNotEqual(subprocess.run(setup + ["--gpu"], capture_output=True).returncode, 0)
            self.assertEqual(config.read_text(encoding="utf-8-sig"), str(backend))
            config.write_text("relative")
            result = subprocess.run(command, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("absolute folder", result.stderr)

    def test_gpu_backend_selection_and_probe_failure(self):
        from promptenvy.ai import native_backend
        from tempfile import TemporaryDirectory
        from pathlib import Path
        from types import SimpleNamespace
        import sys

        with TemporaryDirectory() as tmp, patch.object(native_backend, "ROOT", Path(tmp)):
            root = Path(tmp)
            for config, folder in [("gguf_backend", "cpu"), ("gguf_gpu_backend", "gpu")]:
                package = root / folder / "llama_cpp"
                package.mkdir(parents=True)
                (package / "__init__.py").touch()
                (root / (config + ".txt")).write_text(str(package.parent), encoding="utf-8")
            self.assertEqual(native_backend.backend_root(), root / "cpu")
            self.assertEqual(native_backend.backend_root(True), root / "gpu")
            # With only the GPU build installed, CPU mode uses it too.
            cpu = (root / "gguf_backend.txt").read_bytes()
            (root / "gguf_backend.txt").unlink()
            with patch("importlib.util.find_spec", return_value=None):
                self.assertEqual(native_backend.backend_root(), root / "gpu")
            with patch("importlib.util.find_spec", return_value=object()):
                self.assertIsNone(native_backend.backend_root())
            (root / "gguf_backend.txt").write_bytes(cpu)
            with patch.object(sys, "platform", "win32"), patch("tempfile.mkdtemp", return_value=tmp), \
                    patch("subprocess.run", return_value=SimpleNamespace(returncode=1)) as call:
                with self.assertRaisesRegex(SystemExit, "probe failed"):
                    native_backend._setup_cuda()
                self.assertTrue(any("diskcache" in str(part) for part in call.call_args_list[1].args[0]))
            self.assertEqual(native_backend.backend_root(True), root / "gpu")
            self.assertEqual(native_backend.backend_root(), root / "cpu")

    def test_zen_sampling(self):
        settings = dict(seed=0, do_sample=False, min_length=1, max_length=96, top_k=24,
                        temperature=0.8, top_p=0.9, min_p=0.07, repetition_penalty=1.2,
                        presence_penalty=-0.1)
        options = local_ai._sampling(dict(sampling=settings), "native")
        self.assertEqual(options["seed"], 0)
        self.assertEqual(options["temperature"], 0)
        self.assertEqual(options["max_tokens"], 96)
        self.assertEqual(options["top_k"], 24)
        self.assertNotIn("min_p", local_ai._sampling(dict(sampling=settings), "ollama"))
        for bad in (dict(top_k=True), dict(min_length=96), dict(max_length=5000),
                    dict(seed=-1), dict(top_p=float("nan")), dict(do_sample="true")):
            with self.assertRaises(ValueError):
                local_ai._sampling(dict(sampling={**settings, **bad}), "native")

    def test_thinking_formats(self):
        for message in (
            dict(content="<think>notes</think>forest"),
            dict(content="notes</think>forest"),
            dict(content="<thinking>notes</thinking>forest"),
            dict(reasoning_content="notes", content="forest"),
            dict(reasoning="notes", content="forest"),
            dict(thinking="notes", content="forest"),
        ):
            self.assertEqual(local_ai._split_reply(dict(message=message)), ("forest", "notes"))
        for content in ("<think>unfinished", "<think>notes</think>", None):
            with self.assertRaises(ValueError):
                local_ai._split_reply(dict(message=dict(content=content)))
        with self.assertRaises(ValueError):
            local_ai._split_reply(dict(message=dict(content="unfinished"), finish_reason="length"))

    def test_thinking_rewrite(self):
        with patch.object(local_ai, "_request", side_effect=[
            {"data":[{"id":"one"}]}, {"choices":[{"message":{"content":"<think>notes</think>mist"}}]}
        ]) as call:
            result = local_ai.run(dict(provider="ollama", action="rewrite", model="one",
                                       side="positive", mode="Rewrite", prompt="fog", thinking=True))
            self.assertEqual(result["text"], "mist")
            self.assertEqual(result["reasoning"], "notes")
            body = call.call_args.args[2]
            self.assertEqual(body["max_tokens"], 512 + 1536 + local_ai.THINKING_CLOSE)
            self.assertIn("/think", body["messages"][0]["content"])

    def test_seeded_alternatives_with_thinking(self):
        def request(seed):
            with patch.object(local_ai, "_request", side_effect=[
                {"data":[{"id":"one"}]}, {"choices":[{"message":{"content":"<think>notes</think>dawn"}}]}
            ]) as call:
                result = local_ai.run(dict(provider="ollama", action="rewrite", model="one",
                    side="positive", mode="Alternatives", independent=True, thinking=True,
                    prompt="sunrise", sampling=dict(seed=seed, variation=True)))
                body = call.call_args.args[2]
                self.assertEqual(result["text"], "dawn")
                self.assertEqual(body["seed"], seed)
                system = body["messages"][0]["content"]
                self.assertIn("exactly one", system)
                self.assertIn("/think", system)
                return system
        first = request(123)
        self.assertNotEqual(first, request(124))
        self.assertEqual(first, request(123))
        with self.assertRaises(local_ai.IncompleteReply):
            local_ai._split_reply(dict(message=dict(content="<think>unfinished")))

    def test_rewrite_omits_unselected_text_by_default(self):
        selected = "a cute puppy, running down a street"
        with patch.object(local_ai, "_request", side_effect=[
            {"data":[{"id":"one"}]}, {"choices":[{"message":{"content":"a puppy sprinting down a street"}}]}
        ]) as call:
            local_ai.run(dict(provider="ollama", action="rewrite", model="one", mode="Rewrite",
                              side="positive", prompt=selected, before="portrait, ", after=", with golden fur."))
            messages = call.call_args.args[2]["messages"]
            self.assertEqual(messages[1]["content"], "Text to edit:\n" + selected)
            self.assertNotIn("golden fur", str(messages))
