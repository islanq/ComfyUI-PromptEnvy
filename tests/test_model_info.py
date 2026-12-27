"""Model details, speed averages and hash-verified Hugging Face matches, without network access."""
import hashlib
import json
from pathlib import Path
import struct
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

from test_node import package
from promptenvy import local_ai, model_info, native_ai

ABILITIES = dict(writes=True, vision="")


class ModelInfo(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        database = patch.object(model_info, "DATABASE", self.root / "user" / "models.sqlite3")
        database.start()
        self.addCleanup(database.stop)
        self.path = self.root / "Wizard-Vicuna-13B-Uncensored.Q5_K_M.gguf"
        text = lambda value: struct.pack("<Q", len(value)) + value.encode()
        self.path.write_bytes(b"GGUF" + struct.pack("<IQQ", 3, 0, 2) + text("general.architecture") + struct.pack("<I", 8) + text("llama") +
                              text("llama.context_length") + struct.pack("<II", 4, 40960))

    def describe(self):
        return model_info.describe({"a": self.path}, {"a": ABILITIES})["a"]

    def test_families(self):
        for name, family in (("qwen35-9b-heretic.gguf", "Qwen3.5"), ("qwen3vl_4b_bf16.safetensors", "Qwen3-VL"), ("qwen_3_8b", "Qwen3"),
                             ("qwen_2.5_vl_7b", "Qwen2.5-VL"), ("Meta-Llama-3.1-8B", "Llama"), ("wizardlm-1.0-uncensored-llama2-13b", "Wizard & Vicuna"),
                             ("umt5-xxl", "T5 & CLIP"), ("mystery", "Other")):
            self.assertEqual(model_info.family(name), family)

    def test_facts(self):
        info = self.describe()
        self.assertEqual((info["family"], info["parameters"], info["quant"], info["context"]), ("Wizard & Vicuna", "13B", "Q5_K_M", 40960))
        self.assertEqual(info["strengths"], ["Fewer refusals", "Long text", "Quick drafts"])
        self.assertEqual((info["speeds"], info["card"]), ([], None))

    def test_template_abilities(self):
        folder = self.root / "model"
        folder.mkdir()
        for template, expected in (("{% if tools %}{% if enable_thinking %}<think>", ("switch", True)), ("<think>", ("always", False)), ("{{ messages }}", ("", False))):
            (folder / "chat_template.jinja").write_text(template)
            model_info._facts.cache_clear()
            info = model_info.describe({"a": folder}, {"a": ABILITIES})["a"]
            self.assertEqual((info["thinking"], info["tools"]), expected)

    def test_speeds(self):
        body = dict(messages=[])
        with patch.object(native_ai.time, "monotonic", return_value=14):
            native_ai._record_speed(self.path, body, -1, dict(usage=dict(completion_tokens=40)), 10, 6)
            native_ai._record_speed(self.path, body, -1, dict(results=[dict(usage=dict(completion_tokens=30))] * 2), 12, None)
            native_ai._record_speed(self.path, dict(body, vision={}, images=["x"], enable_thinking=True), 0, {}, 11, None)
        text, images = self.describe()["speeds"]
        self.assertEqual(text.pop("recent"), [dict(seconds=4, rate=10, load=6), dict(seconds=1, rate=30, load=None)])
        self.assertEqual(text, dict(kind="Text", device="GPU", runs=3, seconds=2, rate=16.7, load=6, loads=1))
        images.pop("recent")
        self.assertEqual(images, dict(kind="Images with Thinking", device="CPU", runs=1, seconds=3, rate=None, load=None, loads=0))
        for _ in range(35):
            native_ai._record_speed(self.path, dict(body, speed_test=True), -1, dict(seconds=2, usage=dict(completion_tokens=100)), 0, None)
        test = self.describe()["speeds"][0]
        self.assertEqual((test["kind"], test["runs"], test["rate"], len(test["recent"])), ("Speed test", 35, 50, 30))

    def test_speed_test_is_the_same_for_every_model(self):
        from promptenvy import comfy_ai
        catalog = dict(models=["a"], paths={"a": str(self.path)}, encoder_types=["krea2"])
        with patch.object(comfy_ai, "discover", return_value=catalog), patch.object(comfy_ai, "infer", return_value=("x", "")) as infer:
            result = local_ai.run(dict(provider="comfy", action="speed", model="a", encoder_type="krea2", prompt="mine", thinking=True))
        self.assertEqual(result, dict(speeds=[]))
        data, _, options = infer.call_args.args
        self.assertEqual((data["prompt"], data["thinking"], data["speed_test"], options["max_length"]), (local_ai.SPEED_TEST["prompt"], False, True, 128))
        with self.assertRaisesRegex(ValueError, "this computer"):
            local_ai.run(dict(provider="ollama", action="speed", model="a"))
        calls = []
        result = native_ai._measure(dict(max_tokens=128), lambda body: calls.append(body["max_tokens"]) or {})
        self.assertEqual((calls, set(result)), ([8, 128], {"seconds"}))

    def test_delete(self):
        parts = [self.root / f"big-0000{n}-of-00002.gguf" for n in (1, 2)]
        for part in parts:
            part.write_bytes(b"GGUF")
        folder = self.root / "folder"
        (folder / "inner").mkdir(parents=True)
        with patch.object(model_info, "_recycle") as recycle, patch.object(native_ai, "let_go") as let_go:
            model_info.lock(self.path, True)
            self.assertTrue(self.describe()["locked"])
            with self.assertRaisesRegex(ValueError, "locked"):
                model_info.delete(self.path, [], [])
            for others, roots in (([folder / "inner" / "a.gguf"], []), ([], [folder])):
                with self.assertRaisesRegex(ValueError, "other models"):
                    model_info.delete(folder, others, roots)
            let_go.side_effect = ValueError("in use")
            with self.assertRaisesRegex(ValueError, "in use"):
                model_info.delete(folder, [], [])
            recycle.assert_not_called()
            let_go.side_effect = None
            model_info.lock(self.path, False)
            model_info.record(self.path, "Text", "GPU", 1, 1, 1, None)
            self.assertTrue(model_info.delete(self.path, [], [self.root])["deleted"])
            recycle.assert_called_once_with([self.path])
            self.assertEqual(self.describe()["speeds"], [])
            model_info.delete(parts[0], [], [self.root])
            self.assertEqual(sorted(recycle.call_args.args[0]), parts)
            recycle.side_effect = OSError
            with self.assertRaisesRegex(ValueError, "Could not delete"):
                model_info.delete(self.path, [], [])

    def test_lookup_needs_the_same_hash(self):
        digest = hashlib.sha256(self.path.read_bytes()).hexdigest()
        served = {"right/model": digest, "wrong/model": "0" * 64}

        def fetch(url, limit=0):
            url = url.removeprefix(model_info.HUB)
            if "search=" in url:
                return json.dumps([dict(id=repo, siblings=[]) for repo in ("wrong/model", "right/model")]).encode()
            if url.startswith("api/search"):
                return b'{"hits": []}'
            if url == "maker/original/raw/main/README.md":
                return b"---\nlicense: x\n---\n# Title\n\n| a | b |\n\nA **careful** storyteller that keeps its descriptions grounded, warm and [vivid](http://x)."
            if url.startswith("api/models/") and (repo := url[11:].split("?")[0]) in served:
                return json.dumps(dict(id=repo, siblings=[dict(rfilename="a.gguf", lfs=dict(sha256=served[repo]))], downloads=5,
                                       cardData=dict(base_model="maker/original", license="mit"),
                                       tags=["base_model:quantized:maker/original", "roleplay"])).encode()
            raise ValueError("No public match found")

        with patch.object(model_info, "_fetch", side_effect=fetch) as call:
            card = model_info.lookup(self.path, ABILITIES)["card"]
            self.assertEqual((card["repo"], card["base"], card["license"]), ("right/model", "maker/original", "mit"))
            self.assertEqual(card["text"], "A careful storyteller that keeps its descriptions grounded, warm and vivid.")
            self.assertIn("Creative writing", self.describe()["strengths"])
            self.assertFalse(any(str(self.root) in c.args[0] for c in call.call_args_list))
            del served["right/model"]
            self.assertTrue(model_info.lookup(self.path, ABILITIES)["card"]["missing"])
        with patch.object(model_info, "_fetch", side_effect=ValueError("Could not reach provider")), self.assertRaises(ValueError):
            model_info.lookup(self.path, ABILITIES)

    def test_lookup_accepts_listed_models_only(self):
        with patch.object(native_ai, "discover", return_value=(dict(models=["a"], entries={"a": {}}), {"a": self.path})), \
             patch.dict("sys.modules", folder_paths=SimpleNamespace(models_dir="m", folder_names_and_paths={}, get_folder_paths=None)), patch.object(model_info, "lookup", return_value="found") as call:
            self.assertEqual(local_ai.run(dict(provider="native", action="lookup", model="a")), "found")
            self.assertEqual(call.call_args.args[0], self.path)
            for action in ("lookup", "lock", "delete"):
                with self.assertRaisesRegex(ValueError, "Rescan"):
                    local_ai.run(dict(provider="native", action=action, model="../secret"))
