import importlib.util
import json
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

spec = importlib.util.spec_from_file_location("promptenvy", Path(__file__).resolve().parents[1] / "__init__.py")
package = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = package
spec.loader.exec_module(package)

from promptenvy.prompts import engine, snippets, wildcard_editor
from promptenvy.api import previews


class TestPromptEnvy(unittest.TestCase):
    def setUp(self):
        self.node = package.NODE_CLASS_MAPPINGS["PromptEnvy"]()

    def test_defaults(self):
        fields = self.node.INPUT_TYPES()["required"]
        args = {key: field[1]["default"] for key, field in fields.items()}
        result = self.node.generate(**args)
        self.assertEqual(result, self.node.generate(**args))
        self.assertRegex(result[0], r"^a (red|blue) bicycle, (moonlight|soft window light|golden hour)$")
        self.assertEqual(json.loads(result[2])["positive"], result[0])

    def test_inputs_and_cleanup(self):
        result = self.node.generate("{{caption}}, , cat, {{input_1}}, cat", "<lora:x:1>",
                                    3, True, False, "(a,b:1.2)", "{0::dog|1::cat}")
        self.assertEqual(result[:2], ("cat, (a,b:1.2)", "<lora:x:1>"))

    def test_lock(self):
        text = "  {{caption}}, __missing__, {a|b},,"
        self.assertEqual(self.node.generate(text, text, 1, True, True)[:2], (text, text))

    def test_lora_tags(self):
        tag = "<lora:Krea2/Sliders/light__detail__v1.safetensors:-0.45>"
        off = tag.replace("lora:", "lora-off:")
        for text in (f"{off}, cat, sky", f"cat, {off}, sky", f"cat, sky, {off}"):
            self.assertEqual(self.node.generate(text, off, 1, False, False)[:2], ("cat, sky", ""))
        self.assertEqual(self.node.generate(tag, off, 1, True, False)[:2], (tag, ""))
        self.assertEqual(self.node.generate(off, tag, 1, True, True)[:2], (off, tag))
        self.assertEqual(engine.resolve("<lora:{a|a}:1>", 1, {}), "<lora:a:1>")

    def test_independent_streams(self):
        def negative(pos):
            return self.node.generate(pos, "{a|b}" * 20, 42, False, False)[1]
        self.assertEqual(negative(""), negative("__lighting__"))

    def test_files(self):
        with TemporaryDirectory() as directory:
            root = Path(directory) / "wildcards"
            root.mkdir()
            (root / "a.txt").write_text("# comment\n__b__")
            child = root / "b.txt"
            child.write_text("blue")
            def run():
                return engine.resolve("__a__", 1, {}, root=root)
            self.assertEqual(run(), "blue")
            child.write_text("red")
            self.assertEqual(run(), "red")
            (root.parent / "outside.txt").write_text("private")
            for bad in ("__a__", "__missing__", "__../outside__", "# empty", "{0::a|0::b}", "{nan::a|b}"):
                child.write_text(bad)
                with self.subTest(bad=bad), self.assertRaises(ValueError):
                    run()

    def test_lazy_nested_choices(self):
        prompt = "{1::{0::dog|1::Portrait}|0::__missing__}, {if portrait?{soft|soft}|__missing__}"
        self.assertEqual(engine.resolve(prompt, 2, {}), "Portrait, soft")
        self.assertEqual(engine.resolve("portraiture {if portrait?yes|no}", 2, {}), "portraiture no")
        self.assertEqual(engine.resolve("{if cat?yes|no} cat", 2, {}), "no cat")

    def test_file_condition_uses_previous_pick(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "subject.txt").write_text("portrait")
            (root / "style.txt").write_text("{if portrait?__light__|wide}")
            (root / "light.txt").write_text("soft")
            self.assertEqual(engine.resolve("__subject__, __style__", 7, {}, root=root),
                             "portrait, soft")

    def test_chain(self):
        upstream = package.PromptEnvy()
        subject = upstream.generate("{1::portrait|0::landscape}", "", 4, False, False)[0]
        bind = package.NODE_CLASS_MAPPINGS["PromptEnvyInput"]().bind
        chain, = bind("subject", subject, "replace", "both", False)
        chain, = bind("start", "oil, oil", "prepend", "positive", True, chain)
        chain, = bind("end", "{if portrait?soft|wide}", "append", "positive", False, chain)
        template = "{{subject}}, {{caption}}"
        result = self.node.generate(template, "{{subject}}", 9, False, False,
                                    caption="cat", inputs=chain)
        self.assertEqual(result[:2], ("oil, portrait, cat, soft", "portrait"))
        locked = self.node.generate(template, "", 9, True, True, inputs=chain)
        self.assertEqual(locked[:2], (template, ""))

    def test_input_validation(self):
        bind = package.PromptEnvyInput().bind
        chain, = bind("subject", "cat", "replace", "both", False)
        for name in ("subject", "caption", "input_1", "bad name", ""):
            with self.assertRaises(ValueError):
                bind(name, "dog", "append", "both", False, chain)

    def test_limits_and_literals(self):
        for text in ("{if ?a|b}", "{if cat?a|b|c}", "{a|b}" * 1025, "{{x}}" * 20):
            with self.assertRaises(ValueError):
                engine.resolve(text, 1, {"x": "z" * 4096})
        literal = "{{unknown}} {ordinary} (cat:1.2) <lora:x:1>"
        self.assertEqual(engine.resolve(literal, 0, {}), literal)

    def test_preview_matches_queue(self):
        data = dict(positive="__lighting__, cat, cat", negative="{red|blue}", seed=87, cleanup=True)
        pos, neg, *_ = self.node.generate(**data, locked=False)
        self.assertEqual(previews.preview(data), {"positive": pos, "negative": neg})
        for bad in (None, {}, dict(data, seed=True), dict(data, seed=-1),
                    dict(data, positive="__missing__"), dict(data, cleanup="false")):
            with self.assertRaises(ValueError):
                previews.preview(bad)

    def test_wildcard_discovery(self):
        with TemporaryDirectory() as directory:
            root = Path(directory) / "wildcards"
            (root / "style").mkdir(parents=True)
            (root / "style/night.txt").write_text("moonlight")
            (root / "unused.bin").touch()
            (root / "bad name.txt").touch()
            (root / "lighting.txt").touch()
            outside = root.parent / "outside.txt"
            outside.touch()
            try:
                (root / "external.txt").symlink_to(outside)
            except OSError:
                pass
            self.assertEqual(wildcard_editor.wildcard_names(root), ["lighting", "style/night"])

    def test_personal_training(self):
        from promptenvy.records.history import history
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "history.sqlite3"

            def train(side):
                return history(path, "POST", dict(action="personal_train", side=side))

            with self.assertRaises(ValueError):
                train("positive")
            with self.assertRaises(ValueError):
                train("templates")
            for i in range(14):
                tags = ("rain, fog" if i % 2 else "sun, heat") + f", scene {i % 12}"
                result = self.node.generate(tags, f"blur, defect {i}", i, False, False, unique_id="7")
                item = json.loads(result["result"][2])
                item["run"] = result["ui"]["promptenvy_run"][0]
                history(path, "POST", item)
                history(path, "PATCH", dict(id=i+1, favorite=i==12, tags="", rating=5 if i==12 else 1 if i==13 else 0))
            positive = train("positive")
            self.assertEqual((positive["documents"], positive["boosted"]), (12, 1))
            terms = {t["tag"]: t for t in positive["terms"]}
            self.assertEqual(set(terms), {"rain", "fog", "sun", "heat"})
            self.assertAlmostEqual(terms["sun"]["preference"], 8/6)
            self.assertEqual(terms["rain"]["preference"], 1)
            self.assertGreater(positive["trained"]["dimensions"], 0)
            negative = train("negative")
            self.assertEqual(negative["documents"], 13)
            self.assertEqual([t["tag"] for t in negative["terms"]], ["blur"])
            self.assertIn("fallback", negative)
            history(path, "DELETE", {"id":13})
            self.assertEqual(train("positive")["boosted"], 0)

    def test_history_persistence_and_filters(self):
        from promptenvy.records.history import history
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "history.sqlite3"
            for seed in range(21):
                result = self.node.generate("cat", "blur", seed, False, False, unique_id="7")
                item = json.loads(result["result"][2])
                item["run"] = result["ui"]["promptenvy_run"][0]
                history(path, "POST", item)
            history(path, "POST", item)
            self.assertTrue(history(path, "GET", {})["more"])
            page = history(path, "GET", {"offset": "20"})
            self.assertEqual([r["seed"] for r in page["entries"]], [0])
            edit = dict(id=1, favorite=True, rating=4, tags="Café")
            history(path, "PATCH", edit)
            found = history(path, "GET", {"q": "CAFÉ", "favorites": "1"})["entries"]
            self.assertEqual([r["rating"] for r in found], [4])
            with self.assertRaises(ValueError):
                history(path, "PATCH", dict(edit, rating=6))
            history(path, "DELETE", {"id": 1})
            self.assertFalse(history(path, "GET", {"favorites": "1"})["entries"])

    def test_wildcard_drafts(self):
        from promptenvy.prompts.wildcard_editor import edit_list
        with TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "palette.txt"
            path.write_text("blue")
            item = edit_list(dict(action="read", name="palette"), root)
            item.update(seed=3, action="test", name="palette", text="red")
            self.assertEqual(edit_list(item, root)["sample"], "red")
            self.assertEqual(path.read_text(), "blue")
            item["action"] = "save"
            edit_list(item, root)
            self.assertEqual(path.read_text(), "red")
            for bad in (item, dict(item, name="../outside"), dict(item, text="# empty")):
                with self.assertRaises(ValueError):
                    edit_list(bad, root)

    def test_content_tokens(self):
        from unittest.mock import patch
        from promptenvy.prompts.counter import counts
        with patch("promptenvy.prompts.counter.tokenizer") as tokenizer:
            tokenizer().tokenize_with_weights.return_value = [
                [(1, 1, 0)] + [(42, 1, 1)] * 75 + [(2, 1, 0)],
                [(1, 1, 0), (42, 1, 2)] + [(2, 1, 0)] * 75]
            self.assertEqual(counts(["example"]), [{"tokens": 76, "chunks": 2}])
            with self.assertRaises(ValueError):
                counts([""] * 5)

    def test_encoder_profiles(self):
        from unittest.mock import patch
        from promptenvy.prompts.counter import counts, FAMILIES
        with patch("promptenvy.prompts.counter.tokenizer") as factory:
            for family in FAMILIES:
                counts(dict(family=family, texts=["cat"], filename="local.safetensors"))
                factory.assert_called_with(family, "local.safetensors" if family in ("Gemma 2", "UMT5-XXL") else "")
            with self.assertRaises(ValueError):
                counts(dict(family="unknown", texts=["cat"]))

    def test_embedded_tokenizer_selection(self):
        from unittest.mock import MagicMock, patch
        from promptenvy.prompts.counter import sentencepiece
        folders, tensors = MagicMock(), MagicMock()
        folders.get_filename_list.return_value = ["gemma_2_2b.safetensors", "umt5_xxl.safetensors"]
        folders.get_full_path.side_effect = lambda category, name: name
        handle = tensors.safe_open.return_value.__enter__.return_value
        handle.keys.return_value = ["spiece_model", "weights"]
        with patch.dict(sys.modules, {"folder_paths": folders, "safetensors": tensors}):
            sentencepiece("Gemma 2", "")
            tensors.safe_open.assert_called_with("gemma_2_2b.safetensors", framework="pt", device="cpu")
            sentencepiece("UMT5-XXL", "")
            tensors.safe_open.assert_called_with("umt5_xxl.safetensors", framework="pt", device="cpu")
            handle.get_tensor.assert_called_with("spiece_model")
            with self.assertRaises(RuntimeError):
                sentencepiece("Gemma 2", "../unknown.safetensors")

    def test_macro_resolution(self):
        data = dict(positive="{{@style}}", negative="{{@tone}}", seed=5, cleanup=False,
                    macros=json.dumps({"style": "{{@tone}}, __lighting__, {{caption}}",
                                       "tone": "{1::soft|0::hard}"}))
        result = self.node.generate(**data, locked=False, caption="cat")
        self.assertTrue(result[0].startswith("soft, "))
        self.assertTrue(result[0].endswith(", cat"))
        self.assertEqual(result[1], "soft")
        self.assertEqual(previews.preview(data)["positive"], self.node.generate(**data, locked=False)[0])
        self.assertEqual(self.node.generate(**data, locked=True)[0], "{{@style}}")
        for definitions in ({}, {"style": "{{@style}}"}, {"style": "{{@a}}" * 100, "a": "x" * 1000}):
            with self.assertRaises(ValueError):
                previews.preview(dict(data, macros=json.dumps(definitions)))

    def test_snippet_library(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "snippets.sqlite3"
            item = dict(name="studio", text="light", category="style", favorite=True)
            self.assertEqual(snippets.library(path, dict(action="save", item=item))["items"], [item])
            result = snippets.library(path, dict(action="import", items=[dict(item, text="changed")]))
            self.assertEqual(result["changed"], 0)
            with self.assertRaises(ValueError):
                snippets.library(path, dict(action="import", items=[dict(item, name="new"), {}]))
            self.assertEqual(snippets.library(path, dict(action="list"))["items"], [item])
            snippets.library(path, dict(action="save", update=True, item=dict(item, text="new")))
            self.assertEqual(snippets.library(path, dict(action="delete", name="studio"))["items"], [])
