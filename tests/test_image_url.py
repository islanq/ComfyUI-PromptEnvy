from io import BytesIO
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

from PIL import Image
from test_node import package
from promptenvy.comfy_nodes import image_url


class ImageURLTests(TestCase):
    def setUp(self):
        self.node = package.NODE_CLASS_MAPPINGS["EnvyLoadImageURL"]()

    def test_formats_and_mask(self):
        for fmt in ("PNG", "JPEG", "WEBP", "GIF"):
            buf = BytesIO()
            Image.new("RGB", (3, 2), "red").save(buf, fmt)
            with patch.object(image_url, "download", return_value=buf.getvalue()):
                image, mask = self.node.load("https://example.org/image")
                self.assertEqual(tuple(image.shape), (1, 2, 3, 3))
                self.assertEqual(tuple(mask.shape), (1, 2, 3))
                self.assertEqual(mask.max().item(), 0)
                self.assertGreater(image[0, 0, 0, 0].item(), 0.9)

    def test_save_and_alpha(self):
        buf = BytesIO()
        Image.new("RGBA", (1, 1), (10, 20, 30, 0)).save(buf, "PNG")
        with TemporaryDirectory() as folder, patch.object(image_url, "download", return_value=buf.getvalue()), \
                patch.dict(sys.modules, {"folder_paths": SimpleNamespace(get_input_directory=lambda: folder)}):
            _, mask = self.node.load("url")
            self.assertEqual(mask.item(), 1)
            self.assertFalse(list(Path(folder).iterdir()))
            for _ in range(2):
                self.node.load("url", True)
            files = list((Path(folder) / "PromptEnvy").glob("*.png"))
            self.assertEqual(len(files), 1)
            self.assertEqual(files[0].read_bytes(), buf.getvalue())

    def test_blocked_destinations(self):
        for url in ("", "file:///etc/hosts", "https://user@example.org/x", "http://127.0.0.1",
                    "http://[::1]/", "http://169.254.169.254", "http://192.168.0.1"):
            with self.assertRaises(ValueError), patch.object(image_url.socket, "socket") as sock:
                image_url.download(url)
            sock.assert_not_called()

    def test_redirect_and_limits(self):
        with patch.object(image_url, "HTTPSConnection") as client:
            reply = client.return_value.getresponse.return_value.__enter__.return_value
            reply.status = 302
            reply.getheader.return_value = "http://127.0.0.1/image"
            with self.assertRaises(ValueError):
                image_url.download("https://example.org/image")
            reply.status, reply.length = 200, None
            reply.read.return_value = b"1234"
            with patch.object(image_url, "MAX_BYTES", 3), self.assertRaisesRegex(ValueError, "32 MiB"):
                image_url.download("https://example.org/image")
            with self.assertRaisesRegex(ValueError, "valid PNG"):
                self.node.load("https://example.org/image")
