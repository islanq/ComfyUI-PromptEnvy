import json
import sys
from importlib.util import find_spec
from types import SimpleNamespace
from unittest import TestCase, skipUnless
from unittest.mock import Mock, patch

from test_node import package


class MetadataTests(TestCase):
    def setUp(self):
        self.save = package.NODE_CLASS_MAPPINGS["PromptEnvySaveImage"]()
        self.writer = Mock()
        self.writer.save_images.return_value = {"ui": {"images": ["example.png"]}}
        nodes = SimpleNamespace(SaveImage=lambda: self.writer)
        modules = patch.dict(sys.modules, nodes=nodes)
        modules.start()
        self.addCleanup(modules.stop)

    def test_run_scoped_metadata(self):
        run = package.PromptEnvy().generate("夜 {red|blue}", "blur", 123, False, False)
        info = {"workflow": {"nodes": []}, "other": 1}
        result = self.save.save("pixels", run[2], "folder/test", 0, {"1": {}}, info)
        self.assertEqual(result, {"ui": {"images": ["example.png"]}})
        images, prefix, prompt, saved = self.writer.save_images.call_args.args
        self.assertEqual((images, prefix, prompt), ("pixels", "folder/test", {"1": {}}))
        self.assertNotIn("promptenvy", info)
        self.assertEqual(saved, {**info, "promptenvy": {**json.loads(run[2]), "sampler_seed": 0}})
        self.assertEqual(saved["promptenvy"]["positive"], run[0])

    def test_missing_record(self):
        for value in ("", "{}", "[]", "a normal prompt"):
            with self.assertRaises(ValueError):
                self.save.save("pixels", value, "test")
        self.writer.save_images.assert_not_called()

    @skipUnless(all(find_spec(m) for m in ("torch", "PIL", "numpy")), "Requires image dependencies")
    def test_grid_and_selection(self):
        import torch
        sweep = package.Sweep().generate("A/B", "{{variant}}", "blur", 7, 8, 2, "", "ink\noil")
        batch = torch.zeros(2, 8, 8, 3)
        grid = package.ComparisonGrid()
        args = ([batch], [0], [128], [2], sweep[3])
        with self.assertRaisesRegex(ValueError, "per grid image"):
            grid.assemble(*args, sweep[5][:1])
        result = grid.assemble(*args, sweep[5])
        tiles = json.loads(result[3])["tiles"]
        self.assertEqual([t["positive"] for t in tiles], ["ink", "oil"])
        self.assertEqual(json.loads(result[4]), tiles[1])
        self.assertEqual(tiles[1]["templates"]["positive"], "{{variant}}")
        self.assertEqual(tiles[1]["sampler_seed"], 8)
