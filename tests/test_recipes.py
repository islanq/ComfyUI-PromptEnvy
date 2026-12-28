import json
from unittest import TestCase
from test_node import package
from promptenvy.api import previews
from promptenvy.prompts.recipes import parse, run


class RecipeTests(TestCase):
    def test_dry_run_matches_execution(self):
        plan = dict(positive=[dict(type="underscores"), dict(type="dedupe")],
                    negative=[dict(type="ban", a="blur")])
        data = dict(positive="{blue_sky|blue_sky}, blue sky, <lora:my_style:1>",
                    negative="blur, glow", cleanup=True, seed=2, recipe=json.dumps(plan))
        result = previews.preview(dict(data, dryRun=True))
        self.assertEqual(result["trace"]["positive"], [
            "blue_sky, blue sky, <lora:my_style:1>", "blue sky, blue sky, <lora:my_style:1>",
            "blue sky, <lora:my_style:1>"])
        generate = package.PromptEnvy().generate
        self.assertEqual(generate(**data, locked=False)[:2], (result["positive"], "glow"))
        self.assertEqual(generate(**data, locked=True)[0], data["positive"])
        data["cleanup"] = False
        self.assertEqual(generate(**data, locked=False)[1], "blur, glow")

    def test_steps(self):
        text = "# note\nred ,, (x, y:1.500), dark  sky, cat"
        steps = [dict(type="comments"), dict(type="spacing"), dict(type="weights"),
                 dict(type="replace", a="red", b="blue"), dict(type="ban", a="cat", enabled=False),
                 dict(type="clamp", a="0.5", b="1.3"), dict(type="order", a="cat\nblue")]
        self.assertEqual(run(text, steps), "cat, blue, (x, y:1.3), dark sky")

    def test_validation(self):
        for bad in ("{}", "null", '{"positive":[{"type":"unknown"}],"negative":[]}'):
            with self.assertRaises(ValueError):
                parse(bad)
        with self.assertRaises(ValueError):
            run("cat", [dict(type="clamp", a="2", b="1")])

    def test_regex(self):
        try:
            import regex
        except ImportError:
            self.skipTest("Optional regex package unavailable")
        self.assertEqual(run("cat42", [dict(type="regex", a=r"(cat)\d+", b=r"\1")]), "cat")

    def test_keep_list_and_target_weight(self):
        steps = [dict(type="ban", a="cat, dog, mist", b=" CAT, Mist "),
                 dict(type="weights", a=" 1.20 ")]
        text = "cat, dog, mist, (sky:0.8), (sun:1.5), <lora:film:0.7>"
        self.assertEqual(run(text, steps), "cat, mist, (sky:1.2), (sun:1.2), <lora:film:0.7>")
        self.assertEqual(run("(a:1.50)", [dict(type="weights", a="")]), "(a:1.5)")
        self.assertEqual(run("(a:1.50)", [dict(type="weights", a="0")]), "(a:0)")
        with self.assertRaisesRegex(ValueError, "numeric target"):
            run(text, [dict(type="weights", a="NaN")])
