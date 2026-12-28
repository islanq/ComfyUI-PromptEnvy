"""The llama.cpp builds that run GGUF files: choosing one, checking it, and explaining why it failed."""
from contextlib import suppress
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import traceback

if __package__:
    from ..shared.user_files import ROOT, config_path, write_config
else:
    # This file also runs on its own, outside the package.
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "shared"))
    from user_files import ROOT, config_path, write_config

VISION_CONFIG = ROOT / "user" / "gguf_vision_backend.txt"
VISION_HANDLERS = {
    "qwen3": "Qwen3VLChatHandler", "qwen35": "Qwen35ChatHandler",
    "mtmd": "MTMDChatHandler", "qwen25": "Qwen25VLChatHandler",
    "llava15": "Llava15ChatHandler", "llava16": "Llava16ChatHandler",
}


def backend_root(gpu=False):
    config = config_path("gguf_backend.txt", ROOT)
    gpu_config = config_path("gguf_gpu_backend.txt", ROOT)
    # A GPU build also runs on the CPU, so use it when there is no CPU build.
    if gpu_config.is_file() and (gpu or not config.is_file() and importlib.util.find_spec("llama_cpp") is None):
        config = gpu_config
    if not config.is_file():
        return None
    root = Path(config.read_text(encoding="utf-8-sig").strip())
    if not root.is_absolute() or not (root / "llama_cpp" / "__init__.py").is_file():
        raise ValueError(f"{config.name} must point to an absolute folder containing llama_cpp.")
    return root


def load_llama(gpu=False, candidate=None):
    # Only the diagnostic or dedicated GGUF worker may import this local override.
    root = candidate or backend_root(gpu)
    if not gpu:
        # A GPU build would otherwise still use some VRAM.
        os.environ["CUDA_VISIBLE_DEVICES"] = "-1"
    if root:
        # The backend folder may bundle these compiled for another Python version.
        for name in ("numpy", "PIL.Image"):
            with suppress(ImportError):
                importlib.import_module(name)
        sys.path.insert(0, str(root))
    if os.name == "nt" and root:
        # Windows wheels use LoadLibrary with PATH for transitive dependencies.
        folders = [root / "llama_cpp" / "lib", *root.glob("nvidia/*/bin")]
        torch = importlib.util.find_spec("torch")
        if torch and torch.origin:
            folders.append(Path(torch.origin).parent / "lib")
        os.environ["PATH"] = os.pathsep.join([*map(str, folders), os.environ.get("PATH", "")])
    import llama_cpp
    if root and Path(llama_cpp.__file__).resolve().parent != (root / "llama_cpp").resolve():
        raise ValueError("Could not activate the configured GGUF backend.")
    if gpu:
        # Newer builds ship CUDA as a plugin, which otherwise loads with the first model.
        with suppress(ImportError):
            from llama_cpp._ggml import ggml_backend_load_all_from_path
            ggml_backend_load_all_from_path(str(Path(llama_cpp.__file__).parent / "lib").encode())
    return llama_cpp


def vision_root(vision):
    choice = vision.get("backend", "auto")
    if choice == "default" or (choice == "auto" and (
            vision["handler"] not in ("qwen3", "qwen35") or not VISION_CONFIG.is_file())):
        return None
    if not VISION_CONFIG.is_file():
        raise ValueError("Configure the private vision backend with --set-vision-backend or select Default.")
    root = Path(VISION_CONFIG.read_text(encoding="utf-8-sig").strip())
    if not root.is_absolute() or not (root / "llama_cpp" / "__init__.py").is_file():
        raise ValueError("Invalid gguf_vision_backend.txt. Select Default or reconfigure the private backend.")
    return root


def windows_dll_paths():
    # The child does not inherit DLL directories registered by ComfyUI/PyTorch.
    handles = []
    for package in ("torch", "nvidia"):
        spec = importlib.util.find_spec(package)
        if not spec:
            continue
        for root in spec.submodule_search_locations or ():
            for directory in Path(root).glob("lib" if package == "torch" else "*/bin"):
                if directory.is_dir():
                    try:
                        handles.append(os.add_dll_directory(str(directory.resolve())))
                    except OSError as exc:
                        print(f"Skipping optional DLL directory {directory}: {exc}", file=sys.stderr)
    return handles


def illegal_instruction(code):
    return isinstance(code, int) and (code & 0xffffffff) == 0xc000001d


def backend_error(stage, path):
    return (f"{stage} · {path.name} · Illegal CPU instruction (0xc000001d). "
            "Check llama-cpp-python CPU compatibility or serve this GGUF through LM Studio.")


def failure(stage, path, exc):
    detail = " ".join(str(exc).split())[:700]
    message = f"{stage} · {path.name} · {type(exc).__name__}: {detail}"
    code = getattr(exc, "winerror", None)
    if path.suffix.lower() == ".gguf" and (illegal_instruction(code) or "0xc000001d" in detail.lower()):
        if any(frame.name == "__init__" and "llama_backend_init(" in (frame.line or "")
               for frame in traceback.extract_tb(exc.__traceback__)):
            stage = "Initializing llama.cpp before loading weights"
        return backend_error(stage, path)
    if code in (126, 127, 193) or "dll" in detail.lower():
        message += " Check the backend wheel, its CUDA dependencies and the x64 Visual C++ runtime."
    elif code in (8, 14, 1455) or isinstance(exc, MemoryError):
        message += " Check available RAM and Windows paging file capacity."
    elif isinstance(exc, ImportError):
        dependency = "transformers" if path.is_dir() else "llama-cpp-python"
        message += f" Check {dependency} in ComfyUI's Python environment."
    elif isinstance(exc, PermissionError):
        message += " Check model file permissions."
    return message


def _check_gguf(gpu=False, candidate=None, require_qwen=False):
    """Exercise the same backend startup without opening a model or ComfyUI."""
    import platform
    print("Python", sys.version.split()[0], platform.machine(), flush=True)
    if os.name == "nt":
        import winreg
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE,
                            r"HARDWARE\DESCRIPTION\System\CentralProcessor\0") as cpu:
            print("CPU", winreg.QueryValueEx(cpu, "ProcessorNameString")[0], flush=True)
        dll_handles = windows_dll_paths()
    llama_cpp = load_llama(gpu, candidate)
    print("Backend path", llama_cpp.__file__, flush=True)
    print("llama-cpp-python", llama_cpp.__version__, flush=True)
    llama_cpp.llama_backend_init()
    try:
        supported = llama_cpp.llama_supports_gpu_offload()
        print("Backend initialized. GPU offload supported:", supported)
        try:
            from llama_cpp import llama_chat_format as formats
        except ImportError:
            formats = None
        available = [name for name in VISION_HANDLERS.values() if hasattr(formats, name)]
        print("Vision handler classes:", ", ".join(available) or "none detected")
        if require_qwen and not any(VISION_HANDLERS[k] in available for k in ("qwen3", "qwen35")):
            raise SystemExit("Vision backend needs Qwen3VLChatHandler or Qwen35ChatHandler.")
        if gpu and not supported:
            raise SystemExit("No GPU offload detected. Check your NVIDIA driver.")
    finally:
        llama_cpp.llama_backend_free()


def _setup_cuda():
    """Install only into a private directory and probe in a disposable process."""
    import tempfile
    if sys.platform != "win32" or sys.maxsize < 2**32:
        raise SystemExit("CUDA setup requires 64-bit Windows.")
    subprocess.run(["nvidia-smi", "--query-gpu=name,driver_version", "--format=csv"], check=True)
    root = Path(tempfile.mkdtemp(prefix="promptenvy-cu124-", dir=Path(sys.executable).parent))
    print("Installing in", root, flush=True)
    wheel = ("https://github.com/abetlen/llama-cpp-python/releases/download/v0.3.22-cu124/"
             "llama_cpp_python-0.3.22-py3-none-win_amd64.whl"
             "#sha256=26def557296606b7866c53b2b2189b68cbd2317dcc638ab0fd9cc2cc10ba2070")
    # llama-cpp-python needs diskcache, which ComfyUI does not include.
    packages = [wheel, "diskcache==5.6.4"]
    torch = importlib.util.find_spec("torch")
    lib = Path(torch.origin).parent / "lib" if torch and torch.origin else None
    if not lib or not all((lib / dll).is_file() for dll in
                          ("cudart64_12.dll", "cublas64_12.dll", "cublasLt64_12.dll")):
        packages.extend(["nvidia-cuda-runtime-cu12==12.4.127", "nvidia-cublas-cu12==12.4.5.8"])
    subprocess.run([sys.executable, "-m", "pip", "install", "--no-deps", "--only-binary=:all:",
                    "--target", str(root), *packages], check=True)
    result = subprocess.run([sys.executable, __file__, "--probe-cuda", str(root)])
    if result.returncode:
        raise SystemExit("CUDA probe failed. Existing settings unchanged. Unused folder: " + str(root))
    write_config(ROOT / "user" / "gguf_gpu_backend.txt", str(root).encode())
    print("GPU backend enabled. Select -1 for full offload or 0 for your original CPU backend.")


def main():
    """Run the setup and check commands from the guide."""
    option = sys.argv[1] if len(sys.argv) > 1 else ""
    if option == "--setup-cuda":
        _setup_cuda()
    elif option == "--set-vision-backend":
        if len(sys.argv) not in (3, 4) or (len(sys.argv) == 4 and sys.argv[3] != "--gpu"):
            raise SystemExit("Usage: --set-vision-backend DIRECTORY [--gpu]")
        root = Path(sys.argv[2]).resolve()
        if not (root / "llama_cpp" / "__init__.py").is_file():
            raise SystemExit("Specify the directory containing llama_cpp.")
        subprocess.run([sys.executable, __file__, "--probe-vision", str(root), *sys.argv[3:]], check=True)
        write_config(VISION_CONFIG, str(root).encode())
        print("Vision backend saved to", VISION_CONFIG)
    elif option == "--probe-vision":
        _check_gguf("--gpu" in sys.argv[3:], Path(sys.argv[2]), require_qwen=True)
    elif option == "--probe-cuda":
        _check_gguf(True, Path(sys.argv[2]))
    elif option in ("--check-gguf", "--check-gpu"):
        _check_gguf(option == "--check-gpu")
    else:
        raise SystemExit("Unknown diagnostic option.")


if __name__ == "__main__":
    main()
