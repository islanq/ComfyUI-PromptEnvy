import json
from unittest import TestCase
from unittest.mock import patch

from test_node import package
from promptenvy.api import previews
from promptenvy.comfy_nodes.conditions import Condition, evaluate


class ConditionTests(TestCase):
    def setUp(self):
        self.rule = dict(source="text", operator="whole phrase", query="portrait", key="",
                         invert=False, true_index=3, false_index=7)

    def check(self, **edits):
        return evaluate(**{**self.rule, **edits})

    def test_text_and_signals(self):
        self.assertEqual(self.check(text="PORTRAIT, skin")[:2], (True, 3))
        self.assertEqual(self.check(text="portraiture")[:2], (False, 7))
        self.assertFalse(self.check(text="<lora:portrait:1>")[0])
        self.assertTrue(self.check(text="portraiture", invert=True)[0])
        result = Condition().check(**self.rule, text="portrait")
        self.assertEqual(result["ui"]["promptenvy_branch"], [result["result"][2]])

    def test_stack(self):
        self.rule.update(source="active LoRA", query="xl/portrait", operator="contains")
        self.assertTrue(self.check(text=r"<lora:XL\portrait:-0.4>")[0])
        self.assertFalse(self.check(text="<lora-off:xl/portrait:1>, <lora:xl/portrait:0>")[0])
        self.assertTrue(self.check(lora_stack=[("xl/portrait", 0, 1)])[0])
        self.assertFalse(self.check(lora_stack=[], text="<lora:xl/portrait:1>")[0])

    def test_director_and_wildcards(self):
        settings = dict(family="Krea2", definitions=[dict(name="Shot", template="portrait")])
        source = dict(positive="{{Shot}}, __lighting__", negative="", seed=3, cleanup=False, locked=False,
                      macros="{}", recipe="", broadcast=True, variables=json.dumps(settings))
        metadata = package.PromptEnvy().generate(**source)[2]
        self.assertTrue(self.check(source="variable", key="Shot", metadata=metadata)[0])
        self.assertTrue(self.check(source="model family", query="krea2", metadata=metadata)[0])
        self.assertFalse(self.check(source="negative wildcard", operator="present", metadata=metadata)[0])
        self.rule.update(source="positive wildcard", key="lighting", operator="present")
        self.assertTrue(previews.test_condition(dict(rule=self.rule, upstream=source, links={"metadata":2}))[0])
        with self.assertRaises(ValueError):
            self.check(source="variable", key="Missing", metadata=metadata)

    def test_history_threshold(self):
        self.rule.update(source="history matches", operator="at least", query="2")
        self.assertEqual(self.check(history_count="2")[:2], (True, 3))
        self.assertEqual(self.check(history_count="1")[:2], (False, 7))
        with self.assertRaises(ValueError):
            self.check()

    def test_numeric(self):
        with patch("promptenvy.prompts.counter.counts", return_value=[{"tokens":76}]) as count:
            self.assertTrue(self.check(source="CLIP-L tokens", operator="at least", query="76",
                                       text="sky, <lora:light:1>")[0])
            count.assert_called_once_with(["sky"])
        with self.assertRaises(ValueError):
            self.check(query="", operator="contains")

    def test_lazy_switches(self):
        for kind in ("IMAGE","LATENT","MODEL","CONDITIONING","CLIP","STRING","LORA_STACK"):
            switch = package.NODE_CLASS_MAPPINGS["PromptEnvySwitch" + kind]()
            self.assertTrue(switch.INPUT_TYPES()["required"]["if_false"][1]["lazy"])
            self.assertEqual(switch.RETURN_TYPES, (kind,))
            self.assertEqual(switch.check_lazy_status(True), ["if_true"])
            self.assertEqual(switch.check_lazy_status(False), ["if_false"])
            self.assertEqual(switch.check_lazy_status(False, if_false=""), [])
            self.assertEqual(switch.select(True, if_true="a"), ("a",))
            self.assertEqual(switch.select(False, if_false="b"), ("b",))
