import base64
import json
from io import BytesIO
from pathlib import Path
import struct
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest import TestCase
from unittest.mock import Mock, patch

from test_node import package
from promptenvy.ai import local_ai, native_ai, native_backend, native_models, native_worker, vision


def setUpModule():
    from promptenvy.ai import model_info
    folder = TemporaryDirectory()
    unittest.addModuleCleanup(folder.cleanup)
    database = patch.object(model_info, "DATABASE", Path(folder.name, "models.sqlite3"))
    database.start()
    unittest.addModuleCleanup(database.stop)


class VisionTests(TestCase):
    def setUp(self):
        from PIL import Image
        stream = BytesIO()
        Image.new("RGB", (1200, 600), "red").save(stream, "PNG")
        self.images = [base64.b64encode(stream.getvalue()).decode()] * 2

    def test_reference_flow(self):
        with TemporaryDirectory() as tmp:
            # Windows can give the temporary folder a short name such as RUNNER~1, and the code returns the full one.
            root = Path(tmp).resolve()
            model = root / "Qwen2.5-VL-3B.gguf"
            projector = root / "mmproj-Qwen2.5-VL.gguf"
            model.touch()
            projector.touch()
            folders = SimpleNamespace(models_dir=root, folder_names_and_paths={})
            with patch.dict("sys.modules", folder_paths=folders), patch.object(native_models, "EXTRA", root/"none"):
                catalog = local_ai.run(dict(provider="native",action="models"))
                self.assertEqual(len(catalog["models"]), 1)
                self.assertEqual(list(catalog["projectors"].values()), [str(projector)])
                request = dict(provider="native", action="rewrite", model=catalog["models"][0],
                               mode="Custom", side="positive", prompt="", instructions="Describe", images=self.images)
                debug = {}
                with patch.object(native_ai, "_launch", return_value={"choices":[{"message":{"content":"red"}}]}) as launch:
                    self.assertEqual(local_ai.run(request, debug=debug)["text"], "red")
                self.assertEqual(debug["images"], [[1024,512],[1024,512]])
                self.assertNotIn("base64", str(debug))
                self.assertEqual(debug["handler"], "qwen25")
                handler = Mock()
                backend = Mock()
                with patch.object(native_worker, "_stage"), patch.object(native_worker, "load_llama", return_value=backend), \
                     patch.dict("sys.modules", llama_cpp=SimpleNamespace(llama_chat_format=SimpleNamespace(
                         Qwen25VLChatHandler=handler))):
                    request = launch.call_args.args
                    native_worker._gguf(*request)(request[1])
                handler.assert_called_once_with(clip_model_path=str(projector), verbose=False)
                call = backend.Llama.return_value.create_chat_completion.call_args.kwargs
                parts = call["messages"][-1]["content"]
                self.assertEqual([p["type"] for p in parts], ["image_url","image_url","text"])
                self.assertTrue(parts[0]["image_url"]["url"].startswith("data:image/jpeg;base64,"))
                self.assertIn("Describe", parts[2]["text"])

    def test_match_projector(self):
        def text(value):
            return struct.pack("<Q", len(value)) + value.encode()

        def gguf(name, **fields):
            data = b"GGUF" + struct.pack("<IQQ", 3, 0, len(fields))
            for key, value in fields.items():
                data += text(key.replace("__", "."))
                if isinstance(value, list):
                    data += struct.pack("<IIQ", 9, 7, len(value)) + bytes(value)
                else:
                    data += struct.pack("<I", 8) + text(value) if isinstance(value, str) else struct.pack("<II", 4, value)
            path = root / name
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(data)
            return path

        def model(name, kind, width):
            return gguf(name, general__architecture=kind, **{kind + "__embedding_length": width})

        def projector(name, kind, width, deepstack=True):
            return gguf(name, general__architecture="clip", clip__vision__projection_dim=width, clip__projector_type=kind,
                        clip__vision__is_deepstack_layers=[False, deepstack])

        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            small = model("chat/Tuned-VL-4B.Q4.gguf", "qwen3vl", 2560)
            large = model("chat/Tuned-VL-8B.Q4.gguf", "qwen3vl", 4096)
            llama = model("text/Llama.gguf", "llama", 4096)
            found = {"base": projector("other/mmproj-Base-4B.gguf", "qwen3vl_merger", 2560),
                     "tuned": projector("other/Tuned-VL-4B.mmproj.gguf", "qwen3vl_merger", 2560),
                     "large": projector("other/mmproj-8B.gguf", "qwen3vl_merger", 4096)}
            self.assertEqual(vision.match_projector(small, found), "tuned")
            self.assertEqual(vision.match_projector(large, found), "large")
            self.assertIsNone(vision.match_projector(llama, found))
            found["beside"] = projector("chat/mmproj.gguf", "qwen3vl_merger", 2560)
            self.assertEqual(vision.match_projector(small, found), "beside")
            self.assertEqual(vision.match_projector(large, found), "large")
            newer = model("chat/Qwen3.5-9B.gguf", "qwen35", 4096)
            found["newer"] = projector("chat/mmproj-9B.gguf", "qwen3vl_merger", 4096, deepstack=False)
            self.assertEqual(vision.match_projector(newer, found), "newer")
            self.assertEqual(vision.match_projector(large, found), "large")
            # The only projector in a shared folder may belong to another model.
            shared = model("chat/Llama.gguf", "llama", 4096)
            only = {"beside": found["beside"]}
            self.assertIsNone(vision.match_projector(shared, only))
            self.assertIsNone(vision.match_projector(large, only))
            only["old"] = projector("chat/mmproj-old.gguf", "mlp", 768)
            self.assertEqual(vision.match_projector(shared, only), "old")
            self.assertEqual(vision.abilities(small, found), dict(writes=True, vision="ready", vision_tensors=0, projector="mmproj.gguf"))
            self.assertEqual(vision.abilities(large, only), dict(writes=True, vision="ready", vision_tensors=0, projector="mmproj-old.gguf"))
            del only["old"]
            self.assertEqual(vision.abilities(large, only), dict(writes=True, vision="projector", vision_tensors=0))
            self.assertEqual(vision.abilities(llama, only), dict(writes=True, vision="", vision_tensors=0))
            self.assertFalse(vision.abilities(model("t5.gguf", "t5encoder", 4096), only)["writes"])
            # Renamed models are still recognized by their architecture.
            renamed = model("chat/mine.gguf", "qwen3vl", 2560)
            result = vision.prepare(dict(images=self.images), renamed, found)
            self.assertEqual((result["handler"], result["projector"]), ("qwen3", str(found["beside"])))
            with self.assertRaisesRegex(ValueError, "Llama.gguf"):
                vision.prepare(dict(images=self.images), llama, found)

    def test_invalid_references(self):
        projectors = {"a":Path("mmproj-A.gguf"), "b":Path("mmproj-B.gguf")}
        for key, images in [("", self.images), ("../other", self.images), ("a", ["broken"]),
                            ("a", self.images * 3), ("a", [])]:
            with self.assertRaises(ValueError):
                vision.prepare(dict(images=images, projector=key), Path("chat.gguf"), projectors)
        with self.assertRaisesRegex(ValueError, "GGUF"):
            local_ai.run(dict(provider="ollama", action="rewrite", images=self.images))
        with patch.dict("sys.modules", llama_cpp=SimpleNamespace(llama_chat_format=SimpleNamespace())):
            with self.assertRaisesRegex(ValueError, "MTMDChatHandler"):
                native_worker._vision_handler({"handler":"mtmd"}, 0)

    def test_fork_handlers_and_fallback(self):
        class Base:
            def __init__(self, mmproj_path, use_gpu, verbose):
                self.path, self.gpu = mmproj_path, use_gpu

        class Qwen35(Base):
            def __init__(self, enable_thinking=True, **kwargs):
                self.thinking = enable_thinking
                super().__init__(**kwargs)

        class Legacy:
            def __init__(self, clip_model_path, verbose, force_reasoning=False):
                self.path, self.thinking = clip_model_path, force_reasoning

        formats = SimpleNamespace(Qwen35ChatHandler=Qwen35, Qwen3VLChatHandler=Legacy, MTMDChatHandler=Base)
        with patch.dict("sys.modules", llama_cpp=SimpleNamespace(llama_chat_format=formats)):
            for name, key in [("Qwen3.5-9B", "qwen35"), ("Qwen3-VL-4B", "qwen3")]:
                info = vision.prepare(dict(images=self.images), Path(name+".gguf"), {"p":Path("mmproj.gguf")})
                self.assertEqual(info["handler"], key)
                obj = native_worker._vision_handler(info, -1, key == "qwen3")
                self.assertEqual(obj.path, "mmproj.gguf")
                self.assertEqual(obj.thinking, key == "qwen3")
                if key == "qwen35":
                    self.assertTrue(obj.gpu)
            del formats.Qwen3VLChatHandler
            self.assertIsInstance(native_worker._vision_handler(info, 0), Base)
            with self.assertRaisesRegex(ValueError, "Qwen3VL"):
                native_worker._vision_handler(dict(info, auto=False), 0)

    def test_private_backend_scope(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            config = root/"vision.txt"
            with patch.object(native_backend, "VISION_CONFIG", config):
                self.assertIsNone(native_backend.vision_root(dict(handler="qwen3")))
                (root/"llama_cpp").mkdir()
                (root/"llama_cpp"/"__init__.py").touch()
                config.write_text(str(root))
                self.assertEqual(native_backend.vision_root(dict(handler="qwen35")), root)
                self.assertIsNone(native_backend.vision_root(dict(handler="qwen3", backend="default")))
                self.assertIsNone(native_backend.vision_root(dict(handler="qwen25")))
                self.assertIsNone(native_backend.vision_root(dict(handler=None)))
                with self.assertRaises(ValueError):
                    vision.prepare(dict(images=self.images, vision_backend=str(root)),
                                   Path("chat.gguf"), {"p":Path("mmproj.gguf")})

    def test_qwen35_text(self):
        body = dict(messages=[])
        for name, family in (("qwen35", "qwen35"), ("qwen35moe", "qwen35"), ("qwen3", None), (None, None)):
            with patch.object(native_ai, "gguf_info", return_value=(name, 1)), \
                 patch.object(native_ai, "_launch") as launch:
                native_ai.infer(Path("chat.gguf"), body, {})
            self.assertEqual(launch.call_args.args[1].get("family"), family)

        formats = SimpleNamespace(Jinja2ChatFormatter=Mock(), chat_formatter_to_chat_completion_handler=lambda f: f)
        model = Mock(metadata={"tokenizer.chat_template":"{{ enable_thinking }}"}, chat_format="", chat_handler=None)
        with patch.dict("sys.modules", llama_cpp=SimpleNamespace(llama_chat_format=formats)):
            for thinking in (True, False):
                native_worker._set_chat_format(model, "a.gguf", thinking)
                model.chat_handler(messages=[])
                formats.Jinja2ChatFormatter.return_value.assert_called_with(enable_thinking=thinking, messages=[])
            for name, template, chat_format, replaced in (
                    ("wizardlm-llama2-13b.gguf", {}, "llama-2", True), ("Llama-2-7B-Chat.gguf", {}, "llama-2", False),
                    ("mistral.gguf", {"tokenizer.chat_template":"[INST]"}, "mistral-instruct", False)):
                plain = Mock(metadata=template, chat_format=chat_format, chat_handler=None)
                native_worker._set_chat_format(plain, name, False)
                self.assertEqual(plain.chat_handler is not None, replaced)
        import jinja2
        prompt = jinja2.Template(native_worker.PLAIN_TEMPLATE).render(bos_token="<s>", messages=[
            dict(role="system", content="Edit."), dict(role="user", content="fog")])
        self.assertEqual(prompt, "<s>Edit. USER: fog ASSISTANT:")

    def test_inspect_weights(self):
        with TemporaryDirectory() as tmp:
            file = Path(tmp) / "encoder.safetensors"

            def write(*names):
                header = json.dumps(dict.fromkeys(names, {})).encode()
                file.write_bytes(len(header).to_bytes(8, "little") + header + b"unused")

            write("model.visual.blocks.0.weight", "model.layers.0.weight", "model.norm.weight")
            (file.parent / "tokenizer.json").touch()
            self.assertEqual(vision.inspect_weights(file), (1, ["config.json", "preprocessor_config.json"]))
            self.assertEqual(vision.encoder_abilities(file), dict(writes=True, vision="ready", mtp=False, vision_tensors=1))
            # An encoder without its final norm, then Qwen 2.5 VL.
            for names in (("model.layers.0.weight",), ("model.norm.weight", "model.layers.0.self_attn.q_proj.bias")):
                vision._encoder_abilities.cache_clear()
                write("model.visual.blocks.0.weight", *names)
                self.assertEqual(vision.encoder_abilities(file), dict(writes=False, vision="", mtp=False, vision_tensors=1))
            file.write_bytes((2**40).to_bytes(8, "little"))
            with self.assertRaises(ValueError):
                vision.inspect_weights(file)

    def test_isolated_comfy_reference_worker(self):
        import os
        from promptenvy.ai import comfy_ai
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            model = root / "qwen3vl_4b_bf16.safetensors"
            model.touch()
            (root/"comfy").mkdir()
            (root/"comfy"/"__init__.py").touch()
            (root/"comfy"/"sd.py").write_text("""
import os
class CLIPType:
    KREA2 = "krea2"

class Encoder:
    def tokenize(self, prompt, image=None, images=None, **kwargs):
        refs = images or ([image] if image is not None else [])
        assert all(tuple(x.shape) == (1, 512, 1024, 3) and x.max() <= 1 for x in refs)
        self.n = len(refs)
        return {"qwen": [[({"type":"image", "data":x},1) for x in refs]]}

    def generate(self, tokens, **kwargs):
        return [42]

    def decode(self, tokens):
        return f"worker {os.getpid()} images {self.n}"

def load_clip(ckpt_paths, clip_type, embedding_directory, disable_dynamic=False):
    assert disable_dynamic and clip_type == "krea2"
    assert ckpt_paths[0].endswith("qwen3vl_4b_bf16.safetensors")
    return Encoder()
""")
            folders = SimpleNamespace(__file__=str(root/"folder_paths.py"), get_folder_paths=lambda key: [],
                                      get_full_path_or_raise=lambda kind, name: str(model))
            queue = Mock()
            queue.get_tasks_remaining.return_value = 0
            server = SimpleNamespace(PromptServer=SimpleNamespace(instance=SimpleNamespace(prompt_queue=queue)))
            catalog = dict(models=[model.name], encoder_types=["krea2"])
            data = dict(provider="comfy", model=model.name, encoder_type="krea2", prompt="",
                        action="rewrite", mode="Custom", instructions="Describe", side="positive")
            self.addCleanup(native_ai.release)
            with patch.object(native_ai, "_record_speed"), patch.dict("sys.modules", folder_paths=folders, server=server), \
                 patch.object(comfy_ai, "discover", return_value=catalog), \
                 patch.object(comfy_ai, "_generate", side_effect=AssertionError("in-process call")):
                for n in (1, 2):
                    debug = {}
                    result = local_ai.run(dict(data, images=self.images[:n]), debug=debug)
                    self.assertNotEqual(int(result["text"].split()[1]), os.getpid())
                    self.assertTrue(result["text"].endswith(f"images {n}"))
                    self.assertEqual(debug["images"], [[1024,512]]*n)
                    self.assertEqual(native_ai.status()["phase"], "Loaded")
                debug = {}
                text = local_ai.run(dict(data, prompt="sky", use_default_template=False), debug=debug)["text"]
                self.assertNotEqual(int(text.split()[1]), os.getpid())
                self.assertTrue(text.endswith("images 0"))
                self.assertEqual(debug["backend"], "Isolated TextGen")
                self.assertEqual(native_ai.status()["phase"], "Loaded")
                queue.get_tasks_remaining.return_value = 1
                with self.assertRaisesRegex(ValueError, "queue"):
                    local_ai.run(dict(data, images=self.images))
                with self.assertRaisesRegex(ValueError, "queue"):
                    local_ai.run(dict(data, prompt="cloud"))
                from promptenvy.scripting import script_local
                from promptenvy.shared import script_settings
                import random
                with patch.object(script_settings, "in_worker", return_value=True):
                    result = script_local.text_gen(random.Random(1), "Describe", "sky", model.name, encoder_type="krea2")
                    self.assertNotEqual(int(result.split()[1]), os.getpid())
                    self.assertTrue(result.endswith("images 0"))
                queue.get_tasks_remaining.return_value = 0
                with self.assertRaisesRegex(ValueError, "default template"):
                    local_ai.run(dict(data, images=self.images, use_default_template=False))

    def test_text_only_encoder_cannot_ignore_images(self):
        from promptenvy.ai import comfy_ai
        clip = Mock()
        clip.tokenize.return_value = {"text": [[(123, 1)]]}
        with self.assertRaisesRegex(ValueError, "did not tokenize"):
            comfy_ai._generate(clip, {}, [{"content":"system"}, {"content":"prompt"}], {}, images=[object()])
        clip.generate.assert_not_called()
