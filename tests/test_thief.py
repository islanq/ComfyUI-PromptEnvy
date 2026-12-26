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
        self.assertEqual(ThiefReadWidget().read(data, "steps", "INT"), (10,))
        self.assertEqual(ThiefReadWidget().read(data, "bongmath", "BOOLEAN"), (True,))
        self.assertEqual(ThiefReadKSampler().read(data),
                         (859921107085279, 10, 1.5, "linear/euler", "simple", 1.0))
        widgets["steps"] = "20"
        updated = json.dumps({"widgets": [{"name": key, "value": value} for key, value in widgets.items()]})
        data, = ThiefReceiver().read("Main", updated)
        self.assertEqual(ThiefReadWidget().read(data, "steps", "INT"), (20,))
        with self.assertRaisesRegex(ValueError, "no widget"):
            ThiefReadWidget().read(data, "missing", "INT")
        with self.assertRaisesRegex(ValueError, "missing thief"):
            ThiefReceiver().read("Main", '{"error":"missing thief"}')

    def test_automatic_widget_matching(self):
        def source(thief, **widgets):
            return {"thief": thief, "widgets": [{"name": key, "value": value} for key, value in widgets.items()]}
        sampler = dict(seed=42, steps=10, cfg=1, sampler_name="euler", scheduler="simple", denoise=1)
        snapshot = json.dumps({"sources": [source("12:34", **sampler, unique_a=7),
                                           source("56", steps=20, unique_b="sky")]})
        data, = ThiefReceiver().read("", snapshot)
        reader = ThiefReadWidget()
        self.assertEqual(reader.read(data, "unique_a", "INT"), (7,))
        self.assertEqual(reader.read(data, "unique_b", "STRING"), ("sky",))
        # Other duplicated fields never block a unique requested widget.
        with self.assertRaisesRegex(ValueError, "Multiple Thieves.*12:34, 56"):
            reader.read(data, "steps", "INT")
        with self.assertRaisesRegex(ValueError, "No Thief broadcasts"):
            reader.read(data, "missing", "STRING")
        self.assertEqual(ThiefReadKSampler().read(data), (42, 10, 1.0, "euler", "simple", 1.0))
        ambiguous = json.dumps({"sources": [source("12:34", **sampler), source("56", **sampler)]})
        with self.assertRaisesRegex(ValueError, "Multiple Thieves"):
            ThiefReadKSampler().read(ambiguous)
        with self.assertRaisesRegex(ValueError, "No connected Thieves"):
            ThiefReceiver().read("", '{"sources":[]}')

    def test_conversions_preserve_integer_precision(self):
        self.assertEqual(convert("859921107085279", "INT"), 859921107085279)
        self.assertEqual(convert("10.0", "INT"), 10)
        self.assertEqual(convert("0.75", "FLOAT"), .75)
        self.assertFalse(convert("false", "BOOLEAN"))
        self.assertEqual(json.loads(convert('{"a":1}', "JSON")), {"a": 1})
        for kind, value in [("INT", "1.5"), ("FLOAT", "nan"), ("INT", True), ("BOOLEAN", "maybe")]:
            with self.assertRaises(ValueError):
                convert(value, kind)
