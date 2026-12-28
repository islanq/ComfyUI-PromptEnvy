"""Run the local model worker with a stand-in llama_cpp, also in embedded Python, which ignores PYTHONPATH."""
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from promptenvy import native_ai


@contextmanager
def fake_llama(source):
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        folder = Path(native_ai.__file__).parent
        for name in ("native_worker.py", "native_backend.py", "user_files.py"):
            (root / name).write_bytes((folder / name).read_bytes())
        package = root / "backend" / "llama_cpp"
        package.mkdir(parents=True)
        (package / "__init__.py").write_text(source)
        (root / "user").mkdir()
        (root / "user" / "gguf_backend.txt").write_text(str(root / "backend"))
        with patch.object(native_ai, "__file__", str(root / "native_ai.py")), patch.object(native_ai, "_record_speed"):
            try:
                yield root
            finally:
                native_ai.release()
