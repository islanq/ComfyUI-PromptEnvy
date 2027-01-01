"""The server routes the editor calls."""
import asyncio
import json
import sqlite3

from aiohttp import web
import folder_paths

from ..lora import loras
from . import reboot
from ..prompts import recipes
from ..shared.console_output import announce
from ..prompts.counter import counts
from ..comfy_nodes.director import preview_clients
from ..prompts.engine import WILDCARDS
from ..records.history import history
from .previews import preview, test_condition
from .responses import NO_STORE, error_response, json_only, read_part, reports_errors, storage_response
from ..prompts.snippets import library
from ..records.storage import database
from ..prompts.wildcard_editor import edit_list, watch_wildcards, wildcard_names


def register(server):
    @server.routes.post("/promptenvy/setting")
    @json_only
    async def setting_state(request):
        labels = {
            "DisplayLoaded": "Display LoRAs loaded", "ForcePopulate": "Force LoRA populate",
            "RememberSize": "Remember window size", "RememberPlacement": "Remember window placement",
            "Watch": "Watch wildcard files", "RemoveUnderscores": "Auto remove underscores",
            "MonitorCache": "Start seed and cache monitoring automatically",
            "Record": "Record executed prompts", "Locked": "Locked", "Broadcast": "Broadcast",
            "NegativePrompts": "Enable negative prompts", "NextWords": "Predict next words",
            "Magnifier": "Magnify text while selecting",
        }
        data = await request.json()
        if not isinstance(data, dict) or not isinstance(data.get("key"), str) or data["key"] not in labels or type(data.get("enabled")) is not bool:
            raise web.HTTPBadRequest()
        key, enabled = data["key"], data["enabled"]
        if key == "DisplayLoaded":
            loras.set_display(data.get("client_id"), enabled)
        if not data.get("silent"):
            announce(f"{labels[key]}: {'ACTIVATED' if enabled else 'DEACTIVATED'}")
        return web.json_response({"enabled": enabled})

    @server.routes.get("/promptenvy/lora-thumbnail")
    async def lora_thumbnail(request):
        from ..lora.lora_browser import thumbnail
        try:
            image = await asyncio.to_thread(thumbnail, folder_paths, request.query.get("name"))
        except (OSError, ValueError, ImportError):
            image = None
        if not image:
            raise web.HTTPNotFound()
        return web.Response(body=image, content_type="image/jpeg", headers={"Cache-Control": "private, max-age=60"})

    @server.routes.get("/promptenvy/lora-roots")
    async def lora_roots(request):
        return web.json_response(await asyncio.to_thread(loras.roots, folder_paths),
                                 headers=NO_STORE)

    @server.routes.get("/promptenvy/scripts")
    @reports_errors()
    async def script_catalog(request):
        from ..scripting.microscript import suggestions
        return web.json_response(await asyncio.to_thread(suggestions), headers=NO_STORE)

    @server.routes.get("/promptenvy/wildcards")
    async def list_wildcards(request):
        return web.json_response(await asyncio.to_thread(wildcard_names))

    @server.routes.get("/promptenvy/wildcards/watch")
    async def wildcard_changes(request):
        state = await asyncio.to_thread(watch_wildcards, request.query.get("version"), request.query.get("name"))
        return web.json_response(state, headers=NO_STORE)

    @server.routes.post("/promptenvy/condition")
    async def condition_preview(request):
        try:
            result = await asyncio.to_thread(test_condition, await request.json())
            return web.json_response(result)
        except (ValueError, TypeError, KeyError, OSError, RuntimeError, ImportError, AttributeError) as exc:
            return error_response(exc)

    @server.routes.post("/promptenvy/director")
    @reports_errors()
    async def director_preview(request):
        return web.json_response(await asyncio.to_thread(preview_clients, await request.json()))

    @server.routes.post("/promptenvy/api-debug")
    async def api_debug(request):
        from ..scripting.script_civitai import last_response
        return web.json_response(last_response(), headers=NO_STORE)

    @server.routes.post("/promptenvy/pre-preview")
    @reports_errors()
    async def pre_preview_cleanup(request):
        result = await asyncio.to_thread(recipes.clean_templates, await request.json())
        return web.json_response(result)

    @server.routes.post("/promptenvy/resolve")
    @reports_errors("Cannot read wildcard file", status=400, failures=(OSError, RuntimeError))
    async def resolve_preview(request):
        result = await asyncio.to_thread(preview, await request.json())
        return web.json_response(result)

    def profile_path(request, kind):
        return database(server.user_manager, request, kind)

    @server.routes.post("/promptenvy/system-prompt")
    @json_only
    @reports_errors("Could not access the system prompt file.")
    async def system_prompt_request(request):
        from ..ai.local_ai import manage_system_prompt
        path = profile_path(request, "ai_system_prompt").with_suffix(".txt")
        result = await asyncio.to_thread(manage_system_prompt, path, await request.json())
        return storage_response(result, path)

    @server.routes.post("/promptenvy/ai-presets")
    @json_only
    @reports_errors("Could not access AI presets")
    async def ai_presets_request(request):
        from ..ai.local_ai import manage_presets
        path = profile_path(request, "ai_presets").with_suffix(".json")
        result = await asyncio.to_thread(manage_presets, path, await request.json())
        return storage_response(result, path)

    @server.routes.post("/promptenvy/reference-image")
    @reports_errors()
    async def reference_image(request):
        from ..comfy_nodes.image_url import download
        from ..ai.vision import normalize
        data = await request.json()
        if not isinstance(data, dict) or not isinstance(data.get("url"), str):
            raise ValueError("Enter a direct image URL.")
        raw = await asyncio.to_thread(download, data["url"])
        image, _ = await asyncio.to_thread(normalize, raw, 1536)
        return web.Response(body=image, content_type="image/jpeg", headers=NO_STORE)

    @server.routes.post("/promptenvy/local-ai")
    @json_only
    async def local_ai_request(request):
        from ..ai.local_ai import IncompleteReply, run
        from ..ai.native_ai import watch
        debug = None
        status = 200
        try:
            data = await request.json()
            if isinstance(data, dict) and data.get("debug") is True:
                debug = {}
            if isinstance(data, dict) and isinstance(data.get("request"), str) and isinstance(data.get("client_id"), str):
                watch(data["request"], lambda text: server.send_sync(
                    "promptenvy-ai", {"request": data["request"], "text": text}, data["client_id"]))
            result = await asyncio.to_thread(run, data, debug=debug)
        except IncompleteReply as exc:
            result, status = {"error": str(exc), "retryable": True}, 422
        except ValueError as exc:
            result, status = {"error": str(exc)}, 400
        if debug:
            result = {**result, "debug": debug}
        return web.json_response(result, status=status, headers=NO_STORE)

    @server.routes.post("/promptenvy/community")
    @json_only
    @reports_errors("Could not read the community collections")
    async def community_collections(request):
        from ..records.community import community
        path = profile_path(request, "community")
        return storage_response(await asyncio.to_thread(community, path, await request.json()), path)

    @server.routes.post("/promptenvy/transfer")
    @json_only
    @reports_errors("Transfer failed. Check storage and file permissions.", status=400,
                    failures=(OSError, sqlite3.Error, RuntimeError))
    async def transfer_data(request):
        from ..records.transfer import MAX_BYTES, export_data, restore
        try:
            if request.content_length and request.content_length > MAX_BYTES:
                raise ValueError("Transfer exceeds 64 MiB")
            data = await request.json()
            kinds = ["snippets", "history", "memory"]
            paths = {key: profile_path(request, key) for key in kinds}
            paths["presets"] = profile_path(request, "ai_presets").with_suffix(".json")
            paths["system_prompt"] = profile_path(request, "ai_system_prompt").with_suffix(".txt")
            if data["action"] == "restore":
                result = await asyncio.to_thread(restore, paths, data["bundle"])
            elif data["action"] == "backup":
                result = await asyncio.to_thread(export_data, paths)
            elif data["action"] == "prompt" and isinstance(data.get("templates"), dict):
                result = await asyncio.to_thread(export_data, paths, data["templates"])
            else:
                raise ValueError("Unknown transfer operation")
            return storage_response(result, *paths.values(), WILDCARDS)
        except (KeyError, TypeError, AttributeError, RecursionError, OverflowError) as exc:
            raise ValueError("Malformed PromptEnvy bundle") from exc

    @server.routes.post("/promptenvy/memory")
    @json_only
    @reports_errors("Memory unavailable")
    async def prompt_memory(request):
        from ..records.memory import memory
        path = profile_path(request, "memory")
        result = await asyncio.to_thread(memory, path, await request.json())
        return storage_response(result, path)

    @server.routes.get("/promptenvy/image-archive")
    @server.routes.post("/promptenvy/image-archive")
    @reports_errors("Image archive storage unavailable")
    async def prompt_image_archive(request):
        from ..records.image_archive import list_imports, read_preview, save_import

        kind = "history" if request.method == "GET" and request.query.get("history") == "1" else "imports"
        path = profile_path(request, kind)
        if request.method == "GET":
            if "digest" in request.query:
                image = await asyncio.to_thread(read_preview, path, request.query["digest"])
                if image is None:
                    raise web.HTTPNotFound()
                return web.Response(body=image, content_type="image/webp", headers={"Cache-Control": "private"})
            page = max(0, min(100000, int(request.query.get("page", "0"))))
            result = await asyncio.to_thread(list_imports, path, request.query.get("q", "")[:256], page)
        else:
            reader = await request.multipart()
            part = await reader.next()
            if part is None or part.name != "image":
                raise ValueError("Image upload missing.")
            raw = await read_part(part, 64 * 1024 * 1024, "Choose an image under 64 MiB.")
            metadata = await reader.next()
            content = b""
            if metadata is not None and metadata.name == "metadata":
                content = await read_part(metadata, 16 * 1024 * 1024, "Image metadata exceeds 16 MiB.")
            result = await asyncio.to_thread(save_import, path, raw, part.filename or "Image",
                                             json.loads(content) if content else {})
        return storage_response(result, path)

    @server.routes.get("/promptenvy/inspector")
    @server.routes.post("/promptenvy/inspector")
    @reports_errors("Inspector storage unavailable", invalid=(ValueError, TypeError))
    async def prompt_inspector(request):
        from ..records.inspector_storage import diagnostics
        path = profile_path(request, "inspector")
        data = dict(request.query) if request.method == "GET" else await request.json()
        result = await asyncio.to_thread(diagnostics, path, request.method, data)
        return storage_response(result, path)

    @server.routes.get("/promptenvy/history")
    @server.routes.post("/promptenvy/history")
    @server.routes.patch("/promptenvy/history")
    @server.routes.delete("/promptenvy/history")
    @json_only
    @reports_errors("History storage unavailable")
    async def prompt_history(request):
        path = profile_path(request, "history")
        if request.method == "GET":
            data = dict(request.query)
        else:
            data = await request.json()
        result = await asyncio.to_thread(history, path, request.method, data)
        return storage_response(result, path)

    @server.routes.post("/promptenvy/lora-folder")
    @json_only
    @reports_errors("Could not open the folder")
    async def lora_folder(request):
        if not reboot.local(request):
            return error_response("Folders can only be opened from the computer running ComfyUI.", 403)
        from ..lora.lora_files import reveal
        await asyncio.to_thread(reveal, folder_paths, (await request.json()).get("name"))
        return web.json_response({"opened": True})

    @server.routes.post("/promptenvy/tokens")
    async def token_counts(request):
        try:
            result = await asyncio.to_thread(counts, await request.json())
            return web.json_response(result)
        except ValueError:
            raise web.HTTPBadRequest()
        except (ImportError, OSError, RuntimeError, TypeError):
            raise web.HTTPServiceUnavailable()

    @server.routes.post("/promptenvy/list")
    @json_only
    @reports_errors("List unavailable or read-only", status=400, failures=(OSError, RuntimeError))
    async def wildcard_editor(request):
        return web.json_response(await asyncio.to_thread(edit_list, await request.json()))

    @server.routes.post("/promptenvy/snippets")
    @json_only
    @reports_errors("Snippet storage unavailable")
    async def snippets_request(request):
        path = profile_path(request, "snippets")
        result = await asyncio.to_thread(library, path, await request.json())
        return storage_response(result, path)
