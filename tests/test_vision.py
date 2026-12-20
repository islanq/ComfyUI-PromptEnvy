import base64
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from test_node import package
from promptenvy import local_ai, native_ai, vision


class VisionTests(TestCase):
    def setUp(self):
        from PIL import Image
        stream = BytesIO()
        Image.new("RGB", (1200, 600), "red").save(stream, "PNG")
        self.images = [base64.b64encode(stream.getvalue()).decode()] * 2

    def test_reference_flow(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            model = root / "Qwen2.5-VL-3B.gguf"
            projector = root / "mmproj-Qwen2.5-VL.gguf"
            model.touch()
            projector.touch()
            folders = SimpleNamespace(models_dir=root, folder_names_and_paths={})
            with patch.dict("sys.modules", folder_paths=folders), patch.object(native_ai, "EXTRA", root/"none"):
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
                with patch.object(native_ai, "_stage"), patch.object(native_ai, "_load_llama", return_value=backend), \
                     patch.dict("sys.modules", llama_cpp=SimpleNamespace(llama_chat_format=SimpleNamespace(
                         Qwen25VLChatHandler=handler))):
                    native_ai._gguf(*launch.call_args.args)
                handler.assert_called_once_with(clip_model_path=str(projector), verbose=False)
                call = backend.Llama.return_value.create_chat_completion.call_args.kwargs
                parts = call["messages"][-1]["content"]
                self.assertEqual([p["type"] for p in parts], ["image_url","image_url","text"])
                self.assertTrue(parts[0]["image_url"]["url"].startswith("data:image/jpeg;base64,"))
                self.assertIn("Describe", parts[2]["text"])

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
                native_ai._vision_handler({"handler":"mtmd"}, 0)
