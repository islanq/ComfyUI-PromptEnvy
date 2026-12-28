from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from test_node import package
from promptenvy.prompts import wildcard_editor
from promptenvy.prompts.engine import resolve
from promptenvy.prompts.wildcard_editor import edit_list
from promptenvy.prompts.wildcard_readers import read_list, wildcard_signature


class WildcardReaders(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def write(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        return path

    def test_nested_formats(self):
        self.write("scene.json", '{"options":["__style/night__"]}')
        self.write("style/night.yaml", "- __mood__")
        self.write("mood.md", "# Mood\nSome notes\n1. __light__")
        self.write("light.csv", 'weight,prompt\n0,day\n3,"moonlight, soft"')
        self.assertEqual(wildcard_editor.wildcard_names(self.root), ["light", "mood", "scene", "style/night"])
        self.assertEqual(resolve("__scene__", 4, {}, root=self.root), "moonlight, soft")
        self.write("light.csv", "__scene__")
        with self.assertRaisesRegex(ValueError, "Circular"):
            resolve("__scene__", 4, {}, root=self.root)

    def test_sweep_and_change(self):
        self.write("light.csv", 'text,weight\nday,0\nnight,1\ndawn,2')
        with patch("promptenvy.comfy_nodes.comparison.WILDCARDS", self.root):
            result = package.Sweep().generate("wildcard", "__light__", "", 1, 2, 4, "light", "")
            self.assertEqual(result[3], ["night", "dawn"])
            previous = package.Sweep.IS_CHANGED()
            self.write("light.csv", "night")
            self.assertNotEqual(previous, package.Sweep.IS_CHANGED())

    def test_edit_each_format(self):
        for suffix, text in [(".txt", "# note\nnight"), (".json", '["night"]'),
                             (".csv", "id,value\n1,night"), (".yaml", "options: [night]"),
                             (".yml", "- night"), (".md", "* night"), (".markdown", "night")]:
            with self.subTest(suffix=suffix):
                name = suffix[1:]
                path = self.write(name + suffix, text)
                draft = edit_list(dict(name=name, action="read"), self.root)
                self.assertEqual(draft["suffix"], suffix)
                new = text.replace("night", "day")
                draft.update(name=name, seed=0, action="test", text=new)
                self.assertEqual(edit_list(draft, self.root)["sample"], "day")
                self.assertEqual(path.read_text(), text)
                edit_list(dict(draft, action="save"), self.root)
                self.assertEqual(path.read_text(), new)

    def test_invalid_edits(self):
        for suffix, text in [(".json", "[1]"), (".yaml", "[broken"), (".csv", "value,weight\na,-1"),
                             (".yml", "- &a day\n- *a"), (".md", "# Empty")]:
            name = suffix[1:]
            path = self.write(name + suffix, "original")
            item = edit_list(dict(name=name, action="read"), self.root)
            with self.assertRaises(ValueError):
                edit_list(dict(item, name=name, action="save", seed=0, text=text), self.root)
            self.assertEqual(path.read_text(), "original")

    def test_collision_and_cache(self):
        self.write("light.yml", "- yes\n- on")
        self.assertEqual(read_list(self.root, "light"), ["yes", "on"])
        before = wildcard_signature(self.root)
        self.write("light.txt", "sun")
        self.assertNotEqual(before, wildcard_signature(self.root))
        self.assertEqual(wildcard_editor.wildcard_names(self.root), ["light"])
        self.assertEqual(read_list(self.root, "light"), ["sun"])
        with self.assertRaises(ValueError):
            read_list(self.root, "../light")

    def test_watch_catalog_and_content(self):
        import os
        path = self.write("sub/night.md", "- moon")
        first = wildcard_editor.watch_wildcards("", "sub/night", self.root)
        self.assertEqual(first["names"], ["sub/night"])
        stat = path.stat()
        path.write_text("- dusk")
        os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns))
        update = wildcard_editor.watch_wildcards(first["version"], "sub/night", self.root)
        self.assertNotIn("names", update)
        self.assertNotEqual(update["revision"], first["revision"])
        self.assertNotIn(str(self.root), str(first))
        path.rename(self.root / "day.md")
        changed = wildcard_editor.watch_wildcards(first["version"], "sub/night", self.root)
        self.assertEqual(changed["names"], ["day"])
        self.assertIsNone(changed["revision"])
        self.assertIsNone(wildcard_editor.watch_wildcards("", "../outside", self.root)["revision"])

    def test_extra_roots(self):
        local = self.root / "local"
        self.write("local/day.json", '["local"]')
        self.write("one/day.txt", "external")
        self.write("one/style/night.txt", "first")
        self.write("two/style/night.txt", "second")
        one, two = self.root / "one", self.root / "two"
        config = self.write("paths.txt", f"\ufeff# comment\nrelative\n{one}\n{one}\n{two}")
        with patch("promptenvy.prompts.engine.WILDCARDS", local), patch(
                "promptenvy.prompts.wildcard_readers.config_path", return_value=config):
            self.assertEqual(wildcard_editor.wildcard_names(local), ["day", "style/night"])
            self.assertEqual(resolve("__day__ __style/night__", 1, {}, root=local), "local first")
            item = edit_list(dict(name="style/night", action="read"), local)
            self.assertTrue(item["external"])
            with self.assertRaisesRegex(ValueError, "read-only"):
                edit_list(dict(item, name="style/night", action="save", seed=1), local)
            version = wildcard_editor.watch_wildcards("", "", local)["version"]
            config.write_text(f"{two}\n{one}", encoding="utf-8")
            self.assertEqual(wildcard_editor.watch_wildcards(version, "", local)["names"], ["day", "style/night"])
            self.assertEqual(read_list(local, "style/night"), ["second"])
