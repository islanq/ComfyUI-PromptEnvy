from contextlib import closing
import hashlib
from io import BytesIO
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

from PIL import Image
from test_node import package
from promptenvy.records.image_archive import archive_history, list_imports, read_preview, save_import


class ImageArchiveTests(TestCase):
    def test_import_deduplicates_and_searches_original_metadata(self):
        image = BytesIO()
        Image.new("RGB", (2048, 1024)).save(image, "PNG")
        raw = image.getvalue()
        with TemporaryDirectory() as directory:
            path = Path(directory) / "imports.sqlite3"
            for _ in range(2):
                result = save_import(path, raw, "night.png", {"prompt": "blue bicycle"})
            digest = hashlib.sha256(raw).hexdigest()
            self.assertEqual(result["digest"], digest)
            self.assertEqual(len(list_imports(path, "night bicycle", 0)["items"]), 1)
            self.assertFalse(list_imports(path, "unrelated", 0)["items"])
            with Image.open(BytesIO(read_preview(path, digest))) as saved:
                self.assertEqual((saved.format, saved.size), ("WEBP", (1024, 512)))

    def test_history_preview_survives_temp_file_removal(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            temp = root / "preview.png"
            Image.new("RGB", (16, 16)).save(temp)
            path = root / "history.sqlite3"
            items = [{"filename": temp.name, "subfolder": "", "type": "temp"}]
            with patch.dict(sys.modules, {"folder_paths": SimpleNamespace(get_temp_directory=lambda: directory)}):
                with closing(sqlite3.connect(path)) as db, db:
                    archive_history(db, items)
            temp.unlink()
            self.assertTrue(read_preview(path, items[0]["archive"]))
