import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

from test_node import package
from promptenvy.shared import user_files as files


class UserFilesTests(IsolatedAsyncioTestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.folder = self.root / "user"

    def test_upgrade_and_conflict(self):
        for name in files.FILES:
            old = self.root / name
            old.write_bytes(b"\xef\xbb\xbflegacy")
            self.assertEqual(files.config_path(name, self.root), old)
        (self.root / "ai_paths.txt.bak").write_bytes(b"prior")
        files.migrate(self.root)
        files.migrate(self.root)
        for name in files.FILES:
            self.assertFalse((self.root / name).exists())
            self.assertEqual(files.config_path(name, self.root).read_bytes(), b"\xef\xbb\xbflegacy")
        self.assertEqual((self.folder / "ai_paths.txt.bak").read_bytes(), b"prior")
        (self.root / "ai_paths.txt").write_bytes(b"conflict")
        with self.assertLogs(level="WARNING"):
            files.migrate(self.root)
        self.assertEqual((self.root / "ai_paths.txt").read_bytes(), b"conflict")
        self.assertEqual(files.config_path("ai_paths.txt", self.root), self.folder / "ai_paths.txt")

    def test_backup_failure_keeps_current(self):
        path = self.folder / "settings.json"
        files.write_config(path, b"original")
        with patch.object(files.os, "replace", side_effect=OSError), self.assertRaises(OSError):
            files.write_config(path, b"new")
        self.assertEqual(path.read_bytes(), b"original")
        self.assertEqual(list(self.folder.iterdir()), [path])

    async def test_comfy_settings(self):
        from aiohttp import web
        from aiohttp.test_utils import TestClient, TestServer
        values = {"default": {}, "second": {}}
        manager = SimpleNamespace(get_request_user_id=lambda r: r.headers.get("comfy-user", "default"))
        manager.settings = SimpleNamespace(get_settings=lambda r: values[manager.get_request_user_id(r)])
        app = web.Application(middlewares=[files.settings_middleware(manager, self.root)])

        async def handle(request):
            if request.method == "POST":
                data = await request.json()
                key = request.match_info.get("id")
                values[manager.get_request_user_id(request)].update({key: data} if key else data)
            return web.Response()

        app.router.add_get("/api/settings", handle)
        app.router.add_post("/api/settings", handle)
        app.router.add_post("/settings/{id}", handle)
        async with TestClient(TestServer(app)) as client:
            path = self.folder / "settings.json"
            backup = self.folder / "settings.json.bak"
            key = "PromptEnvy.Autocomplete.MaxSuggestions"
            await client.get("/api/settings")
            self.assertFalse(backup.exists())
            await client.post("/api/settings", json={key: 7, "Other": 9,
                "PromptEnvy.Community.CivitaiKey": "private", "PromptEnvy.LoRAs.ForcePopulate": True})
            self.assertEqual(json.loads(backup.read_text()), {})
            await client.post("/settings/" + key, json=12)
            await client.post("/api/settings", json={"Other": 0})
            await client.get("/api/settings")
            self.assertEqual(json.loads(backup.read_text()), {key: 7})
            self.assertEqual(json.loads(path.read_text()), {key: 12})
            await client.post("/api/settings", json={key: 22}, headers={"comfy-user": "second"})
            other = next(self.folder.glob("profiles/*/settings.json"))
            self.assertEqual(json.loads(other.read_text()), {key: 22})
            self.assertEqual(json.loads(path.read_text()), {key: 12})
