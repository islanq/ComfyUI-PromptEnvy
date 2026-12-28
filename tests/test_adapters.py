import sys
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

from test_node import package
from test_director import client, emit
from promptenvy.comfy_nodes.director import prepare


class AdapterTests(TestCase):
    def setUp(self):
        self.source = package.NODE_CLASS_MAPPINGS["EnvyLoadAdapter"]().load
        self.unpack = package.NODE_CLASS_MAPPINGS["EnvyAdaptationLoader"]().unpack
        self.base, = self.source("main", "clip")

        def apply(model, clip, name, strength, clip_strength):
            return model + f"/{name}:{strength}", None if clip is None else clip + f"/{name}:{clip_strength}"

        nodes = SimpleNamespace(LoraLoader=lambda: SimpleNamespace(load_lora=apply),
                                CLIPTextEncode=lambda: SimpleNamespace(encode=lambda clip, text: ((clip, text),)))
        folders = SimpleNamespace(get_filename_list=lambda _: ["a.pt", "b.pt"])
        mocks = patch.dict(sys.modules, nodes=nodes, folder_paths=folders)
        mocks.start()
        self.addCleanup(mocks.stop)

    def test_broadcast_and_overrides(self):
        prompt = {
            "main": {"class_type": "PromptEnvy", "inputs": dict(seed=6, broadcast=True, adapter=["base", 0])},
            "1": client("Detail", "eyes, <lora:b:0.2:0.7>, <lora-off:a:1>"),
            "2": client("Upscale", "skin, <lora:b:1>", adapter=["custom", 0]),
            "3": client("Text", "text only"),
            "4": client("Solo", "solo", mode="Standalone"),
        }
        for key in ("1", "2", "4"):
            prompt["load" + key] = dict(class_type="EnvyAdaptationLoader", inputs={"adapter": [key, 4]})
        prepare({"prompt": prompt})
        self.assertNotIn("adapter", prompt["3"]["inputs"])
        self.assertNotIn("adapter", prompt["4"]["inputs"])
        sources = {"base": self.base, "custom": self.source("other", "other clip")[0]}
        for key in ("1", "2"):
            fields = prompt[key]["inputs"]
            fields["adapter"] = sources[fields["adapter"][0]]
        primary = package.PromptEnvy().generate("sky, <lora:a:0.5>", "blur, <lora-off:b:1>",
                                                6, False, False, adapter=self.base)[6]
        self.assertEqual(self.unpack(primary), ("main/a.pt:0.5", "clip/a.pt:0.5", ("clip/a.pt:0.5", "sky")))
        self.assertEqual(self.unpack(primary, "negative")[2], ("clip/a.pt:0.5", "blur"))
        self.assertEqual(self.unpack(emit(prompt["1"])[-1]),
                         ("main/b.pt:0.2", "clip/b.pt:0.7", ("clip/b.pt:0.7", "eyes")))
        self.assertEqual(self.unpack(emit(prompt["2"])[-1], "negative"),
                         ("other/b.pt:1.0", "other clip/b.pt:1.0", ("other clip/b.pt:1.0", "skin")))
        self.assertEqual(self.unpack(self.base), ("main", "clip", None))

    def test_client_overrides_only_what_it_connects(self):
        def graph(**loader):
            return {
                "main": {"class_type": "PromptEnvy", "inputs": dict(seed=6, broadcast=True, adapter=["base", 0])},
                "base": dict(class_type="EnvyLoadAdapter", inputs={"model": ["ckpt", 0], "clip": ["ckpt", 1]}),
                "own": dict(class_type="EnvyLoadAdapter", inputs=loader),
                "1": client("Detail", "eyes, <lora:b:0.2:0.7>", adapter=["own", 0]),
                "out": dict(class_type="EnvyAdaptationLoader", inputs={"adapter": ["1", 4]}),
            }
        prompt = graph(clip=["other", 0])
        prepare({"prompt": prompt})
        self.assertEqual(prompt["own"]["inputs"], {"clip": ["other", 0], "adapter": ["base", 0]})
        prompt["1"]["inputs"]["adapter"], = self.source(clip="other clip", adapter=self.base)
        self.assertEqual(self.unpack(emit(prompt["1"])[-1])[:2], ("main/b.pt:0.2", "other clip/b.pt:0.7"))
        # The other way round, its own model keeps the Director's CLIP.
        prompt = graph(model=["mine", 0])
        prepare({"prompt": prompt})
        self.assertEqual(prompt["own"]["inputs"], {"model": ["mine", 0], "adapter": ["base", 0]})
        prompt["1"]["inputs"]["adapter"], = self.source("mine", adapter=self.base)
        self.assertEqual(self.unpack(emit(prompt["1"])[-1])[:2], ("mine/b.pt:0.2", "clip/b.pt:0.7"))
        # With both there is nothing left to take, and a standalone client takes nothing.
        for change in (dict(model=["mine", 0], clip=["other", 0]), dict(clip=["other", 0])):
            prompt = graph(**change)
            if "model" not in change:
                prompt["1"]["inputs"]["mode"] = "Standalone"
            prepare({"prompt": prompt})
            self.assertNotIn("adapter", prompt["own"]["inputs"])
        # A chain is filled at its start.
        prompt = graph(vae=["vae", 0], adapter=["first", 0])
        prompt["first"] = dict(class_type="EnvyLoadAdapter", inputs={"clip": ["other", 0]})
        prepare({"prompt": prompt})
        self.assertEqual(prompt["first"]["inputs"]["adapter"], ["base", 0])
        # The Director's own route never takes from itself.
        prompt = graph(clip=["other", 0])
        prompt["main"]["inputs"]["adapter"] = ["own", 0]
        prepare({"prompt": prompt})
        self.assertNotIn("adapter", prompt["own"]["inputs"])
        with self.assertRaisesRegex(ValueError, "Connect a model"):
            self.source(clip="clip")

    def test_loader_shared_by_two_directors(self):
        prompt = {"own": dict(class_type="EnvyLoadAdapter", inputs={"clip": ["other", 0]})}
        for key, name in (("a", "One"), ("b", "Two")):
            prompt["main" + key] = {"class_type": "PromptEnvy",
                                    "inputs": dict(seed=6, broadcast=True, director=name, adapter=["base" + key, 0])}
            for part in "12":
                prompt[key + part] = client("Detail" + part, "eyes", director=name, adapter=["own", 0])
                prompt["out" + key + part] = dict(class_type="EnvyAdaptationLoader", inputs={"adapter": [key + part, 4]})
        prepare({"prompt": prompt})
        self.assertEqual(prompt["own"]["inputs"]["adapter"], ["basea", 0])
        emit(dict(prompt["a2"], inputs=dict(prompt["a2"]["inputs"], adapter=None)))
        with self.assertRaisesRegex(ValueError, "separate Envy Load Adapter"):
            emit(prompt["b1"])

    def test_chaining_and_model_only(self):
        generate = package.PromptEnvy().generate
        first = generate("old, <lora:a:1>", "", 0, False, True, adapter=self.base)[6]
        chain, = self.source("second", adapter=first)
        second = generate("new", "<lora:b:0.3>", 0, False, True, adapter=chain)[6]
        with patch("promptenvy.lora.loras.announce") as log:
            loaded = self.unpack(second, unique_id="4")
            log.assert_not_called()
            logged = self.unpack(second, unique_id="4", display_loras=True)
            self.assertEqual(logged["ui"]["promptenvy_load_log"], [call.args[0] for call in log.call_args_list])
            self.assertEqual([call.args[0] for call in log.call_args_list],
                             ["loaded: a.pt:1.0", "loaded: b.pt:0.3"])
        self.assertEqual(loaded["ui"]["promptenvy_applied"], ["a.pt", "b.pt"])
        self.assertEqual(loaded["result"][0], "second/a.pt:1.0/b.pt:0.3")
        self.assertEqual(loaded["result"][2], ("clip/a.pt:1.0/b.pt:0.3", "new"))
        self.assertEqual(self.unpack(first, "negative")[2], ("clip/a.pt:1.0", ""))
        model_only = generate("<lora:a:1>", "", 0, False, False, adapter=self.source("raw")[0])[6]
        self.assertEqual(self.unpack(model_only), ("raw/a.pt:1.0", None, None))
        with self.assertRaisesRegex(ValueError, "Envy Load Adapter"):
            self.unpack(None)

    def test_reference_images(self):
        generate = package.PromptEnvy().generate
        source, = self.source("main", "clip", vae="vae")
        with patch("promptenvy.comfy_nodes.references.encode", return_value="with images") as encode:
            plan = generate("sky, <lora:a:1>", "blur", 0, False, False, adapter=source, image="one", image_2="two")[6]
            self.assertEqual(self.unpack(plan), ("main/a.pt:1.0", "clip/a.pt:1.0", "with images"))
            encode.assert_called_once_with("clip/a.pt:1.0", "sky", ("one", "two"), "vae")
            # References describe what to draw, so the negative prompt is encoded as plain text.
            self.assertEqual(self.unpack(plan, "negative")[2], ("clip/a.pt:1.0", "blur"))
            # A chained adapter keeps the images and VAE unless the next prompt brings its own.
            chain, = self.source("second", adapter=plan)
            for pictures, expected in (({}, ("one", "two")), ({"image_2": "three"}, ("three",))):
                self.unpack(generate("sea", "", 0, False, False, adapter=chain, **pictures)[6])
                self.assertEqual(encode.call_args.args[2:], (expected, "vae"))
            encode.reset_mock()
            self.unpack(generate("sea", "", 0, False, False, adapter=self.base)[6])
            encode.assert_not_called()
            # The style reference LoRA runs without a VAE, but much of the style is lost.
            for tag, vae, warned in (("krea2/krea2_style_reference", None, True), ("krea2/krea2_style_reference", "vae", False),
                                     ("krea2/painted_style", None, False)):
                source, = self.source("main", "clip", vae=vae)
                plan = generate(f"sky, <lora:{tag}:1>", "", 0, False, False, adapter=source, image="one")[6]
                with patch("promptenvy.lora.loras.caution"), patch("promptenvy.comfy_nodes.adapters.caution") as caution:
                    loaded = self.unpack(plan, unique_id="4")
                    self.assertEqual(caution.called, warned)
                    self.assertEqual("promptenvy_warnings" in loaded["ui"], warned)
        with self.assertRaisesRegex(ValueError, "Envy Load Adapter"):
            generate("sky", "", 0, False, False, image="one")
