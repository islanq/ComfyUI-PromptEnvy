"""Optional Windows GGUF isolation for Qwen Forge. Uses only stdlib in ComfyUI's Python."""
import argparse
import ast
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.request import Request, urlopen
from zipfile import ZipFile

HERE = Path(__file__).parent
PACKAGE = "_qwen_forge_isolated"
PYTHON_URL = "https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip"
PYTHON_SHA = "4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3"
PIP_URL = "https://bootstrap.pypa.io/get-pip.py"
PIP_SHA = "5e94c07a6edd97b0253953e677990add4f01a9ae5a56ee3ff00fbfa17156985f"
WHEEL_NAME = "llama_cpp_python-0.4.12+cu124-cp312-cp312-win_amd64.whl"
WHEEL_URL = ("https://github.com/JamePeng/llama-cpp-python/releases/download/"
             "v0.4.12-cu124-win-20261225/llama_cpp_python-0.4.12%2Bcu124-cp312-cp312-win_amd64.whl")
WHEEL_SHA = "31077334a904762528817f6caf68708f99fe60c6a3c8949d11f1d5452ec8815c"
DEPENDENCIES = ["numpy==2.2.6", "Pillow==11.2.1", "typing_extensions==4.14.0", "diskcache==5.6.3",
                "Jinja2==3.1.6", "nvidia-cuda-runtime-cu12==12.4.127", "nvidia-cublas-cu12==12.4.5.8"]
SOURCE_FILES = ("AILab_QwenVL_GGUF.py", "AILab_QwenVL_GGUF_PromptEnhancer.py")
IMPORTS = {"llama_cpp": {"Llama"},
           "llama_cpp.llama_chat_format": {"Qwen3VLChatHandler", "Qwen25VLChatHandler", "Qwen35ChatHandler"}}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def fetch(url, destination, expected):
    print("Downloading", destination.name, flush=True)
    request = Request(url, headers={"User-Agent": "PromptEnvy-QwenForge-Isolation"})
    checksum = hashlib.sha256()
    try:
        with urlopen(request, timeout=60) as response, destination.open("wb") as output:
            while block := response.read(1024 * 1024):
                checksum.update(block)
                output.write(block)
        if checksum.hexdigest() != expected:
            raise ValueError(f"Checksum verification failed for {destination.name}; nothing activated")
    except BaseException:
        destination.unlink(missing_ok=True)
        raise


def patched_source(source):
    tree = ast.parse(source)
    lines = source.splitlines(keepends=True)
    offsets = [0]
    for line in lines:
        offsets.append(offsets[-1] + len(line))
    edits = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.ImportFrom) or node.module not in IMPORTS:
            continue
        if any(alias.name not in IMPORTS[node.module] for alias in node.names):
            raise ValueError(f"Unsupported Forge native import at line {node.lineno}")
        names = ", ".join(alias.name + (f" as {alias.asname}" if alias.asname else "") for alias in node.names)
        edits.append((offsets[node.lineno - 1] + node.col_offset,
                      offsets[node.end_lineno - 1] + node.end_col_offset,
                      f"from {PACKAGE}.client import {names}"))
    if not edits:
        raise ValueError("No supported llama_cpp imports found; this Forge version needs review")
    for start, end, replacement in sorted(edits, reverse=True):
        source = source[:start] + replacement + source[end:]
    compile(source, "<isolated Forge>", "exec")
    return source


def find_forge(explicit=None):
    if explicit:
        candidates = [Path(explicit).resolve()]
    else:
        custom_nodes = HERE.parents[2]
        candidates = [path for path in custom_nodes.iterdir()
                      if path.is_dir() and (path / "QwenVL_Unified.py").is_file()]
    if len(candidates) != 1 or not (candidates[0] / SOURCE_FILES[0]).is_file():
        raise ValueError("Specify --forge followed by the Qwen Forge custom-node folder")
    return candidates[0]


def private_environment(runtime):
    # Import this helper by path: the installer has no third-party dependencies.
    import importlib.util
    spec = importlib.util.spec_from_file_location("_forge_environment", HERE / "client.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.worker_environment(runtime)


def check(root, executable):
    logs = root / "logs"
    logs.mkdir(exist_ok=True)
    log = logs / f"probe-{time.time_ns()}.log"
    with log.open("wb") as stderr:
        result = subprocess.run([str(executable), "-I", "-u", str(root / "worker.py"), "--probe"],
                                stdout=subprocess.PIPE, stderr=stderr, timeout=120,
                                cwd=str(executable.parent), env=private_environment(executable.parent))
    try:
        report = json.loads(result.stdout.decode("utf-8"))
    except (ValueError, UnicodeError):
        report = {"error": f"Native worker exited with code {result.returncode}"}
    print("Probe log:", log, flush=True)
    if result.returncode or report.get("error"):
        tail = log.read_text(encoding="utf-8", errors="replace").splitlines()[-24:]
        if tail:
            print("Native backend diagnostics:\n" + "\n".join(tail), flush=True)
        raise RuntimeError(f"Private backend check failed: {report.get('error', report)}")
    expected = executable.parent / "Lib" / "site-packages" / "llama_cpp"
    if Path(report["llama_cpp"]).resolve().parent != expected.resolve():
        raise RuntimeError("Backend check imported a package outside the private environment")
    print(json.dumps(report, indent=2), flush=True)
    return report


def restore(forge):
    root = forge / PACKAGE
    manifest_path = root / "manifest.json"
    if not manifest_path.is_file():
        raise ValueError("No isolation manifest found")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    for entry in manifest["files"]:
        if digest((forge / entry["path"]).read_bytes()) != entry["patched_sha"]:
            raise ValueError(f"{entry['path']} changed after setup; refusing to overwrite your newer edits")
    for entry in manifest["files"]:
        original = (root / "backups" / entry["path"]).read_bytes()
        if digest(original) != entry["original_sha"]:
            raise ValueError("Original source backup checksum mismatch")
    for entry in manifest["files"]:
        shutil.copy2(root / "backups" / entry["path"], forge / entry["path"])
    manifest_path.unlink()
    print("Original Forge imports restored. Restart ComfyUI.")
    print("Private runtime and logs retained at:", root)


def install(forge, resume=False):
    root = forge / PACKAGE
    manifest = root / "manifest.json"
    if manifest.exists():
        saved = json.loads(manifest.read_text(encoding="utf-8"))
        if all(digest((forge / row["path"]).read_bytes()) == row["patched_sha"] for row in saved["files"]):
            print("Forge is already isolated. Use --check to probe it. Files:", root)
            return
        raise ValueError("Forge source changed after isolation. Review/restore those changes before setting up again")
    changes = []
    for name in SOURCE_FILES:
        path = forge / name
        if not path.is_file():
            continue
        original = path.read_bytes()
        source = original.decode("utf-8-sig")
        patched = patched_source(source).encode("utf-8")
        changes.append((path, original, patched))
    if not changes:
        raise ValueError("No supported Forge GGUF source files found")
    environments = root / "environments"
    environments.mkdir(parents=True, exist_ok=True)
    if resume:
        candidates = [path for path in environments.glob("py312-cu124-*")
                      if (path / "python.exe").is_file() and
                      (path / "Lib" / "site-packages" / "llama_cpp" / "__init__.py").is_file()]
        if not candidates:
            raise ValueError("No completed private package installation found; run setup without --resume")
        runtime = max(candidates, key=lambda path: path.stat().st_mtime_ns)
        executable = runtime / "python.exe"
        site = runtime / "Lib" / "site-packages"
        env = private_environment(runtime)
        print("Reusing existing private runtime without downloads:", runtime, flush=True)
    else:
        runtime = Path(tempfile.mkdtemp(prefix="py312-cu124-", dir=environments))
        print("All new packages, Python, and CUDA libraries will be stored in:", runtime, flush=True)
        print("ComfyUI's embedded Python will not receive any packages.", flush=True)
        archive = runtime / "python.zip"
        fetch(PYTHON_URL, archive, PYTHON_SHA)
        with ZipFile(archive) as files:
            files.extractall(runtime)
        archive.unlink()
        site = runtime / "Lib" / "site-packages"
        site.mkdir(parents=True)
        (runtime / "python312._pth").write_text("python312.zip\n.\nLib/site-packages\nimport site\n", encoding="utf-8")
        executable = runtime / "python.exe"
        bootstrap = runtime / "get-pip.py"
        fetch(PIP_URL, bootstrap, PIP_SHA)
        env = private_environment(runtime)
        subprocess.run([str(executable), "-I", str(bootstrap), "--isolated", "--no-cache-dir", "--target", str(site)],
                       check=True, cwd=runtime, env=env)
        bootstrap.unlink()
        wheel = runtime / WHEEL_NAME
        fetch(WHEEL_URL, wheel, WHEEL_SHA)
        subprocess.run([str(executable), "-I", "-m", "pip", "--isolated", "install", "--no-cache-dir",
                        "--only-binary=:all:", "--index-url", "https://pypi.org/simple", "--target", str(site),
                        "--report", str(runtime / "install-report.json"),
                        str(wheel), *DEPENDENCIES], check=True, cwd=runtime, env=env)
        wheel.unlink()
    # Keep helpers out of Forge's top-level auto-loader.
    (root / "__init__.py").write_text("", encoding="utf-8")
    for name in ("client.py", "worker.py"):
        shutil.copy2(HERE / name, root / name)
    check(root, executable)  # Nothing in Forge is patched until native initialization passes.
    with (runtime / "installed-packages.txt").open("w", encoding="utf-8") as output:
        subprocess.run([str(executable), "-I", "-m", "pip", "--isolated", "freeze", "--path", str(site)],
                       stdout=output, check=True, cwd=runtime, env=env)
    for path, original, patched in changes:
        if path.read_bytes() != original:
            raise ValueError(f"{path.name} changed while setup was running; refusing to overwrite it")
    (root / "backups").mkdir(exist_ok=True)
    entries = []
    for path, original, patched in changes:
        (root / "backups" / path.name).write_bytes(original)
        entries.append({"path": path.name, "original_sha": digest(original), "patched_sha": digest(patched)})
    (root / "config.json").write_text(json.dumps({"python": str(executable), "timeout": 900}, indent=2), encoding="utf-8")
    try:
        for path, original, patched in changes:
            path.write_bytes(patched)
        manifest.write_text(json.dumps({"files": entries, "python": str(executable)}, indent=2), encoding="utf-8")
    except BaseException:
        for path, original, patched in changes:
            path.write_bytes(original)
        raise
    print("Isolation enabled. Restart ComfyUI before using Forge.")
    print("Private runtime/config/logs/backups:", root)
    print("Installed package versions:", runtime / "installed-packages.txt")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--forge", help="Qwen Forge custom-node folder; auto-detected alongside PromptEnvy")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--resume", action="store_true", help="Retest the newest completed private installation without downloading packages again")
    mode.add_argument("--check", action="store_true", help="Probe the configured private backend without loading model weights")
    mode.add_argument("--remove", action="store_true", help="Restore original Forge imports; keep the private runtime and logs")
    args = parser.parse_args()
    forge = find_forge(args.forge)
    if args.remove:
        restore(forge)
        return
    if sys.platform != "win32" or sys.maxsize < 2**32:
        raise ValueError("This optional setup targets 64-bit Windows")
    if args.check:
        root = forge / PACKAGE
        config = json.loads((root / "config.json").read_text(encoding="utf-8"))
        check(root, Path(config["python"]))
    else:
        install(forge, resume=args.resume)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"Qwen Forge isolation failed: {exc}", file=sys.stderr)
        raise SystemExit(1)
