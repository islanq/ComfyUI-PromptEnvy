from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch
import asyncio

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from test_node import package
from promptenvy.api import reboot


class RestartTests(IsolatedAsyncioTestCase):
    async def test_local_confirmation(self):
        routes = web.RouteTableDef()
        reboot.register(routes)
        app = web.Application()
        app.add_routes(routes)
        with patch.object(reboot, "restart") as restart:
            async with TestClient(TestServer(app)) as client:
                origin = str(client.make_url("/")).rstrip("/")
                headers = {"Origin": origin}
                async def post(path, **extra):
                    return await client.post("/promptenvy/reboot" + path, json={}, headers={**headers, **extra})
                self.assertEqual((await post("-token", Origin="https://other.example")).status, 403)
                self.assertEqual((await post("-token", Host="other.example", Origin="http://other.example")).status, 403)
                self.assertEqual((await post("")).status, 403)
                ticket = await (await post("-token")).json()
                headers["X-PromptEnvy-Reboot-Token"] = ticket["token"]
                self.assertEqual((await post("", Origin="https://other.example")).status, 403)
                self.assertEqual((await post("")).status, 202)
                self.assertEqual((await post("")).status, 403)
                restart.assert_not_called()
                await asyncio.sleep(0.6)
                restart.assert_called_once()
