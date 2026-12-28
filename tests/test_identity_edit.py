import math
import sys
from types import SimpleNamespace
from unittest import TestCase, skipUnless
from unittest.mock import patch as mock

from test_node import package
from promptenvy.comfy_nodes import adapters, identity_edit
from promptenvy.comfy_nodes.identity_edit import FREE, MATCH, Edit, EnvyIdentityEdit

try:
    import torch
except ImportError:
    torch = None


class Model:
    def __init__(self):
        self.patches = {}

    def clone(self):
        return Model()

    def set_model_patch(self, function, name):
        self.patches[name] = function


class IdentityEdit(TestCase):
    def test_route(self):
        """Both sides see the images, because the LoRAs were trained that way."""
        edit = EnvyIdentityEdit().edit
        latent = dict(samples=SimpleNamespace(shape=(1, 16, 96, 128)))
        base, = adapters.EnvyLoadAdapter().load("model", "clip")
        load = adapters.EnvyAdaptationLoader().unpack
        nodes = SimpleNamespace(CLIPTextEncode=lambda: SimpleNamespace(encode=lambda clip, text: ((clip, text),)))
        plan = package.PromptEnvy().generate("wave", "", 0, False, False, adapter=base, image="photo")[6]
        plan, = edit(plan, "vae", latent, 4.0)
        self.assertEqual((plan.edit.size, plan.edit.fidelity, plan.edit.placement), ((768, 1024), 4.0, MATCH))
        with mock("promptenvy.comfy_nodes.references.encode_edit", side_effect=lambda clip, text, *_: text) as encode, mock(
                "promptenvy.comfy_nodes.identity_edit.patch", return_value="patched"):
            self.assertEqual(load(plan), ("patched", "clip", "wave"))
            self.assertEqual(load(plan, "negative"), ("patched", "clip", ""))
            encode.assert_called_with("clip", "", ("photo",), plan.edit)
            # Without an image the prompt is encoded as usual.
            plain, = edit(package.PromptEnvy().generate("wave", "", 0, False, False, adapter=base)[6], "vae", latent)
            with mock.dict(sys.modules, nodes=nodes):
                self.assertEqual(load(plain), ("model", "clip", ("clip", "wave")))
        with self.assertRaisesRegex(ValueError, "Envy Load Adapter"):
            edit(None, "vae", latent)

    @skipUnless(torch, "Needs PyTorch")
    def test_fit(self):
        for size, expected in (((768, 1024), (768, 1024)), ((600, 840), (768, 1024)), ((1000, 500), (768, 384)), ((100, 400), (256, 1024))):
            self.assertEqual(tuple(identity_edit.fit(torch.zeros(1, *size, 3), 768, 1024).shape), (1, *expected, 3))

    @skipUnless(torch, "Needs PyTorch")
    def test_placement_and_fidelity(self):
        def grid(frame, height, width):
            return torch.tensor([[frame, y, x] for y in range(height) for x in range(width)], dtype=torch.float32)

        ids = torch.cat([grid(0, 4, 6), grid(1, 4, 6), grid(2, 4, 2)])[None]
        counts = dict(reference_image_num_tokens=[24, 8])
        for placement, first in ((MATCH, 2), (FREE, 6)):
            patches = identity_edit.patch(Model(), Edit(None, (), 3.0, 1.0, placement)).patches
            placed = patches["post_input"](dict(img_ids=ids, transformer_options=counts))["img_ids"][0]
            self.assertTrue(torch.equal(placed[:48], ids[0, :48]))
            self.assertEqual(sorted(set(placed[48:, 2].tolist())), [first, first + 1])
        query = torch.zeros(1, 1, 59, 2)
        mask = patches["attn1_patch"](query, None, None, extra_options=dict(counts, img_slice=[3, 59]))["attn_mask"][0, 0]
        self.assertAlmostEqual(mask[3:27, 51:].min().item(), math.log(3), 5)
        self.assertEqual(mask.count_nonzero(), 24 * 8)
        self.assertEqual(patches["attn1_patch"](query, None, None, extra_options={}), {})
