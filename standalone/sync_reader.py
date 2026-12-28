"""Refresh the portable HTML after changes to web/images/image_metadata.js."""
from pathlib import Path

root = Path(__file__).resolve().parent
page = root / "PromptEnvy.html"
before, rest = page.read_text(encoding="utf-8").split("// BEGIN SHARED READER\n")
_, after = rest.split("// END SHARED READER")
# The portable page is a plain script, so it cannot use exports.
reader = (root.parent / "web/images/image_metadata.js").read_text(encoding="utf-8").replace("export ", "") + "\n"
page.write_text(before + "// BEGIN SHARED READER\n" + reader + "// END SHARED READER" + after, encoding="utf-8")
