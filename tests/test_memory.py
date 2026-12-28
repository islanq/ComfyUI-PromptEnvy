from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from test_node import package
from promptenvy.api import previews
from promptenvy.records.memory import memory


class MemoryTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "memory.sqlite3"
        self.session = dict(scope="session", action="list")
        self.add = dict(scope="session", action="add", name="light", kind="snippet", value="moon")
        self.enter = patch("promptenvy.records.memory._sessions", {})
        self.enter.start()
        self.addCleanup(self.enter.stop)

    def test_scopes(self):
        memory(self.path, self.add)
        self.assertFalse(self.path.exists())
        project = dict(self.add, scope="project", project="film")
        memory(self.path, project)
        memory(self.path, dict(self.add, scope="global"))
        with patch("promptenvy.records.memory._sessions", {}):
            self.assertFalse(memory(self.path, self.session)["items"])
            for scope in ("global", "project"):
                query = dict(self.session, scope=scope, project="film")
                self.assertEqual(memory(self.path, query)["items"][0]["value"], "moon")
                self.assertFalse(memory(self.path.with_name("other"), query)["items"])
        self.assertFalse(memory(self.path, dict(project, action="list", project="album"))["items"])
        self.assertFalse(memory(self.path.with_name("other"), self.session)["items"])
        item = memory(self.path, self.session)["items"][0]
        self.assertFalse(memory(self.path, dict(self.session, action="delete", id=item["id"]))["items"])

    def test_recent_and_locks(self):
        variables = [dict(name="Hair", template="{gold|black}", locked="gold", roll=1)]
        memory(self.path, dict(self.add, kind="variables", value=variables))
        picks = [dict(name="light", value=str(i)) for i in range(24)]
        memory(self.path, dict(self.session, action="recent", picks=picks))
        memory(self.path, dict(self.session, action="recent", picks=[picks[3]]))
        items = memory(self.path, self.session)["items"]
        self.assertEqual(len(items), 21)
        self.assertEqual(items[0]["value"], variables)
        self.assertEqual(items[1]["value"], "3")

    def test_preview(self):
        templates = dict(positive="__lighting__", negative="blur")
        data = previews.preview(dict(templates, seed=42, cleanup=False, includePicks=True))
        self.assertEqual(data.pop("picks")["positive"][0][0], "lighting")
        value = dict(data, templates=templates, seed=42)
        result = memory(self.path, dict(self.add, kind="preview", value=value))
        self.assertEqual(result["items"][0]["value"], value)
        for invalid in (dict(scope="project"), dict(kind="unknown"), dict(kind="preview"),
                        dict(kind="variables", value=[{}]), dict(value="")):
            with self.assertRaises(ValueError):
                memory(self.path, {**self.add, **invalid})
