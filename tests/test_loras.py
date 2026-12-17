import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from test_node import package
from promptenvy import loras


class LoRATests(TestCase):
    def test_existing_outputs_and_stack(self):
        node = package.PromptEnvy()
        self.assertEqual(node.RETURN_NAMES[:3], ("positive", "negative", "metadata"))
        text = "sky, <lora:Krea/light.safetensors:-0.5>, mist, <lora-off:skip:1>"
        neg = "<lora:detail:1:0.2>, noise, <lora:none:0>"
        output = node.generate(text, neg, 7, False, False, unique_id="1")["result"]
        self.assertEqual(output[0], text.split(", <lora-off")[0])
        self.assertEqual(output[1], neg)
        self.assertEqual(output[3], [("Krea/light.safetensors", -.5, -.5), ("detail", 1, .2)])
        self.assertEqual(output[4:], ("sky, mist", "noise"))
        locked = node.generate(text, neg, 7, True, True)
        self.assertEqual(locked[0], text)
        self.assertEqual(locked[3:], output[3:])
        self.assertEqual(loras.extract(" untouched, ,  ", ""), ([], " untouched, ,  ", ""))

    def test_loader(self):
        node = package.NODE_CLASS_MAPPINGS["PromptEnvyApplyLoRAs"]()
        self.assertEqual(node.apply_stack("model", [], "clip"), ("model", "clip"))
        folders = Mock()
        folders.get_filename_list.return_value = ["A/light.safetensors", "B/light.safetensors"]
        load = Mock(side_effect=lambda model, clip, name, m, c:
                    (model + [m], clip + [c] if clip is not None else None))
        with patch.dict(sys.modules, folder_paths=folders,
                        nodes=SimpleNamespace(LoraLoader=lambda: SimpleNamespace(load_lora=load))):
            stack = [(r"A\light", .5, .7), ("B/light.safetensors", -1, 0)]
            with self.assertRaises(ValueError):
                node.apply_stack([], stack + [("missing", 1, 1)], [])
            load.assert_not_called()
            self.assertEqual(node.apply_stack([], stack, []), ([.5, -1], [.7, 0]))
            self.assertEqual(load.call_args_list[0].args[2], "A/light.safetensors")
            self.assertEqual(node.apply_stack([], stack), ([.5, -1], None))
            self.assertEqual(load.call_args_list[-2].args[4], 0)
            info = node.apply_stack([], stack, [], unique_id="2")
            self.assertEqual(info["ui"]["promptenvy_applied"], ["A/light.safetensors", "B/light.safetensors"])

    def test_invalid_and_ambiguous(self):
        for name in ("light", "../light", "/tmp/light", r"C:\light"):
            with self.assertRaises(ValueError):
                loras.resolve_stack([(name, 1, 1)], ["light.pt", "light.safetensors"])
        with self.assertRaises(ValueError):
            loras.resolve_stack([("light.pt", float("nan"), 1)], ["light.pt"])

    def test_registered_folders(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp)
            config = path / "lora_paths.txt"
            config.write_text(f"# ignore\n\n{path}\n{path / 'missing'}\n", encoding="utf-8-sig")
            folders = Mock()
            loras.register_paths(folders, config)
            calls = folders.add_model_folder_path.call_args_list
            self.assertEqual([c.args[0] for c in calls], ["loras", "loras"])
            folders.get_folder_paths.return_value = [c.args[1] for c in calls]
            self.assertEqual([r["state"] for r in loras.roots(folders)], ["Available", "Missing"])
