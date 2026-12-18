import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread
from unittest import TestCase
from unittest.mock import patch

from test_node import package
from promptenvy import local_ai


class LocalAITests(TestCase):
    def test_loopback(self):
        calls = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                calls.append(self.path)
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"data":[{"id":"embed"},{"id":"chat"}]}')

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                calls.append((self.path, body))
                if self.path == "/v1/embeddings":
                    data = dict(data=[dict(index=i, embedding=v) for i, v in
                                      [(2, [0, 3]), (0, [2, 0]), (1, [1, 0])]])
                else:
                    data = dict(choices=[dict(message=dict(content="<think>skip</think>fog"))],
                                usage=dict(completion_tokens=6))
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps(data).encode())

        with HTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                for provider in local_ai.PORTS:
                    with patch.dict(os.environ, {f"PROMPTENVY_{provider.upper()}_PORT":str(server.server_port)}):
                        args = dict(provider=provider, prompt="sky", tags=["fog", "rain"])
                        result = local_ai.run(dict(args, action="rank", model="embed"))
                        self.assertEqual(result["scores"], [1.0, 0.0])
                        self.assertEqual(calls[-2], "/v1/models")
                        self.assertEqual(calls[-1][1]["input"], ["sky", "fog", "rain"])
                        result = local_ai.run(dict(args, action="expand", side="negative", model="chat"))
                        self.assertEqual((result["text"], result["tokens"]), ("fog", 6))
                        self.assertEqual(calls[-1][0], "/v1/chat/completions")
                        self.assertIn("negative", calls[-1][1]["messages"][0]["content"])
                        with self.assertRaises(ValueError):
                            local_ai.run(dict(args, action="expand", model="unknown"))
            finally:
                server.shutdown()
                thread.join()

    def test_invalid_inputs(self):
        with patch.object(local_ai, "_request") as fetch:
            for data in [None, {"provider":"http://example.org"}, {"provider":"ollama","action":"download"}]:
                with self.assertRaises(ValueError):
                    local_ai.run(data)
            fetch.assert_not_called()
        for values in [[], [0], [float("nan")], ["one"]]:
            with self.assertRaises(ValueError):
                local_ai._unit(values)
