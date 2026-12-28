import json
import random
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from test_node import package
from promptenvy.scripting import microscript, script_civitai as api
from promptenvy.api import previews, prompt_queue
from promptenvy.prompts.engine import resolve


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
            self.assertEqual(previews.preview(dict(positive=expr, negative="", seed=5, cleanup=False))["positive"], text)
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

    def test_integer_and_comments(self):
        text = "{rand.int(-5, 5)}"
        self.assertEqual(resolve(text, 42, {}), str(random.Random(42).randint(-5, 5)))
        self.assertEqual(resolve("{rand.int(4,4)}", 7, {}), "4")
        for bad in ("2.5,4", "4,3", "a,3"):
            with self.assertRaises(ValueError):
                resolve("{rand.int(" + bad + ")}", 0, {})
        with patch.object(api, "random_prompt") as request:
            template = "  # {api.civitai.getRandomPrompt(krea2)}\r\n# {{@missing}} __missing__\n# " + text + "\n" + text
            result = previews.preview(dict(positive=template, negative="blue #123", seed=42, cleanup=False))
            self.assertEqual(result["positive"], resolve(text, 42, {}))
            self.assertEqual(result["negative"], "blue #123")
            request.assert_not_called()

    def test_functions_document(self):
        from promptenvy.scripting import user_functions
        with patch.dict(microscript.FUNCTIONS):
            user_functions.load(microscript.FUNCTIONS, user_functions.FILE.with_name("functions.example.txt"))
            self.assertEqual(resolve("{user.strength(2.165,2.165)}", 7, {}), "2.17")
            self.assertEqual(resolve("{user.scene(fog, sky)}", 7, {}), "fog in sky")
            self.assertEqual(resolve("{user.dice(6)}", 7, {}), resolve("{rand.int(1,6)}", 7, {}))
            self.assertIn(dict(name="user.dice", params=["sides"]), microscript.suggestions()["functions"])

    def test_document_validation(self):
        from promptenvy.scripting import user_functions
        with TemporaryDirectory() as tmp, patch.dict(microscript.FUNCTIONS):
            path = Path(tmp) / "functions.txt"
            for body in ("import os", "def bad(): return open('file')", "def bad(x): return x.attr",
                         "def bad(): return user.bad()", "def bad(x): return rand.int(x)"):
                path.write_text("def ok(): return 1\n" + body)
                with self.assertRaises((ValueError, TypeError)):
                    user_functions.load(microscript.FUNCTIONS, path)
                self.assertNotIn("user.ok", microscript.FUNCTIONS)

    @patch.object(api.community, "_get")
    def test_local_script_arguments(self, get):
        text = "{api.civitai.getRandomPrompt(krea2, man, {close-up|wide shot})}"
        get.return_value = {"items": [dict(baseModel="Krea 2", browsingLevel=1, type="image",
            tags=[{"id": n} for n in (1788, 5232, 162276)], meta={"prompt": "matched"})]}
        for seed, shot in [(1, 1788), (2, 162276)]:
            self.assertEqual(resolve(text, seed, {}, order="Local text first"), "matched")
            query = parse_qs(urlsplit(get.call_args.args[0]).query)
            self.assertEqual(query["tags"], [",".join(map(str, sorted([5232, shot])))])
        self.assertEqual(get.call_count, 2)
        for order in ("Local text first", "Functions first", "As written"):
            self.assertEqual(resolve("{text.concat(__scene__, {a|a})}", 7, {}, order=order,
                                     overrides={"scene": ["blue, sky"]}), "blue, skya")
            self.assertEqual(resolve("{round(rand.float({2|2},2))}", 7, {}, order=order), "2.0")
            self.assertEqual(resolve("{1::ok|0::" + text + "}", 7, {}, order=order), "ok")
        self.assertEqual(get.call_count, 2)

    def test_resolution_priority(self):
        for order in ("Local text first", "Functions first", "As written"):
            for text in ("{rand.int(1,9)} {a|b}", "{a|b} {rand.int(1,9)}"):
                rng = random.Random(8)
                local = order == "Local text first" or (order == "As written" and text.startswith("{a"))
                if local:
                    letter = rng.choices("ab")[0]
                digit = str(rng.randint(1, 9))
                if not local:
                    letter = rng.choices("ab")[0]
                expected = text.replace("{a|b}", letter).replace("{rand.int(1,9)}", digit)
                self.assertEqual(resolve(text, 8, {}, order=order), expected)
            self.assertEqual(resolve('{text.concat(sky)} {if sky?yes|no}', 4, {}, order=order), "sky yes")

    @patch.object(api.community, "_get")
    def test_civitai_chain_info(self, get):
        lora = {"type":"lora", "modelVersionId":12, "weight":0.65}
        item = dict(id=111, url="https://example.org/image.jpg", width=640, height=480,
                    type="image", baseModel="Krea 2", browsingLevel=1,
                    tags=[{"id":8447}, {"id":111763}], stats={"likes":10},
                    meta={"prompt":"blue sky", "civitaiResources":[lora]})
        get.return_value = {"items":[dict(item, browsingLevel=2), item]}
        text = '{api.civitai.max_results(150).sort(Newest).some_other_param("x&y").getRandomPrompt(krea2, sky)}'
        negative = '{api.civitai.family(krea2).tags(sky).param(period, Week).fetchUrl()}'
        for _ in range(2):
            result = package.PromptEnvy().generate(text, negative, 13, False, False)
            reader = package.EnvyInfo()
            fields = dict(zip(reader.RETURN_NAMES, reader.read(result[7]), strict=True))
            self.assertEqual(result[:2], ("blue sky", "blue sky"))
            self.assertEqual(fields["source_url"], item["url"])
            self.assertEqual(fields["source_resolution"], "640x480")
            self.assertEqual(json.loads(fields["source_loras"]), [lora])
            self.assertEqual(json.loads(fields["source_tags"]), item["tags"])
            self.assertEqual(fields["loras"], "")
            sources = json.loads(fields["api_sources"])
            self.assertEqual([s["side"] for s in sources], ["positive","negative"])
            self.assertEqual(sources[0]["image"], item)
            self.assertEqual(json.loads(fields["all_info"])["api_sources"],sources)
        self.assertEqual(get.call_count, 2)
        a,b = [parse_qs(urlsplit(call.args[0]).query) for call in get.call_args_list]
        self.assertEqual((a["limit"],a["sort"],a["some_other_param"]), (["150"],["Newest"],["x&y"]))
        self.assertEqual((b["limit"],b["period"]), (["200"],["Week"]))

    @patch.object(api.community, "_get")
    def test_civitai_scope(self, get):
        for invalid in ("limit(201)", "max_results(0)", "browsingLevel(31)", "param(api_key, nope)",
                        "url(other)", "getRandomPrompt(krea2).sort(Newest)"):
            with self.assertRaises(ValueError):
                resolve("{api.civitai." + invalid + "}", 1, {})
        default = "{api.civitai.max_results(150)}"
        self.assertEqual(resolve(default, 1, {}), "")
        get.assert_not_called()
        get.return_value = {"items":[dict(type="image", baseModel="Krea 2", browsingLevel=1,
                                         meta={"prompt":"sky"})]}
        call = "{api.civitai.getRandomPrompt(krea2)}"
        self.assertEqual(resolve(default + call, 1, {}), "sky")
        self.assertEqual(resolve(call, 1, {}), "sky")
        self.assertEqual([parse_qs(urlsplit(c.args[0]).query)["limit"] for c in get.call_args_list],
                         [["150"],["200"]])

    @patch.object(api.community, "_get")
    def test_endpoint_images(self, get):
        get.return_value = {"metadata":{"nextCursor":"feed:test+1"}, "items":[
            dict(type="image", baseModel="Krea 2", browsingLevel=1, tags=[{"id":8447}], meta={"prompt":"sky"})]}
        def query(expr):
            sources = []
            self.assertEqual(resolve(expr, 5, {}, sources=sources), "sky")
            self.assertEqual(sources[0]["nextCursor"], "feed:test+1")
            return parse_qs(urlsplit(get.call_args.args[0]).query)
        prefix = "{api.civitai.images."
        native = query(prefix + "fetchUrl()}")
        self.assertEqual((native["limit"], native["sort"], native["period"]),
                         (["50"], ["Most Reactions"], ["AllTime"]))
        self.assertNotIn("baseModels", native)
        self.assertNotIn("page", native)
        custom = query(prefix + "limit(150)}" + prefix + "page(2).modelId(7).getRandomPrompt(krea2, sky)}")
        self.assertEqual((custom["modelId"],custom["page"],custom["limit"],custom["sort"]),
                         (["7"],["2"],["150"],["Most Collected"]))
        self.assertEqual(custom["tags"],["8447"])
        cursor = query(prefix + 'cursor("feed:test+1").baseModels("Krea 2").sort(Oldest).fetchUrl()}')
        self.assertEqual(cursor["cursor"], ["feed:test+1"])
        self.assertEqual(cursor["baseModels"], ["Krea 2"])
        self.assertEqual(cursor["limit"], ["50"])
        for bad in ("limit(201)", "page(0)", "userId(1.5)", "period(Never)", "sort(Bad)",
                    "param(page, zero)", "withMeta(false)", "browsingLevel(31)", "nsfw(true)"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                resolve(prefix + bad + ".fetchUrl()}", 1, {})
        self.assertEqual(get.call_count, 3)

    def test_schema_drives_new_fields(self):
        with patch.dict(api.SPEC["parameters"], {"example": dict(type="integer", min=2, default=3)}):
            fields = {f["name"]: f for f in microscript.suggestions()["functions"]}
            self.assertEqual(fields["api.civitai.images.example"]["choices"], ["3"])
            self.assertNotIn("api.civitai.images.nsfw", fields)
            self.assertEqual(api.provider_schema.defaults(api.SPEC, "fetchUrl")["example"], 3)
            with self.assertRaises(ValueError):
                resolve("{api.civitai.images.example(1)}", 1, {})

    @patch.object(api.community, "_get")
    def test_debug_and_locked_sources(self, get):
        item = dict(id=123, url="https://example.org/sky.png", type="image", browsingLevel=1,
                    baseModel="Krea 2", meta={"prompt":"sky"})
        get.return_value = {"items":[item, dict(item, id=456, browsingLevel=8)]}
        fields = dict(positive="{api.civitai.images.getRandomPrompt(krea2)}", negative="", seed=1, cleanup=False)
        with patch.object(api, "_recent", type(api._recent)()), patch.object(
                api.script_settings, "settings", return_value=("secret", "PG", "me")) as settings:
            preview = previews.preview(dict(fields, includePicks=True))
            self.assertFalse(api.last_response()["cached"])
            self.assertEqual(api.last_response()["items"], [item])
            self.assertNotIn("secret", json.dumps(api.last_response()))
            branch = package.SeedPreview().preview_branch(**fields, locked=False)
            self.assertEqual(json.loads(branch["ui"]["envy_preview"][0])["api_sources"], preview["api_sources"])
            self.assertTrue(api.last_response()["cached"])
            settings.return_value = ("secret", "PG", "other")
            self.assertIsNone(api.last_response())
            settings.return_value = ("secret", "PG", "me")
            with patch.object(api.time, "monotonic", return_value=10**12):
                self.assertIsNone(api.last_response())
        props = dict(promptEnvyLockedText=preview, promptEnvyApiSources=preview["api_sources"])
        workflow = dict(nodes=[dict(id=7, type="PromptEnvy", properties=props)])
        inputs = dict(fields, positive="sky", locked=True)
        queue = dict(prompt={"7":dict(class_type="PromptEnvy", inputs=inputs)},
                     extra_data=dict(extra_pnginfo=dict(workflow=workflow)))
        prompt_queue.prepare_queue(queue, lambda *args: None)
        info = package.PromptEnvy().generate(**inputs)[7]
        result = package.EnvyInfo().read(info)
        self.assertEqual(json.loads(result[18])["api_sources"][0]["image"], item)
        self.assertEqual(result[19], item["url"])
        inputs["positive"] = "unrelated"
        prompt_queue.bind_locked_sources(queue)
        self.assertNotIn("api_snapshot", inputs)
        get.assert_called_once()

    @patch.object(api.community, "_get")
    def test_debug_missing_prompt(self, get):
        item = dict(type="image", browsingLevel=1, id=5)
        get.return_value = {"items":[item, dict(item, browsingLevel=None)]}
        with self.assertRaisesRegex(ValueError, "No public prompts"):
            resolve("{api.civitai.images.fetchUrl()}", 1, {})
        debug = api.last_response()
        self.assertEqual((debug["returned"], debug["eligible"], debug["items"]), (2, 0, [item]))
        self.assertNotIn("selected", debug)
