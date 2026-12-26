"""Refresh the portable HTML after changes to web/image_import.js."""
from pathlib import Path

root = Path(__file__).resolve().parent
page = root / "PromptEnvy.html"
before, rest = page.read_text(encoding="utf-8").split("// BEGIN SHARED READER\n")
_, after = rest.split("// END SHARED READER")
reader, _ = (root.parent / "web/image_import.js").read_text(encoding="utf-8").split("export function attachImageImport")
# The portable page is a plain script and the reader does not use the editor's imports.
reader = "".join(line for line in reader.splitlines(keepends=True) if not line.startswith("import ")).lstrip("\n")
page.write_text(before + "// BEGIN SHARED READER\n" + reader + "// END SHARED READER" + after, encoding="utf-8")
