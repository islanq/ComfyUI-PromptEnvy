"""Native llama.cpp worker; only executed by the private Python interpreter."""
import ctypes
import inspect
import json
import os
from pathlib import Path
import sys
import traceback

_HANDLERS = {"Qwen3VLChatHandler", "Qwen25VLChatHandler", "Qwen35ChatHandler"}
_DLL_HANDLES = []


def prepare_libraries():
    if os.name != "nt":
        return
    runtime = Path(sys.executable).parent
    site = runtime / "Lib" / "site-packages"
    folders = [runtime, site / "llama_cpp" / "lib", *site.glob("nvidia/*/bin")]
    folders = [path for path in folders if path.is_dir()]
    os.environ["PATH"] = os.pathsep.join([*map(str, folders), os.environ.get("PATH", "")])
    for folder in folders:
        _DLL_HANDLES.append(os.add_dll_directory(str(folder)))


def supported(function, kwargs):
    signature = inspect.signature(function)
    if any(parameter.kind == inspect.Parameter.VAR_KEYWORD for parameter in signature.parameters.values()):
        return kwargs
    return {key: value for key, value in kwargs.items() if key in signature.parameters}


def run(protocol):
    prepare_libraries()
    import llama_cpp
    from llama_cpp import llama_chat_format
    model = handler = None
    try:
        for line in sys.stdin:
            try:
                request = json.loads(line)
                operation = request["op"]
                if operation == "load":
                    if model is not None:
                        raise ValueError("A model is already loaded")
                    kwargs = request["kwargs"]
                    specification = request.get("handler")
                    if specification:
                        name = specification["name"]
                        if name not in _HANDLERS:
                            raise ValueError("Unsupported vision handler")
                        cls = getattr(llama_chat_format, name)
                        handler = cls(**supported(cls.__init__, specification["kwargs"]))
                        kwargs["chat_handler"] = handler
                    model = llama_cpp.Llama(**supported(llama_cpp.Llama.__init__, kwargs))
                    result = {"ready": True}
                elif operation == "chat" and model is not None:
                    kwargs = request["kwargs"]
                    if kwargs.get("stream"):
                        raise ValueError("Streaming is not supported")
                    result = model.create_chat_completion(**supported(model.create_chat_completion, kwargs))
                elif operation == "reset" and model is not None:
                    model.reset()
                    result = None
                else:
                    raise ValueError("Unknown worker operation or no model loaded")
                response = {"result": result}
            except Exception as exc:
                traceback.print_exc()
                response = {"error": f"{type(exc).__name__}: {exc}"}
            protocol.write(json.dumps(response, ensure_ascii=False) + "\n")
            protocol.flush()
    finally:
        if model is not None:
            model.close()
        if handler is not None and hasattr(handler, "close"):
            handler.close()


def probe(protocol):
    prepare_libraries()
    import llama_cpp
    from llama_cpp import llama_chat_format
    llama_cpp.llama_backend_init()
    try:
        # This wheel discovers CUDA via dynamic ggml plugins, just as Llama.__init__ does.
        # backend_init alone does not populate that registry.
        from llama_cpp._ggml import ggml_backend_load_all_from_path
        library_dir = Path(llama_cpp.__file__).resolve().parent / "lib"
        ggml_backend_load_all_from_path(ctypes.c_char_p(str(library_dir).encode("utf-8")))
        gpu = bool(llama_cpp.llama_supports_gpu_offload())
        handlers = [name for name in _HANDLERS if hasattr(llama_chat_format, name)]
        result = {"python": sys.executable, "llama_cpp": llama_cpp.__file__,
                  "version": llama_cpp.__version__, "gpu_offload": gpu, "vision_handlers": handlers}
        if not gpu or "Qwen3VLChatHandler" not in handlers:
            raise RuntimeError(f"GPU/vision backend verification failed: {result}")
        protocol.write(json.dumps(result) + "\n")
        protocol.flush()
    finally:
        llama_cpp.llama_backend_free()


def main():
    # Preserve a protocol pipe, then redirect even native printf() output to stderr.
    protocol = os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="utf-8", buffering=1)
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    sys.stdout = sys.stderr
    try:
        if "--probe" in sys.argv:
            probe(protocol)
        else:
            run(protocol)
    except Exception as exc:
        traceback.print_exc()
        protocol.write(json.dumps({"error": f"{type(exc).__name__}: {exc}"}) + "\n")
        protocol.flush()
        return 1
    finally:
        protocol.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
