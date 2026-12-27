import json
from unittest import TestCase

from test_node import package
from promptenvy.thief import ThiefWidget, ThiefKSampler, ThiefReceiver, ThiefReadWidget, ThiefReadKSampler, convert


class ThiefTests(TestCase):
    def test_sampler_and_widget_snapshot(self):
        widgets = dict(seed=859921107085279, steps=10, cfg=1, sampler_name="linear/euler",
                       scheduler="simple", denoise=1, bongmath=True)
        snapshot = json.dumps({"widgets": [{"name": key, "value": value} for key, value in widgets.items()]})
        self.assertEqual(ThiefKSampler().read("2812", snapshot),
                         (859921107085279, 10, 1.0, "linear/euler", "simple", 1.0))
        self.assertEqual(ThiefWidget().read("2812", "bongmath", "BOOLEAN", snapshot), (True,))
        self.assertEqual(ThiefWidget().check_lazy_status(source=None), [])
        with self.assertRaisesRegex(ValueError, "no widget"):
            ThiefWidget().read("2812", "missing", "STRING", snapshot)
        with self.assertRaisesRegex(ValueError, "missing thief"):
            ThiefWidget().read("2812", "steps", "INT", '{"error":"missing thief"}')

    def test_one_receiver_feeds_multiple_readers(self):
        widgets = dict(seed=859921107085279, steps="10", cfg="1.5", sampler_name="linear/euler",
                       scheduler="simple", denoise=1, bongmath=True)
        snapshot = json.dumps({"widgets": [{"name": key, "value": value} for key, value in widgets.items()]})
        data, = ThiefReceiver().read("Main", snapshot)
        self.assertEqual(ThiefReadWidget().read("steps", "INT", data), (10,))
        self.assertEqual(ThiefReadWidget().read("bongmath", "BOOLEAN", data), (True,))
        self.assertEqual(ThiefReadKSampler().read(data),
                         (859921107085279, 10, 1.5, "linear/euler", "simple", 1.0))
        widgets["steps"] = "20"
        updated = json.dumps({"widgets": [{"name": key, "value": value} for key, value in widgets.items()]})
        data, = ThiefReceiver().read("Main", updated)
        self.assertEqual(ThiefReadWidget().read("steps", "INT", data), (20,))
        with self.assertRaisesRegex(ValueError, "no widget"):
            ThiefReadWidget().read("missing", "INT", data)
        with self.assertRaisesRegex(ValueError, "missing thief"):
            ThiefReceiver().read("Main", '{"error":"missing thief"}')

    def test_widget_connected_directly_to_a_thief(self):
        reader = ThiefReadWidget()
        direct = json.dumps({"widgets": [{"name": "steps", "value": 12}]})
        # The browser captures the Thief's widgets, so the watched node never has to run.
        self.assertEqual(reader.check_lazy_status(snapshot=direct), [])
        self.assertEqual(reader.read("steps", "INT", snapshot=direct), (12,))
        self.assertEqual(reader.check_lazy_status(), ["data"])

    def test_automatic_widget_matching(self):
        def source(thief, **widgets):
            return {"thief": thief, "widgets": [{"name": key, "value": value} for key, value in widgets.items()]}
        sampler = dict(seed=42, steps=10, cfg=1, sampler_name="euler", scheduler="simple", denoise=1)
        snapshot = json.dumps({"sources": [source("12:34", **sampler, unique_a=7),
                                           source("56", steps=20, unique_b="sky")]})
        data, = ThiefReceiver().read("", snapshot)
        reader = ThiefReadWidget()
        self.assertEqual(reader.read("unique_a", "INT", data), (7,))
        self.assertEqual(reader.read("unique_b", "STRING", data), ("sky",))
        # Other duplicated fields never block a unique requested widget.
        with self.assertRaisesRegex(ValueError, "Multiple Thieves.*12:34, 56"):
            reader.read("steps", "INT", data)
        with self.assertRaisesRegex(ValueError, "No Thief broadcasts"):
            reader.read("missing", "STRING", data)
        self.assertEqual(ThiefReadKSampler().read(data), (42, 10, 1.0, "euler", "simple", 1.0))
        ambiguous = json.dumps({"sources": [source("12:34", **sampler), source("56", **sampler)]})
        with self.assertRaisesRegex(ValueError, "Multiple Thieves"):
            ThiefReadKSampler().read(ambiguous)
        with self.assertRaisesRegex(ValueError, "No connected Thieves"):
            ThiefReceiver().read("", '{"sources":[]}')

    def test_regex_fallbacks_and_string_replacements(self):
        try:
            import regex
        except ImportError:
            self.skipTest("Optional regex package unavailable")
        def snapshot(**widgets):
            return json.dumps({"widgets": [{"name": key, "value": value} for key, value in widgets.items()]})
        reader = ThiefReadWidget()
        rules = {"regex": True, "match": [r"^.*_name$", r"^unet_net$"], "replace": [
            {"pattern": r"^.*[\\/]", "replacement": ""},
            {"pattern": r"\.[^./\\]+$", "replacement": ""},
            {"pattern": r"^(.*)$", "replacement": r"model: \1"},
        ]}
        for name in ("checkpoint_name", "diffusion_model_name", "ckpt_name", "unet_net"):
            with self.subTest(name=name):
                self.assertEqual(reader.read(data=snapshot(**{name: r"P:\models\family\my.model.safetensors"}),
                                             widget_name="^missing$", data_type="STRING", rules=json.dumps(rules)), ("model: my.model",))
        preferred = snapshot(ckpt_name="first", checkpoint_name="other")
        self.assertEqual(reader.read("^ckpt_name$", "STRING", preferred, json.dumps({"regex": True, "match": ["_name$"]})), ("first",))
        with self.assertRaisesRegex(ValueError, "matches multiple widgets"):
            reader.read("_name$", "STRING", preferred, '{"regex":true}')
        with self.assertRaisesRegex(ValueError, "No widget matches"):
            reader.read("_name$", "STRING", snapshot(unet_net="model"), '{"regex":true}')
        with self.assertRaisesRegex(ValueError, "Widget regex rule 1 failed"):
            reader.read("[", "STRING", preferred, '{"regex":true}')
        with self.assertRaisesRegex(ValueError, "String replacement rule 1 failed"):
            reader.read("ckpt_name", "STRING", snapshot(ckpt_name="model"),
                        json.dumps({"replace": [{"pattern": "(model)", "replacement": r"\2"}]}))
        # String-only cleanup must not change other requested datatypes.
        self.assertEqual(reader.read("steps", "INT", snapshot(steps=10), json.dumps(rules | {"regex":False})), (10,))
        auto = json.dumps({"sources":[
            {"thief":"12:34", "widgets":[{"name":"ckpt_name", "value":"yes"}]},
            {"thief":"56", "widgets":[{"name":"seed", "value":123}]},
        ]})
        self.assertEqual(reader.read("_name$", "STRING", auto, '{"regex":true}'), ("yes",))

    def test_conversions_preserve_integer_precision(self):
        self.assertEqual(convert("859921107085279", "INT"), 859921107085279)
        self.assertEqual(convert("10.0", "INT"), 10)
        self.assertEqual(convert("0.75", "FLOAT"), .75)
        self.assertFalse(convert("false", "BOOLEAN"))
        self.assertEqual(json.loads(convert('{"a":1}', "JSON")), {"a": 1})
        for kind, value in [("INT", "1.5"), ("FLOAT", "nan"), ("INT", True), ("BOOLEAN", "maybe")]:
            with self.assertRaises(ValueError):
                convert(value, kind)
