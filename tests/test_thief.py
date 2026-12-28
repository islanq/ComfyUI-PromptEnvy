import json
import sys
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from test_node import package
from promptenvy.comfy_nodes.thief import ThiefWidget, ThiefKSampler, ThiefReceiver, ThiefReadWidget, ThiefReadKSampler, convert


class ThiefTests(TestCase):
    def assertEmpty(self, message, expected, read, *args, **kwargs):
        """The workflow goes on with an empty value and one warning."""
        with self.assertLogs(level="WARNING") as logs:
            result, = read(*args, **kwargs)
        self.assertEqual((type(result), result), (type(expected), expected))
        self.assertEqual(len(logs.output), 1)
        self.assertRegex(logs.output[0], message)

    def test_sampler_and_widget_snapshot(self):
        widgets = dict(seed=859921107085279, steps=10, cfg=1, sampler_name="linear/euler",
                       scheduler="simple", denoise=1, bongmath=True)
        snapshot = json.dumps({"widgets": [{"name": key, "value": value} for key, value in widgets.items()]})
        self.assertEqual(ThiefKSampler().read("2812", snapshot),
                         (859921107085279, 10, 1.0, "linear/euler", "simple", 1.0))
        self.assertEqual(ThiefWidget().read("2812", "bongmath", "BOOLEAN", snapshot), (True,))
        self.assertEqual(ThiefWidget().check_lazy_status(source=None), [])
        self.assertEmpty("no widget", "", ThiefWidget().read, "2812", "missing", "STRING", snapshot)
        self.assertEmpty("missing thief", 0, ThiefWidget().read, "2812", "steps", "INT", '{"error":"missing thief"}')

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
        self.assertEmpty("no widget", 0, ThiefReadWidget().read, "missing", "INT", data)
        # The receiver hands a missing source on, so the reader can name the widget it wanted.
        data, = ThiefReceiver().read("Main", '{"error":"missing thief."}')
        self.assertEmpty(r"'steps' as INT\. missing thief\. Continuing with 0\.", 0, ThiefReadWidget().read, "steps", "INT", data)

    def test_unreadable_widgets_do_not_stop_the_workflow(self):
        read = ThiefReadWidget().read
        snapshot = json.dumps({"widgets": [{"name": "steps", "value": "many"}, {"name": "cfg", "value": 4}]})
        for kind, expected in (("STRING", ""), ("JSON", "null"), ("INT", 0), ("FLOAT", 0.0), ("BOOLEAN", False)):
            self.assertEmpty("no widget named 'missing'", expected, read, "missing", kind, snapshot)
        self.assertEmpty("whole integer", 0, read, "steps", "INT", snapshot)
        for broken in (None, "", "not json", "[]", "{}", '{"widgets":[{}]}', object()):
            with self.subTest(broken=broken):
                self.assertEmpty("Could not read 'steps'", "", read, "steps", "STRING", broken)
        for rules in ("[]", "{", '{"replace":null}'):
            self.assertEmpty("Could not read 'cfg'", "", read, "cfg", "STRING", snapshot, rules)
        # Replacements only apply to text that was read.
        self.assertEmpty("no widget", "", read, "missing", "STRING", snapshot,
                         '{"replace":[{"pattern":"^(.*)$","replacement":"model: "}]}')

    def test_sampler_settings_fall_back_to_working_defaults(self):
        defaults = (0, 20, 8.0, "euler", "simple", 1.0)
        with self.assertLogs(level="WARNING") as logs:
            self.assertEqual(ThiefReadKSampler().read('{"error":"missing thief"}'), defaults)
            # Settings that can be read are kept.
            self.assertEqual(ThiefReadKSampler().read(json.dumps({"widgets": [
                {"name": "seed", "value": 7}, {"name": "steps", "value": "many"}, {"name": "scheduler", "value": "karras"},
            ]})), (7, 20, 8.0, "euler", "karras", 1.0))
        self.assertEqual(len(logs.output), 2)

    def test_warning_reaches_the_tab_that_queued(self):
        server = SimpleNamespace(client_id="tab", send_sync=Mock())
        module = SimpleNamespace(PromptServer=SimpleNamespace(instance=server))
        with patch.dict(sys.modules, server=module), self.assertLogs(level="WARNING"):
            ThiefReadWidget().read("missing", "STRING", '{"widgets":[]}', unique_id="12:34")
        (event, detail, client), _ = server.send_sync.call_args
        self.assertEqual((event, client), ("promptenvy-warning", "tab"))
        self.assertEqual(detail["message"], "Envy Thief (node 12:34): Could not read 'missing' as STRING. "
                         "The Thief source has no widget named 'missing'. Continuing with \"\".")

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
        self.assertEmpty("Multiple Thieves.*12:34, 56", 0, reader.read, "steps", "INT", data)
        self.assertEmpty("No Thief broadcasts", "", reader.read, "missing", "STRING", data)
        self.assertEqual(ThiefReadKSampler().read(data), (42, 10, 1.0, "euler", "simple", 1.0))
        ambiguous = json.dumps({"sources": [source("12:34", **sampler), source("56", **sampler)]})
        with self.assertLogs(level="WARNING") as logs:
            ThiefReadKSampler().read(ambiguous)
        self.assertRegex(logs.output[0], "Multiple Thieves")
        self.assertEmpty("No connected Thieves", 0, reader.read, "steps", "INT", '{"sources":[]}')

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
        self.assertEmpty("matches multiple widgets", "", reader.read, "_name$", "STRING", preferred, '{"regex":true}')
        self.assertEmpty("No widget matches", "", reader.read, "_name$", "STRING", snapshot(unet_net="model"), '{"regex":true}')
        self.assertEmpty("Widget regex rule 1 failed", "", reader.read, "[", "STRING", preferred, '{"regex":true}')
        # A broken replacement is skipped and the text that was read is kept.
        self.assertEmpty("Skipped string replacement rule 1", "a model", reader.read, "ckpt_name", "STRING", snapshot(ckpt_name="model"),
                         json.dumps({"replace": [{"pattern": "(model)", "replacement": r"\2"}, {"pattern": "^", "replacement": "a "}]}))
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
