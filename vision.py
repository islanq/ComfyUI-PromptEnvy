"""Run the encoder check from docs/local-ai.md. Its code is in ai/vision.py."""
from pathlib import Path
import runpy

if __name__ == "__main__":
    runpy.run_path(str(Path(__file__).resolve().parent / "ai" / "vision.py"), run_name="__main__")
