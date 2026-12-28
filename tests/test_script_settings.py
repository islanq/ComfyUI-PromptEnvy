import asyncio
import json
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from test_node import package
from promptenvy.api import previews, prompt_queue
from promptenvy.scripting import script_civitai as provider
from promptenvy.shared import script_settings as prefs


class ScriptSettings(IsolatedAsyncioTestCase):
    async def test_preview_and_worker(self):
        profiles = {
            "one": {"PromptEnvy.Community.CivitaiKey": "test-secret",
                    "PromptEnvy.Scripts.ResolutionOrder": "Local text first",
                    "PromptEnvy.Community.MaximumRating": "R"},
            "two": {},
        }
        def user(request):
            return request.headers["Profile"]

        manager = SimpleNamespace(get_request_user_id=user, settings=SimpleNamespace(
            get_settings=lambda r: profiles[user(r)]))
        app = web.Application(middlewares=[prefs.middleware(manager)])
        fields = dict(positive="{api.civitai.getRandomPrompt(krea2)}", negative="", seed=7, cleanup=False)

        async def preview(request):
            return web.json_response(await asyncio.to_thread(previews.preview, fields))

        async def queue(request):
            data = {"prompt": {"1": {"class_type": "PromptEnvy", "inputs": dict(fields, locked=False,
                                                                                 script_scope="forged")}}}
            data["prompt"]["2"] = {"class_type": "PromptEnvySeedPreview", "inputs": dict(fields, locked=False)}
            prompt_queue.prepare_queue(data, lambda *a: None)
            return web.json_response(data)

        app.router.add_post("/api/promptenvy/resolve", preview)
        app.router.add_post("/api/prompt", queue)
        def get(endpoint, token):
            self.assertEqual(prefs.resolution_order(), "Local text first" if token else "As written")
            mask = parse_qs(urlsplit(endpoint).query)["browsingLevel"][0]
            self.assertEqual(mask, "7" if token == "test-secret" else "1")
            level = 4 if token else 1
            return {"items": [dict(type="image", baseModel="Krea 2", browsingLevel=n,
                                   meta={"prompt": str(n)}) for n in (level, 8)]}

        with patch.object(provider.community, "_get", side_effect=get) as fetch, patch.object(provider, "_cache", {}):
            async with TestClient(TestServer(app)) as client:
                jobs = []
                for profile, expected in [("one", "4"), ("two", "1")]:
                    headers = {"Profile": profile}
                    reply = await client.post("/api/promptenvy/resolve", headers=headers)
                    self.assertEqual((await reply.json())["positive"], expected)
                    job = await (await client.post("/api/prompt", headers=headers)).json()
                    self.assertNotIn("test-secret", json.dumps(job))
                    self.assertEqual(job["prompt"]["1"]["inputs"]["script_scope"],
                                     job["prompt"]["2"]["inputs"]["script_scope"])
                    jobs.append((job["prompt"]["1"]["inputs"], expected))
                provider._cache.clear()
                for inputs, expected in reversed(jobs):
                    self.assertNotEqual(inputs["script_scope"], "forged")
                    output = await asyncio.to_thread(package.PromptEnvy().generate, **inputs)
                    self.assertEqual(output[0], expected)
                    self.assertNotIn("test-secret", output[2])
                self.assertEqual(fetch.call_count, 4)
                self.assertEqual(prefs.settings(), ("", "PG", ""))
