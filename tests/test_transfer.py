import os
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from test_node import package
from promptenvy.records.history import history
from promptenvy.records.memory import memory
from promptenvy.prompts.snippets import library
from promptenvy.records.transfer import export_data, restore


class TransferTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        self.source, self.target = base / "src", base / "dest"
        self.source.mkdir()
        self.target.mkdir()
        self.paths, self.other = [{key: base / (prefix + key) for key in ("history", "snippets", "memory")}
                                  for prefix in ("a", "b")]
        library(self.paths["snippets"], dict(action="import", items=[
            dict(name="main", text="{{@light}}"), dict(name="light", text="__night__"),
            dict(name="private", text="unrelated")]))
        (self.source / "night.json").write_text('["__sky/color__"]')
        (self.source / "sky").mkdir()
        (self.source / "sky/color.txt").write_text("blue")
        (self.source / "extra.md").write_text("- unused")
        self.pair = dict(positive="{{@main}}", negative="fog")

    def test_portable(self):
        data = export_data(self.paths, self.pair, self.source)
        self.assertEqual(set(data["files"]), {"sky/color.txt", "night.json"})
        self.assertEqual([item["name"] for item in data["snippets"]], ["main", "light"])
        self.assertNotIn("entries", data)
        self.assertEqual(restore(self.other, data, self.target)["created"], 2)
        self.assertEqual(export_data(self.other, self.pair, self.target), data)
        (self.target / "night.txt").write_text("local")
        with self.assertRaisesRegex(ValueError, "shadows"):
            restore(self.other, data, self.target)

    def test_profile_roundtrip(self):
        path = self.paths["history"]
        for char in "ab":
            history(path, "POST", dict(self.pair, run=char * 32, seed=55, cleanup=False,
                                          locked=False, templates=self.pair))
        history(path, "PATCH", dict(id=1, tags="test", rating=5, favorite=True))
        history(path, "POST", dict(action="lora_collection", operation="favorite", name="sun", enabled=True))
        history(path, "POST", dict(action="wording", operation="save",
                                  rules=[dict(side="positive", source="abc", target="def", kind="prefer")]))
        memory(self.paths["memory"], dict(scope="project", project="Test", name="x",
                                           action="add", kind="snippet", value="text"))
        data = json.loads(json.dumps(export_data(self.paths, root=self.source)))
        data["preferences"] = [["a"*32, "b"*32, "a"*32]]
        restore(self.other, data, self.target)
        restore(self.other, data, self.target)
        self.assertEqual(export_data(self.other, root=self.target), data)

    def test_conflict_and_rollback(self):
        library(self.other["snippets"], dict(action="save", item=dict(name="light", text="local")))
        with self.assertRaisesRegex(ValueError, "Different local snippet"):
            restore(self.other, export_data(self.paths, self.pair, self.source), self.target)
        self.assertEqual(len(library(self.other["snippets"], dict(action="list"))["items"]), 1)
        data = export_data(self.paths, root=self.source)
        data["memory"] = {"invalid": []}
        with self.assertRaises(ValueError):
            restore(self.other, data, self.target)
        self.assertEqual(len(library(self.other["snippets"], dict(action="list"))["items"]), 1)
        self.assertFalse(list(self.target.iterdir()))
        data["memory"] = {}
        (self.target / "night.json").write_text('["local"]')
        self.assertEqual(set(restore(self.other, data, self.target)["skipped"]), {"snippet light", "night.json"})
        self.assertEqual((self.target / "night.json").read_text(), '["local"]')

    def test_backup_preserves_local_list_precedence(self):
        (self.target / "night.md").write_text("- local")
        data = export_data(self.paths, root=self.source)
        self.assertIn("night.json", restore(self.other, data, self.target)["skipped"])
        self.assertFalse((self.target / "night.json").exists())

    def test_late_write_failure_rolls_back(self):
        data = export_data(self.paths, root=self.source)
        data["files"] = {"first.txt": "first", "blocked/list.txt": "second"}
        (self.target / "blocked").write_text("file")
        with self.assertRaises(OSError):
            restore(self.other, data, self.target)
        self.assertFalse((self.target / "first.txt").exists())
        self.assertFalse(library(self.other["snippets"], dict(action="list"))["items"])

    def test_paths(self):
        data = export_data(self.paths, root=self.source)
        for name in ("../bad.txt", "a.py", ".hidden.json", "D:/bad.txt", "/tmp/bad.txt"):
            with self.assertRaises(ValueError):
                restore(self.other, dict(data, files={name: "x"}), self.target)
        if os.name == "nt":
            # Symbolic links need extra rights on Windows. Junctions don't.
            import _winapi
            _winapi.CreateJunction(str(self.source), str(self.target / "link"))
        else:
            (self.target / "link").symlink_to(self.source, target_is_directory=True)
        with self.assertRaises(ValueError):
            restore(self.other, dict(data, files={"link/bad.txt":"x"}), self.target)
