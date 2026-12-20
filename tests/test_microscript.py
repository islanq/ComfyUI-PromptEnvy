import random
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from test_node import package
from promptenvy import microscript, script_civitai as api
from promptenvy.engine import resolve


class Scripts(TestCase):
    def setUp(self):
        self.cache = patch.object(api, "_cache", {})
        self.cache.start()
        self.addCleanup(self.cache.stop)

    def test_nested(self):
        rng = random.Random(42)
        expected = f"{rng.uniform(2,4)} / {round(rng.uniform(2,4),2)}"
        text = "{rand.float(2,4)} / {round(rand.float(2,4))}"
        self.assertEqual(resolve(text, 42, {}), expected)
        self.assertEqual(resolve("{round(2.1655516)}", 7, {}), "2.17")
        self.assertEqual(resolve("__test__", 4, {}, overrides={"test": ["{round(2.1655516,3)}"]}), "2.166")
        self.assertEqual(resolve("{literal} {{word}}", 0, {"word": "sky"}), "{literal} sky")
        self.assertEqual(package.PromptEnvy().generate(text, "", 7, False, True)[0], text)

    def test_registration(self):
        with patch.dict(microscript.FUNCTIONS):
            microscript.register("text.upper", lambda rng, value: value.upper())
            self.assertEqual(resolve('{text.upper("blue, sky")}', 2, {}), "BLUE, SKY")

    def test_rejected(self):
        for expr in ["os.system(x)", "round(1,2,3)", "rand.float(4,2)", "round(1e999)",
                     "round(3) + 4", "round(" * 14 + "3" + ")" * 14, "rand.float(,2)"]:
            with self.subTest(expr=expr), self.assertRaises(ValueError):
                resolve("{" + expr + "}", 2, {})

    def test_csv(self):
        self.assertEqual(api.tag_ids(["sky", "outdoors", "SKY"]), (8447, 111763))
        with TemporaryDirectory() as tmp, patch.object(api, "CUSTOM", Path(tmp) / "tags.csv"):
            api.CUSTOM.write_text("rank,id,name,total_count,krea2_count,krea2_turbo_count\n1,44,extra tag,1,0,1\n",
                                  encoding="utf-8-sig")
            self.assertEqual(api.tag_ids(["extra_tag"]), (44,))

    @patch.object(api.community, "_get")
    def test_all_tags_and_literal_result(self, get):
        text = "clouds __missing__ {round(9.99,0)}"
        valid = dict(baseModel="Krea 2 Turbo", browsingLevel=1, type="image",
                     tags=[{"id": 8447}, {"id": 111763}], meta={"prompt":text})
        get.return_value = {"items": [valid, valid, dict(valid, tags=[{"id":8447}]),
                                      dict(valid, browsingLevel=2), dict(valid, baseModel="Other")]}
        for tags in ("sky, outdoors", "111763, 8447"):
            expr = "{api.civitai.getRandomPrompt(krea2, " + tags + ")}"
            self.assertEqual(package.preview(dict(positive=expr, negative="", seed=5, cleanup=False))["positive"], text)
        get.assert_called_once()
        query = parse_qs(urlsplit(get.call_args.args[0]).query)
        self.assertEqual(query["tags"], ["8447,111763"])
        self.assertEqual(query["baseModels"], ["Krea 2,Krea 2 Turbo"])
        self.assertEqual(query["withTags"], ["true"])
        self.assertEqual(query["limit"], ["200"])

    @patch.object(api.community, "_get")
    def test_errors_and_lazy_choice(self, get):
        expr = "{api.civitai.getRandomPrompt(krea2, sky)}"
        self.assertEqual(resolve("{1::blue|0::" + expr + "}", 4, {}), "blue")
        with self.assertRaisesRegex(ValueError, "Unknown Civitai tag"):
            resolve(expr.replace("sky", "not_a_real_tag_0000"), 4, {})
        get.assert_not_called()
        get.return_value = {"items": []}
        with self.assertRaisesRegex(ValueError, "No public"):
            resolve(expr, 4, {})
