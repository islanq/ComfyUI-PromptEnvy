from importlib.util import find_spec
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless
from unittest.mock import patch

from test_node import package
from promptenvy.comfy_nodes.comparison import MAX_SEED


class SweepTests(TestCase):
    def setUp(self):
        self.node = package.NODE_CLASS_MAPPINGS["PromptEnvySweep"]()

    def sweep(self, **kwargs):
        args = dict(mode="wildcard", positive="__lighting__, {a|b}", negative="__lighting__",
                    sampler_seed=77, prompt_seed=12, count=4, wildcard="lighting", values="")
        return self.node.generate(**{**args, **kwargs})

    def test_order_and_shared_seed(self):
        pos, neg, seed, labels, seeds, _ = self.sweep()
        self.assertEqual(labels, ["golden hour", "soft window light", "moonlight"])
        self.assertEqual(neg, labels)
        self.assertEqual(len({p[-1] for p in pos}), 1)
        self.assertEqual(seed, 77)
        self.assertEqual(seeds, [12]*3)
        self.assertFalse(self.node.OUTPUT_IS_LIST[2])

    def test_nested_and_cache(self):
        with TemporaryDirectory() as tmp, patch("promptenvy.comfy_nodes.comparison.WILDCARDS", Path(tmp)):
            path = Path(tmp) / "lighting.txt"
            path.write_text("# skip\n0::disabled\n2::day\n{dusk|dawn}\n")
            before = self.node.IS_CHANGED()
            pos, _, _, labels, _, _ = self.sweep()
            self.assertEqual(labels[0], "day")
            self.assertIn(labels[1], ["dusk", "dawn"])
            self.assertEqual(pos[0][-1], pos[1][-1])
            path.write_text("night")
            self.assertNotEqual(before, self.node.IS_CHANGED())

    def test_pair_and_values(self):
        args = dict(positive="{{variant}}", negative="", values="ink\n\noil", count=1)
        pos, _, seed, labels, seeds, _ = self.sweep(mode="A/B", **args)
        self.assertEqual((pos, seed, labels, seeds), (["ink", "oil"], 77, ["A · ink", "B · oil"], [12, 12]))
        self.assertEqual(self.sweep(mode="values", **args)[0], ["ink"])
        with self.assertRaisesRegex(ValueError, "two"):
            self.sweep(mode="A/B", positive="{{variant}}", values="ink")
        with self.assertRaisesRegex(ValueError, "Include"):
            self.sweep(wildcard="missing")

    def test_variations(self):
        self.assertEqual(self.sweep(mode="variations", prompt_seed=MAX_SEED)[4], [MAX_SEED, 0, 1, 2])


@skipUnless(all(find_spec(m) for m in ("torch", "PIL", "numpy")), "Requires ComfyUI image dependencies")
class GridTests(TestCase):
    def test_batches_and_selection(self):
        import torch
        node = package.NODE_CLASS_MAPPINGS["PromptEnvyComparisonGrid"]()
        batch = torch.zeros(2, 20, 30, 3)
        batch[1, :, :, 1] = 1
        frames = [batch, torch.ones(1, 30, 20, 3)]
        grid, pick, label, _, _ = node.assemble(frames, [0], [128], [2], ["a", "b", "c"])
        self.assertEqual(grid.shape, (1, 360, 272, 3))
        self.assertEqual(grid[0, 68, 204].tolist(), [0, 1, 0])
        self.assertEqual(grid[0, 248, 68].tolist(), [1, 1, 1])
        self.assertTrue(torch.equal(pick, batch[1:]))
        self.assertEqual(label, "b")
        with self.assertRaisesRegex(ValueError, "one label"):
            node.assemble(frames, [2], [128], [1], ["a"])
        with self.assertRaisesRegex(ValueError, "Select"):
            node.assemble(frames, [2], [128], [4])
