# Qwen Forge: isolated GGUF backend for Windows portable

This optional adapter keeps Forge's llama.cpp backend in a separate process with a private Python 3.12.10, vision-capable llama-cpp-python 0.4.12 CUDA 12.4 wheel, and CUDA runtime/cuBLAS packages. It does not pip-install anything into ComfyUI's embedded Python, activate a system environment, install a system CUDA toolkit, or change the parent process's Python/DLL paths.

Forge keeps its existing node, presets, model discovery, image/video preparation, prompt cache, and frontend. GGUF constructor/chat/reset/close calls go through a stdio worker. The worker receives the same messages, images, model/projector paths, seed, and supported sampling settings. Keep-model-loaded retains the worker; clearing the model closes it. Cancellation, timeouts, and native crashes stop the worker without loading its DLLs in ComfyUI.

This isolates GGUF inference. Forge's HF/Transformers path and its existing ComfyUI-side Torch/image dependencies are unchanged. The worker does not need a second Torch installation.

## Set up

Pull the PromptEnvy working branch, then run this from the portable root in PowerShell:

```powershell
.\python_embeded\python.exe .\ComfyUI\custom_nodes\ComfyUI-PromptEnvy\tools\qwen_forge_isolation\setup.py
```

The script finds the sibling Forge folder by `QwenVL_Unified.py`. If several installations exist or Forge lives elsewhere, specify its actual directory:

```powershell
.\python_embeded\python.exe .\ComfyUI\custom_nodes\ComfyUI-PromptEnvy\tools\qwen_forge_isolation\setup.py --forge 'P:\ComfyUI_windows_portable\ComfyUI\custom_nodes\ComfyUI-QwenVL-Mod'
```

Allow space for the private interpreter, Python packages, and CUDA libraries. The downloads can total several hundred MB. Python, the bootstrap script, and the native backend wheel have pinned SHA-256 checksums. All pip destinations are explicitly inside the new private environment; source builds are disabled for the backend/packages.

Before modifying Forge, setup probes native backend initialization, GPU-offload capability, the Qwen3-VL handler, and the imported package location in a disposable private process. A failed probe leaves Forge's imports unchanged. On success it backs up and redirects only native llama.cpp imports in `AILab_QwenVL_GGUF.py` and `AILab_QwenVL_GGUF_PromptEnhancer.py`.

**Restart the ComfyUI server after successful setup.** Existing imported Python modules require a restart to use the bridge. Keep using the GGUF model and its matching projector in Forge as before; no model download is required by setup.

## Where files are stored

Setup prints the exact paths on your machine. Everything new lives inside:

```text
<your Forge folder>\_qwen_forge_isolated\
    config.json                 active private interpreter and timeout
    manifest.json               source checksums for rollback
    backups\                    exact original Forge GGUF source files
    environments\py312-cu124-*\ private Python, packages, and CUDA libraries
        install-report.json     package download URLs and hashes
        installed-packages.txt  installed versions
    logs\                       backend probes and native inference errors
```

The two Forge source files will appear modified in Forge's own Git checkout. If you use Git there, exclude `/_qwen_forge_isolated/` locally so its runtime is not accidentally committed. The adapter itself is optional and does not run during ordinary PromptEnvy startup.

## Check and undo

If package installation completed but the initial probe failed, pull the latest PromptEnvy code and retry without downloading the environment again:

```powershell
.\python_embeded\python.exe .\ComfyUI\custom_nodes\ComfyUI-PromptEnvy\tools\qwen_forge_isolation\setup.py --resume
```

Resume refreshes the bridge/probe scripts, selects the newest private installation containing llama_cpp, and reruns verification before enabling it. GPU checks explicitly load the wheel's dynamic ggml plugins before querying offload support.

Repeat the initialization check without loading model weights:

```powershell
.\python_embeded\python.exe .\ComfyUI\custom_nodes\ComfyUI-PromptEnvy\tools\qwen_forge_isolation\setup.py --check
```

Restore the exact original Forge imports, then restart ComfyUI:

```powershell
.\python_embeded\python.exe .\ComfyUI\custom_nodes\ComfyUI-PromptEnvy\tools\qwen_forge_isolation\setup.py --remove
```

Rollback keeps the private environment/logs and refuses to overwrite Forge files edited or updated since activation. Remove isolation before updating Forge, then set it up again afterward. Failed setup attempts also retain their private folders/logs for diagnosis; they do not activate the backend.

The native probe verifies backend initialization and available GPU/vision support. Actual model compatibility, inference, and available GPU memory still depend on the selected GGUF/projector and host GPU. Transport and rollback were tested in the cloud with a fake native backend; Windows CUDA inference needs the probe and a real generation on the Windows machine.

Upstream Forge source reviewed: [huchukato/ComfyUI-QwenVL-Mod, 2185ecc](https://github.com/huchukato/ComfyUI-QwenVL-Mod/tree/2185ecc08007ed33b11c3fbfae88f7b415395a7c). Native wheel: [JamePeng v0.4.12-cu124-win-20261225](https://github.com/JamePeng/llama-cpp-python/releases/tag/v0.4.12-cu124-win-20261225).
