import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock

from test_node import package
from promptenvy.prompts import snippets
from promptenvy.records.storage import database
from promptenvy.records.history import history


class StorageTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        # Windows can give the temporary folder a short name such as RUNNER~1, and the code returns the full one.
        self.root = Path(tmp.name).resolve()
        self.manager = Mock()
        self.manager.get_request_user_filepath.return_value = str(self.root / "user")
        self.settings = {}
        self.manager.settings.get_settings.return_value = self.settings

    def test_folders(self):
        original = database(self.manager, None, "snippets")
        self.assertEqual(original, self.root / "user/PromptEnvy/snippets.sqlite3")
        snippets.library(original, dict(action="save", item=dict(name="first", text="one")))
        self.settings["PromptEnvy.Storage.SnippetsDirectory"] = "projects/art"
        other = database(self.manager, None, "snippets")
        self.assertEqual(snippets.library(other, dict(action="list"))["items"], [])
        self.assertEqual(database(self.manager, None, "history").parent, original.parent)
        self.settings.clear()
        self.assertEqual(snippets.library(database(self.manager, None, "snippets"),
                                         dict(action="list"))["items"][0]["name"], "first")
        for bad in ("../outside", "/tmp", "C:\\test", "folder/../test", "a//b"):
            self.settings["PromptEnvy.Storage.HistoryDirectory"] = bad
            with self.assertRaises(ValueError):
                database(self.manager, None, "history")

    def test_import_history_with_archived_images(self):
        path = self.root / "history"
        image = dict(filename="a.png", subfolder="", archive="a" * 64)
        context = dict(models=[], loras=[], images=[image])
        history(path, "POST", dict(action="import", filename="h.json",
                                   content=json.dumps([dict(positive="fog", context=context)])))
        exported = history(path, "GET", {"export": "1"})
        self.assertEqual(exported["entries"][0]["context"]["images"], [image])
        copy = self.root / "copy"
        history(copy, "POST", dict(action="import", filename="h.json", content=json.dumps(exported)))
        self.assertEqual(history(copy, "GET", {})["entries"][0]["context"]["images"], [image])

    def test_remove_image(self):
        path = self.root / "history"
        run = "a" * 32
        def post(action, **data):
            return history(path, "POST", dict(action=action, run=run, **data))["updated"]
        images = [dict(filename="a.png", subfolder=""), dict(filename="b.png", subfolder="day")]
        context = dict(models=[], loras=[], images=images)
        history(path, "POST", dict(positive="fog", negative="", seed=1, run=run, locked=False, cleanup=False,
                                   templates=dict(positive="fog", negative="")))
        self.assertTrue(post("context", context=context))
        self.assertTrue(post("remove_image", image=dict(images[0], archive="c" * 64)))
        # The job can report its images again after one was removed.
        self.assertTrue(post("context", context=context))
        self.assertEqual(history(path, "GET", {})["entries"][0]["context"]["images"], images[1:])
        run = "b" * 32
        self.assertFalse(post("remove_image", image=images[1]))

    def test_removed_image_stays_removed_after_client_changes(self):
        path = self.root / "history"
        run = "a" * 32
        image = dict(filename="a.png", subfolder="")
        history(path, "POST", dict(positive="fog", negative="", seed=1, run=run, locked=False, cleanup=False,
                                   templates=dict(positive="fog", negative="")))
        def report(director):
            history(path, "POST", dict(action="context", run=run, context=dict(
                models=[], loras=[], images=[image], snapshot=dict(version=1, director=director))))
        report("Main")
        # A cached output keeps its run ID, so changed settings are saved as a second run.
        report("Other")
        second = history(path, "GET", {})["entries"][0]
        self.assertNotEqual(second["run"], run)
        history(path, "POST", dict(action="remove_image", run=second["run"], image=image))
        report("Other")
        second, first = history(path, "GET", {})["entries"]
        self.assertEqual(second["context"]["images"], [])
        self.assertEqual(first["context"]["images"], [image])

    def test_annotations(self):
        path = self.root / "history"
        history(path, "POST", dict(action="import", filename="h.txt", content="fog"))
        saved = history(path, "GET", {})["entries"][0]
        change = dict(id=saved["id"], run=saved["run"], favorite=True, rating=5, tags=" sky ")
        history(path, "PATCH", change)
        updated = history(path, "GET", {"favorites": "1"})["entries"][0]
        self.assertEqual((updated["favorite"], updated["rating"], updated["tags"]), (1, 5, "sky"))
        for invalid in (dict(rating=6), dict(rating=True), dict(tags="x" * 513), dict(favorite=1), dict(run="x"), dict(id=0)):
            with self.assertRaises(ValueError):
                history(path, "PATCH", dict(change, **invalid))
        with self.assertRaises(ValueError):
            history(path, "DELETE", dict(id=99))

    def test_pages_and_unknown_actions(self):
        path = self.root / "history"
        history(path, "POST", dict(action="import", filename="h.txt", content="\n".join(f"Été {n}" for n in range(21))))
        first = history(path, "GET", {"q": "éTÉ"})
        self.assertEqual((len(first["entries"]), first["more"]), (20, True))
        last = history(path, "GET", {"q": "éTÉ", "offset": "20"})
        self.assertEqual(([row["positive"] for row in last["entries"]], last["more"]), (["Été 0"], False))
        for action in ("unknown", ["import"], None):
            with self.assertRaises(ValueError):
                history(path, "POST", dict(action=action))

    def test_snippet_formats(self):
        path = self.root / "snippets"
        for suffix, content in (("csv", 'name,text,category,favorite\nlight,"red, blue",style,true'),
                                ("jsonl", '{"name":"sky","text":"cloudy"}'),
                                ("txt", "first\nsecond"), ("md", "# art"), ("json", '{"name":"test","text":"ok"}')):
            result = snippets.library(path, dict(action="import", filename="a_" + suffix + "." + suffix, content=content))
            self.assertEqual(result["changed"], 1)
        self.assertEqual(result["items"][0]["text"], "red, blue")
        self.assertIn("first\nsecond", [r["text"] for r in result["items"]])

    def test_preferences(self):
        path = self.root / "votes"
        history(path, "POST", dict(action="import", filename="pairs.csv",
                                   content="positive,seed,rating\na,7,4\nb,7,3\nc,8,2"))
        c, b, a = history(path, "GET", {})["entries"]
        pair = [a["run"], b["run"]]
        def vote(runs, **kwargs):
            return history(path, "POST", dict(action="preference", pair=runs, **kwargs))["winner"]
        self.assertIsNone(vote(pair))
        self.assertEqual(vote(pair, winner=a["run"]), a["run"])
        self.assertEqual(vote(pair[::-1]), a["run"])
        for invalid in ([a["run"], c["run"]], pair[:1] * 2, ["x"*32, b["run"]]):
            with self.assertRaises(ValueError):
                vote(invalid, winner=invalid[0])
        with self.assertRaises(ValueError):
            vote(pair, winner=c["run"])
        vote(pair[::-1], winner=b["run"])
        rows = history(path, "GET", {})["entries"]
        self.assertEqual([row["preferred"] for row in rows], [0, 1, 0])
        self.assertEqual([row["rating"] for row in rows], [2, 3, 4])
        history(path, "DELETE", dict(id=a["id"], run=a["run"]))
        self.assertFalse(any(row["preferred"] for row in history(path, "GET", {})["entries"]))

    def test_history_transfer(self):
        path = self.root / "history"
        def load(target, ext, content):
            return history(target, "POST", dict(action="import", filename="data." + ext, content=content))
        load(path, "csv", 'positive,negative,seed,rating,favorite,tags\n"red, blue",blur,55,4,true,sky')
        load(path, "txt", "cat\ndog")
        load(path, "md", "fox")
        load(path, "jsonl", '{"positive":"moon"}')
        with self.assertRaises(ValueError):
            load(path, "jsonl", '{"positive":"bad"}\n{"positive":"invalid","rating":8}')
        data = history(path, "GET", {"export": "1"})
        self.assertEqual(len(data["entries"]), 5)
        self.assertEqual(history(path, "GET", {"count":"1", "q":"SKY"}), {"count":1})
        self.assertEqual(history(path, "GET", {"count":"1"}), {"count":5})
        run = data["entries"][0]["run"]
        context = dict(models=["base"], clips=["clip_l", "t5"], loras=["style"], images=[dict(filename="out.png", subfolder="day")])
        update = dict(action="context", run=run, context=context)
        self.assertTrue(history(path, "POST", update)["updated"])
        self.assertEqual(history(path, "GET", {"q":"OUT.PNG"})["entries"][0]["rating"], 4)
        with self.assertRaises(ValueError):
            history(path, "POST", dict(update, context={"images":[{"filename":"../bad"}]}))
        data = history(path, "GET", {"export": "1"})
        self.assertEqual(data["entries"][0]["context"], context)
        history(path, "DELETE", dict(id=data["entries"][0]["id"], run=run))
        self.assertFalse(history(path, "POST", update)["updated"])
        other = self.root / "restored"
        self.assertEqual(load(other, "json", json.dumps(data))["changed"], 5)
        self.assertEqual(load(other, "json", json.dumps(data))["changed"], 0)
        self.assertEqual(history(other, "GET", {"export": "1"}), data)

    def test_dashboard(self):
        path = self.root / "stats"
        def summary(**filters):
            return history(path, "GET", dict(dashboard="1", **filters))

        self.assertFalse(summary()["totals"]["prompts"])
        result = package.PromptEnvy().generate("Blue_sky, blue sky, rain, __lighting__", "blur",
                                               7, False, False, unique_id="3")
        ui = result["ui"]
        first = json.loads(ui["promptenvy"][0])
        first.update(run=ui["promptenvy_run"][0], picks=ui["promptenvy_picks"][0],
                     context={"models": ["flux"], "clips": ["t5"], "loras": ["light"]})
        history(path, "POST", first)
        history(path, "PATCH", dict(id=1, rating=5, favorite=True, tags=""))
        second = dict(first, positive="rain", run="b"*32, picks={})
        history(path, "POST", second)
        history(path, "POST", dict(action="preference", pair=[first["run"], second["run"]], winner=first["run"]))
        data = summary(days="7")
        self.assertEqual(data["totals"]["likes"], 1)
        self.assertEqual(data["activity"][-1][1], 2)
        self.assertEqual(data["totals"]["prompts"], 2)
        groups = data["groups"]
        self.assertEqual(groups["tags"][0]["label"], "rain")
        self.assertEqual(groups["tags"][0]["rated"], 1)
        self.assertEqual(groups["models"][0]["uses"], 2)
        self.assertEqual(groups["clips"][0]["uses"], 2)
        self.assertEqual([r["label"] for r in groups["words"]], ["rain"])
        self.assertEqual(groups["picks"][0]["label"], "lighting → " + first["positive"].split(", ")[-1])
        negative = summary(side="negative", order="likes")["groups"]
        self.assertEqual(negative["tags"][0]["label"], "blur")
        self.assertFalse(negative["picks"])
        old = dict(positive="archived", created="2001-01-01 00:00:00")
        history(path, "POST", dict(action="import", filename="old.json", content=json.dumps([old])))
        self.assertEqual(summary()["totals"]["uses"], 2)
        self.assertEqual(summary(days="all")["totals"]["uses"], 3)
        with self.assertRaises(ValueError):
            history(path, "POST", dict(first, picks={"positive":[["bad"]]}))

    def test_history_alternatives(self):
        path = self.root / "phrases"
        def suggest(text, side="positive"):
            return history(path, "POST", dict(action="alternatives", days="all",
                                              text=text, side=side))["options"]

        self.assertEqual(suggest("early morning light"), [])
        rows = [{"positive": "early morning light, forest, river"},
                {"positive": "dawn, forest, river"},
                {"positive": "sunset, river, ocean"},
                {"positive": "early morning light, forest, clouds"}]
        history(path, "POST", dict(action="import", filename="tags.json", content=json.dumps(rows)))
        options = suggest("early morning light, forest")
        self.assertEqual([o["text"] for o in options], ["dawn, forest"])
        self.assertIn("forest, river", options[0]["evidence"])
        self.assertEqual(suggest("early morning light", "negative"), [])
        self.assertEqual(suggest("early morning light, dawn"), [])
        self.assertEqual(suggest("sun, sun, trees")[0]["text"], "sun, trees")
        for invalid in ["(dawn:1.2)", "__lighting__", "{{@sky}}", "forest, {river|lake}"]:
            with self.assertRaises(ValueError):
                suggest(invalid)

    def test_vocabulary(self):
        path = self.root / "words"
        def change(operation, *rules):
            return history(path, "POST", dict(action="wording", operation=operation, rules=list(rules)))

        def options(text, side="positive"):
            result = history(path, "POST", dict(action="alternatives", text=text, side=side, days="7"))
            return [option["text"] for option in result["options"]]

        rule = dict(source="early morning", target="Dawn", side="positive", kind="synonym")
        change("save", rule)
        self.assertEqual(options("EARLY_morning, tree"), ["Dawn, tree"])
        self.assertEqual(options("early morning", "negative"), [])
        self.assertEqual(options("Dawn"), [])
        self.assertEqual(options("early morning, dawn"), [])
        preferred = dict(rule, target="sunrise", kind="prefer")
        change("save", preferred)
        self.assertEqual(options("early morning"), ["sunrise", "Dawn"])
        change("save", dict(rule, kind="hide"))
        self.assertEqual(change("import", rule)["changed"], 0)
        self.assertEqual(options("early morning"), ["sunrise"])
        with self.assertRaises(ValueError):
            change("import", dict(rule, target="light"), dict(rule, target="__lighting__"))
        self.assertEqual(options("early morning"), ["sunrise"])
        change("remove", preferred)
        self.assertEqual(options("early morning"), [])
        self.assertEqual(len(change("list")["rules"]), 1)

    def test_dashboard_visuals(self):
        path = self.root / "visuals"
        def summary(**filters):
            return history(path, "GET", dict(dashboard="1", days="all", **filters))

        self.assertEqual(summary()["gallery"], [])
        records = [dict(positive=f"sky, tag{i}", seed=i, rating=i % 6,
                        created=f"2024-02-29 10:00:{i:02d}",
                        context=dict(images=[dict(filename=f"{i}.png"), dict(filename="batch.png")]))
                   for i in range(30)]
        records.append(dict(positive="alone", rating=5, created="2024-03-01 00:00:00"))
        history(path, "POST", dict(action="import", filename="data.json", content=json.dumps(records)))
        data = summary()
        self.assertEqual(len(data["groups"]["tags"]), 20)
        self.assertEqual(data["groups"]["tags"][0]["uses"], 30)
        self.assertEqual(summary(order="likes")["groups"]["tags"][0]["likes"], 10)
        self.assertFalse(summary(side="negative")["groups"]["words"])
        self.assertEqual([item["seed"] for item in data["gallery"]], [29, 23, 17, 11, 5, 28])
        self.assertEqual(data["gallery"][0]["image"]["filename"], "29.png")

    def test_prompt_texts(self):
        path = self.root / "texts"
        self.assertEqual(history(path, "GET", dict(texts="1")), {"positive": [], "negative": []})
        records = [dict(positive="old fox", negative="blur"), dict(positive="bad fox", rating=1),
                   dict(positive="new fox", rating=5), dict(positive="old fox")]
        history(path, "POST", dict(action="import", filename="data.json", content=json.dumps(records)))
        texts = history(path, "GET", dict(texts="1"))
        self.assertEqual(texts["negative"], ["blur"])
        self.assertEqual(sorted(texts["positive"]), ["new fox", "old fox"])

    def test_corpus(self):
        from importlib import import_module
        corpus = import_module(package.__name__ + ".records.corpus")
        self.assertEqual(corpus.clauses("Soft_window light, <lora:a_b:0.5> (red fox:1.2). It's f/1.8"),
                         [["soft", "window", "light"], ["red", "fox"], ["it's", "f", "1", "8"]])
        code = "red fox ```python\nimport os\nprint(1)\n``` {python.eval(len('abc'))} {{sky}} __list__\n# note\nblue"
        self.assertEqual(corpus.clauses(code + " ```x = 1"), [["red", "fox"], ["blue"]])
        words = corpus.Corpus({"a fox in soft window light, rain": True, "soft window light at dawn": False,
                               "soft window glow, rain": False})
        self.assertEqual(words.words, 10)
        # Longer phrases replace their own pieces, and common words don't start or end one.
        phrases = words.top(True)
        self.assertEqual([(p["label"], p["uses"], p["likes"]) for p in phrases], [("soft window light", 2, 1)])
        self.assertEqual(phrases[0]["next"], [["at", 0.5]])
        self.assertEqual([w["label"] for w in words.top(False)], ["soft", "window", "light", "rain"])
        self.assertEqual([w["likes"] for w in words.top(False, "likes")], [1, 1, 1, 1])
        self.assertEqual(corpus.Corpus({}).top(True), [])
        paired = corpus.Corpus({f"{text}, {i}x": False for i in range(4)
                                for text in ("shot from behind, looking back", "portrait photo, warm smile")})
        rows = {row["label"]: row["pairs"] for row in paired.top(True)}
        self.assertEqual(rows["shot from behind"], [["looking back", 1.0, 0.5]])
        self.assertEqual(rows["portrait photo"], [["warm smile", 1.0, 0.5]])

    def test_director_snapshot_transfer_and_cache(self):
        path = self.root / "history"
        run = "a" * 32
        item = dict(run=run, positive="p", negative="n", seed=3, locked=False, cleanup=False,
                    templates=dict(positive="p", negative="n"))
        history(path, "POST", item)
        snapshot = dict(version=1, director="Main", family="XL",
                        definitions=[dict(name="Hair", template="{red|blue}", roll=1, locked="red")],
                        values=dict(Hair="red"), mappings=[dict(name="Light", family="XL", disabled=True)],
                        clients=[dict(name="Base", seed_mode="inherit", seed=3, seed_value=0,
                                      template="{{Hair}}", resolved="red", family="XL")])
        update = dict(action="context", run=run, context=dict(snapshot=snapshot))
        history(path, "POST", update)
        snapshot["clients"][0].update(template="silver", resolved="silver")
        for _ in range(2):
            history(path, "POST", update)
        exported = history(path, "GET", dict(export="1"))
        self.assertEqual([entry["context"]["snapshot"]["clients"][0]["resolved"]
                          for entry in exported["entries"]], ["red", "silver"])
        restored = self.root / "restored"
        history(restored, "POST", dict(action="import", filename="data.json", content=json.dumps(exported)))
        self.assertEqual(history(restored, "GET", dict(export="1")), exported)
        snapshot["clients"][0]["seed"] = 2**53
        with self.assertRaises(ValueError):
            history(path, "POST", update)
        self.assertEqual(history(path, "GET", dict(export="1")), exported)
