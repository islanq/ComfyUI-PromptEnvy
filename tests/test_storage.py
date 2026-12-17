import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock

from test_node import package
from promptenvy.storage import database
from promptenvy.history import history


class StorageTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.manager = Mock()
        self.manager.get_request_user_filepath.return_value = str(self.root / "user")
        self.settings = {}
        self.manager.settings.get_settings.return_value = self.settings

    def test_folders(self):
        original = database(self.manager, None, "snippets")
        self.assertEqual(original, self.root / "user/PromptEnvy/snippets.sqlite3")
        package.library(original, dict(action="save", item=dict(name="first", text="one")))
        self.settings["PromptEnvy.Storage.SnippetsDirectory"] = "projects/art"
        other = database(self.manager, None, "snippets")
        self.assertEqual(package.library(other, dict(action="list"))["items"], [])
        self.assertEqual(database(self.manager, None, "history").parent, original.parent)
        self.settings.clear()
        self.assertEqual(package.library(database(self.manager, None, "snippets"),
                                         dict(action="list"))["items"][0]["name"], "first")
        for bad in ("../outside", "/tmp", "C:\\test", "folder/../test", "a//b"):
            self.settings["PromptEnvy.Storage.HistoryDirectory"] = bad
            with self.assertRaises(ValueError):
                database(self.manager, None, "history")

    def test_snippet_formats(self):
        path = self.root / "snippets"
        for suffix, content in (("csv", 'name,text,category,favorite\nlight,"red, blue",style,true'),
                                ("jsonl", '{"name":"sky","text":"cloudy"}'),
                                ("txt", "first\nsecond"), ("md", "# art"), ("json", '{"name":"test","text":"ok"}')):
            result = package.library(path, dict(action="import", filename="a_" + suffix + "." + suffix, content=content))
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
        run = data["entries"][0]["run"]
        context = dict(models=["base"], loras=["style"], images=[dict(filename="out.png", subfolder="day")])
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
