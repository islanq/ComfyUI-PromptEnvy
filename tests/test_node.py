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
                return package.resolve("__a__", 1, {}, root=root)
            self.assertEqual(run(), "blue")
            child.write_text("red")
            self.assertEqual(run(), "red")
            (root.parent / "outside.txt").write_text("private")
            for bad in ("__a__", "__missing__", "__../outside__", "# empty", "{0::a|0::b}", "{nan::a|b}"):
                child.write_text(bad)
                with self.subTest(bad=bad), self.assertRaises(ValueError):
                    run()
