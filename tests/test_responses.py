import sqlite3
from unittest import IsolatedAsyncioTestCase
from urllib.parse import unquote

from aiohttp import FormData, web
from aiohttp.test_utils import TestClient, TestServer
from test_node import package
from promptenvy.api.responses import json_only, read_part, reports_errors, storage_response


class ResponseTests(IsolatedAsyncioTestCase):
    async def serve(self, handler):
        app = web.Application()
        app.router.add_route("*", "/", handler)
        client = TestClient(TestServer(app))
        await client.start_server()
        self.addAsyncCleanup(client.close)
        return client

    async def test_only_json_bodies(self):
        @json_only
        async def handler(request):
            return web.json_response("ok")
        client = await self.serve(handler)
        self.assertEqual((await client.post("/", json={})).status, 200)
        self.assertEqual((await client.get("/")).status, 200)
        # A page on another site can send plain text without the browser asking the server first.
        self.assertEqual((await client.post("/", data="{}")).status, 415)

    async def test_errors(self):
        error = None

        @reports_errors("Storage unavailable")
        async def handler(request):
            raise error
        client = await self.serve(handler)
        for error, status, message in ((ValueError("Choose a name"), 400, "Choose a name"),
                                       (OSError("/home/private"), 500, "Storage unavailable"),
                                       (sqlite3.OperationalError("locked"), 500, "Storage unavailable")):
            response = await client.get("/")
            self.assertEqual((response.status, await response.json()), (status, {"error": message}))
        error = web.HTTPNotFound()
        self.assertEqual((await client.get("/")).status, 404)

    async def test_unexpected_failures_reach_comfyui(self):
        @reports_errors()
        async def handler(request):
            raise OSError
        with self.assertLogs("aiohttp.server", "ERROR"):
            response = await (await self.serve(handler)).get("/")
        self.assertEqual(response.status, 500)

    async def test_location(self):
        async def handler(request):
            return storage_response({}, "/user/é.sqlite3", "/wildcards")
        response = await (await self.serve(handler)).get("/")
        self.assertEqual(unquote(response.headers["X-PromptEnvy-Location"]), "/user/é.sqlite3\n/wildcards")

    async def test_upload_limit(self):
        @reports_errors()
        async def handler(request):
            part = await (await request.multipart()).next()
            return web.json_response(len(await read_part(part, 10, "Too large")))
        client = await self.serve(handler)
        for size, expected in ((10, 10), (11, {"error": "Too large"})):
            form = FormData()
            form.add_field("image", b"x" * size, filename="a.png")
            self.assertEqual(await (await client.post("/", data=form)).json(), expected)
