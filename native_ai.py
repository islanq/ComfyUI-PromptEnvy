"""Run the setup and check commands from docs/local-ai.md. Their code is in ai/native_backend.py."""
from pathlib import Path
import runpy

if __name__ == "__main__":
    runpy.run_path(str(Path(__file__).resolve().parent / "ai" / "native_backend.py"), run_name="__main__")
