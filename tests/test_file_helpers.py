import hashlib
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, skipIf
from unittest.mock import patch

from test_node import package
from promptenvy.shared.user_files import file_sha256, replace_file


class FileTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "file.txt"

    def test_hash_spans_pieces(self):
        content = b"abc" * 3_000_000
        self.path.write_bytes(content)
        self.assertEqual(file_sha256(self.path), hashlib.sha256(content).hexdigest())

    def test_failed_replace_keeps_the_file(self):
        self.path.write_bytes(b"old")
        with patch("promptenvy.shared.user_files.os.replace", side_effect=PermissionError), self.assertRaises(PermissionError):
            replace_file(self.path, b"new")
        self.assertEqual(self.path.read_bytes(), b"old")
        self.assertEqual(list(self.path.parent.iterdir()), [self.path], "no leftover temporary file")
        replace_file(self.path, b"new")
        self.assertEqual(self.path.read_bytes(), b"new")

    @skipIf(os.name == "nt", "Windows has no permission bits")
    def test_permissions(self):
        self.path.write_bytes(b"old")
        self.path.chmod(0o644)
        replace_file(self.path, b"new", keep_mode=True)
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o644)
