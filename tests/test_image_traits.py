import base64
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from test_node import package
from promptenvy.ai import comfy_ai, vision
from promptenvy.comfy_nodes import image_traits
from promptenvy.comfy_nodes.image_traits import CONNECTED, TRAITS, EnvyImageTraits, parse
from promptenvy.comfy_nodes.inputs import Binding


class ImageTraits(TestCase):
    def test_parse(self):
        expected = dict(people="two people", style="oil painting, thick brushwork")
        for reply in ("people: two people\nstyle: oil painting, thick brushwork.",
                      "Here you go:\n- **People:** two people\n- **Style**: oil painting,\n  thick brushwork",
                      '{\n "people": "two people",\n "style": "oil painting, thick brushwork"\n}'):
            self.assertEqual(parse(reply, ["people", "style"]), expected)
        # Model text must not become wildcards, choices, LoRAs or placeholders.
        self.assertEqual(parse("style: {red|blue} __sky__ <lora:x:1> {{subject}}", ["style"]),
                         {"style": "red blue sky lora:x:1 subject"})
        # Lines nobody asked for stay out of the last trait, but a colon inside it is kept.
        self.assertEqual(parse("people: two people\nbuildings: tall\n- **Light**: warm", ["people"]), {"people": "two people"})
        self.assertEqual(parse("style: film still, ratio: wide", ["style"]), {"style": "film still, ratio: wide"})
        for reply, people in (("none", "no people"), ("0, empty street", "no people"), ("1", "one person"), ("1, drawn", "one person, drawn"),
                              ("10", "10 people"), ("many, blurred", "many people, blurred"), ("10 or more, seated", "10 or more people, seated"),
                              ("two people, seated", "two people, seated"), ("one woman", "one woman"), ("[20]", "20 people")):
            self.assertEqual(parse("people: " + reply, ["people"]), {"people": people})
        with self.assertRaisesRegex(ValueError, "theme"):
            parse("people: two\ntheme:", ["people", "theme"])

    def test_checks(self):
        node = EnvyImageTraits()
        off = dict.fromkeys(TRAITS, False)
        with self.assertRaisesRegex(ValueError, "at least one"):
            node.describe(None, CONNECTED, **off)
        with self.assertRaisesRegex(ValueError, "Connect a CLIP"):
            node.describe(None, CONNECTED, **dict(off, style=True))
        with self.assertRaisesRegex(ValueError, "Duplicate input name: style"):
            node.describe(None, CONNECTED, object(), (Binding("style", "ink", "replace", "both"),), **dict(off, style=True))

    def test_model_list(self):
        with TemporaryDirectory() as tmp:
            paths = {name: str(Path(tmp, name)) for name in ("sees.safetensors", "text.safetensors")}
            with patch.object(comfy_ai, "discover", return_value=dict(paths=dict(paths, gone=None))), patch.object(
                    vision, "encoder_abilities", side_effect=lambda path: dict(vision="ready" if path.name.startswith("sees") else "")):
                self.assertEqual(EnvyImageTraits.INPUT_TYPES()["required"]["model"][0], [CONNECTED, "sees.safetensors"])
        with patch.object(comfy_ai, "discover", side_effect=ValueError("old ComfyUI")):
            self.assertEqual(EnvyImageTraits.INPUT_TYPES()["required"]["model"][0], [CONNECTED])

    def test_installed_model(self):
        from PIL import Image
        catalog = dict(paths={}, encoder_types=["sd3", "krea2"])
        earlier = Binding("subject", "a cat", "replace", "positive")
        with patch.object(comfy_ai, "discover", return_value=catalog), patch.object(
                image_traits, "_picture", return_value=Image.new("RGB", (64, 32), "red")), patch.object(
                comfy_ai, "infer", return_value=("people: no people\nstyle: ink wash", "")) as infer:
            inputs, text = EnvyImageTraits().describe(None, "sees.safetensors", inputs=(earlier,), people=True, style=True, theme=False)
        data, messages, options = infer.call_args.args
        self.assertEqual((data["model"], data["encoder_type"]), ("sees.safetensors", "krea2"))
        with Image.open(BytesIO(base64.b64decode(data["images"][0]))) as sent:
            self.assertEqual(sent.size, (64, 32))
        self.assertTrue(infer.call_args.kwargs["queued"])
        self.assertFalse(options["do_sample"])
        self.assertIn("style: [art medium", messages[1]["content"])
        self.assertNotIn("theme:", messages[1]["content"])
        self.assertEqual(text, "people: no people\nstyle: ink wash")
        result = package.PromptEnvy().generate("{{subject}}, {{people}}, {{style}}", "not {{style}}", 1, False, False, inputs=inputs)
        self.assertEqual(result["result"][:2] if isinstance(result, dict) else result[:2],
                         ("a cat, no people, ink wash", "not ink wash"))

    def test_connected_clip(self):
        try:
            import torch
        except ImportError:
            self.skipTest("Needs PyTorch")
        reply = "style: pencil sketch"

        class Clip:
            def tokenize(self, text, image=None, **kwargs):
                self.shape = tuple(image.shape)
                self.color = image[0, 0, 0].tolist()
                return {"tokens": [[({"type": "image", "data": image}, 1.0)]]}

            def generate(self, tokens, do_sample, max_length):
                return [1]

            def decode(self, ids):
                return reply

        clip = Clip()
        batch = torch.zeros(2, 1024, 2048, 4)
        batch[0, ..., 0] = 1
        inputs, _ = EnvyImageTraits().describe(batch, CONNECTED, clip, style=True)
        self.assertEqual(clip.shape, (1, 512, 1024, 3))
        self.assertEqual(clip.color, [1, 0, 0])
        self.assertEqual(inputs, (Binding("style", "pencil sketch", "replace", "both"),))
