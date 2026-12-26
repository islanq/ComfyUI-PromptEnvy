"""Run tests with ComfyUI's embedded Python: python_embeded\\python.exe -s tests/run.py tests/test_node.py"""
import runpy
import sys
import unittest
from pathlib import Path

script = Path(sys.argv[1]).resolve()
# Embedded Python ignores the script folder and exposes ComfyUI, whose server is not running here.
sys.path[:] = [str(script.parent)] + [path for path in sys.path if Path(path).name.lower() != "comfyui"]
if script.name.startswith("test_"):
    unittest.main(module=script.stem, argv=sys.argv[1:])
else:
    runpy.run_path(str(script), run_name="__main__")
