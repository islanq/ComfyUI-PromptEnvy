from .console_output import announce
import hashlib
import json
from . import script_settings
import uuid
import re
import time

from .seeds import EnvySeed, EnvySeedRepeater
from .generation_info import EnvyInfo
from .thief import ThiefWidget, ThiefKSampler, ThiefReceiver, ThiefReadWidget, ThiefReadKSampler
from .image_url import EnvyLoadImageURL
from .wildcard_readers import wildcard_files, wildcard_signature, wildcard_roots
from .engine import WILDCARDS, resolve
from . import recipes, loras, conditions, adapters
from .comparison import Sweep, ComparisonGrid
from .png_metadata import SaveImage
from .storage import database
from .snippets import decode, expand, library
from .inputs import PromptEnvyInput, merge
from .image_traits import EnvyImageTraits
from .identity_edit import EnvyIdentityEdit
from .director import EnvyousClient, prepare, preview_clients, resolve_variables, mapping_table, map_loras


class PromptEnvy:
    CATEGORY = "PromptEnvy"
    FUNCTION = "generate"
    RETURN_TYPES = ("STRING", "STRING", "STRING", "LORA_STACK", "STRING", "STRING", adapters.TYPE, "ENVY_INFO")
    RETURN_NAMES = ("positive", "negative", "metadata", "lora_stack", "positive_clean", "negative_clean", "adapter", "info")

    @classmethod
    def INPUT_TYPES(cls):
        def editor(default=""):
            return ("STRING", {"multiline": True, "dynamicPrompts": False, "default": default})

        return {
            "required": {
                "positive": editor("a {red|blue} bicycle, __lighting__"),
                "negative": editor(),
                "seed": ("INT", {"default": 0, "min": 0, "max": 2**53 - 1,
                                 "control_after_generate": True,
                                 "tooltip": "Repeat prompt choices with a fixed seed, or change it for a new variation."}),
                "cleanup": ("BOOLEAN", {"default": False}),
                "locked": ("BOOLEAN", {"default": False, "tooltip": "Use the current text literally. Restore templates in Resolve / Preview to recover the original prompts."}),
            },
            "hidden": {"api_snapshot": "ENVY_API_SNAPSHOT", "unique_id": "UNIQUE_ID", "script_scope": "ENVY_SCRIPT_SCOPE"},
            "optional": {
                "input_1": ("STRING", {"forceInput": True}),
                "caption": ("STRING", {"forceInput": True}),
                "inputs": ("PROMPTENVY_INPUTS",),
                "recipe": ("PROMPTENVY_RECIPE",),
                "broadcast": ("BOOLEAN", {"default": False, "tooltip": "Share the seed, variables and base adapter with Envyous Clients using this Director name."}),
                "director": ("STRING", {"default": "Main", "tooltip": "Enter the same name on each client. Enable only one broadcaster per name."}),
                "macros": ("PROMPTENVY_LIBRARY", {"tooltip": "Save or insert reusable text and macros for either prompt."}),
                "variables": ("PROMPTENVY_VARIABLES",),
                "adapter": (adapters.TYPE,),
                "seed_source": ("PROMPTENVY_SEED_SOURCE",),
                "image": ("IMAGE", {"tooltip": "Krea 2 reference for the positive prompt. Needs the adapter route. Refer to it as Picture 1."}),
                "image_2": ("IMAGE", {"tooltip": "A second Krea 2 reference. Refer to it as Picture 2, or Picture 1 when used alone."}),
            },
        }

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        # Wildcard files can change independently of the graph.
        if kwargs["locked"]:
            return True
        # Recompute native TextGen calls and their consumers on each queue.
        for key in ("positive", "negative", "macros", "variables"):
            text = kwargs.get(key)
            if isinstance(text, str) and re.search(r"\blocal\.textGen\s*\(", text):
                return float("nan")
        return wildcard_signature(WILDCARDS)

    @script_settings.scoped
    def generate(self, positive, negative, seed, cleanup, locked, input_1="", caption="", inputs=(), unique_id=None, macros="{}", recipe="", trace=None, director="Main", broadcast=False, variables="[]", adapter=None, seed_source="", api_snapshot=None, image=None, image_2=None):
        direct = {"input_1": input_1, "caption": caption}
        pos, neg = positive, negative
        sources = json.loads(api_snapshot) if locked and api_snapshot else []
        picks = {"positive": [], "negative": []}
        state = {}
        # Locked prompts bypass expansion, but queued Director values can still drive switches.
        if locked and broadcast and variables:
            captured = json.loads(variables)
            if isinstance(captured, dict) and "values" in captured:
                state = captured
        if not locked:
            if broadcast and variables:
                state = json.loads(variables)
                if not isinstance(state, dict) or "values" not in state:
                    state = resolve_variables(state, seed)
                values = state["values"]
                if any(binding.name in values for binding in inputs):
                    raise ValueError("Named inputs and variables must have distinct names")
                direct.update(values)
            definitions = decode(macros)
            pos, pos_vars = merge(expand(positive, definitions), "positive", inputs, direct)
            neg, neg_vars = merge(expand(negative, definitions), "negative", inputs, direct)
            pos = resolve(pos, seed, pos_vars, cleanup and not recipe, picks=picks["positive"], sources=sources)
            positive_count = len(sources)
            neg = resolve(neg, seed + 2**53, neg_vars, cleanup and not recipe, picks=picks["negative"], sources=sources)
            for index, source in enumerate(sources):
                source["side"] = "positive" if index < positive_count else "negative"
            if broadcast:
                table = mapping_table(state)
                pos = map_loras(pos, table, state.get("family", ""))
                neg = map_loras(neg, table, state.get("family", ""))
            if cleanup and recipe:
                plan = recipes.parse(recipe)
                pos = recipes.run(pos, plan["positive"], trace["positive"] if trace else None)
                neg = recipes.run(neg, plan["negative"], trace["negative"] if trace else None)
        metadata = json.dumps({
            "seed": seed, "locked": locked, "cleanup": cleanup,
            "recipe": recipe, "picks": picks, "variables": state.get("values", {}),
            "family": state.get("family", ""),
            "templates": {"positive": positive, "negative": negative},
            "positive": pos, "negative": neg,
        }, ensure_ascii=False)
        stack, positive_clean, negative_clean = loras.extract(pos, neg)
        images = [picture for picture in (image, image_2) if picture is not None]
        plan = adapters.bind(adapter, stack, positive_clean, negative_clean, images)
        extra = {"api_sources": sources} if sources else {}
        if plan is not None and adapter.stack:
            extra["adapter_loras"] = plan.stack
        info = json.dumps({**json.loads(metadata), **extra}, ensure_ascii=False) if extra else metadata
        result = (pos, neg, metadata, stack, positive_clean, negative_clean, plan, info)
        if unique_id is not None:
            return {"ui": {"promptenvy": [metadata], "promptenvy_picks": [picks], "promptenvy_run": [uuid.uuid4().hex]}, "result": result}
        return result


class EnvyTrigger:
    CATEGORY = "PromptEnvy"
    RETURN_TYPES = ()
    FUNCTION = "consume"
    DESCRIPTION = "Connect any output and queue only its upstream branch. Blank IDs use the node number."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"source": ("*", {"forceInput": True}),
                             "trigger_id": ("STRING", {"default": ""})}}

    @classmethod
    def VALIDATE_INPUTS(cls, input_types):
        return True  # Accept any connected socket type.

    def consume(self, source, trigger_id=""):
        return ()


class EnvyGo(EnvyTrigger):
    DESCRIPTION = "Connect an output and press GO to queue its branch."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"source": ("*", {"forceInput": True})}}


class EnvyThief:
    CATEGORY = "PromptEnvy"
    DESCRIPTION = "Pass a connected value through when a downstream node runs."
    RETURN_TYPES = ("*",)
    RETURN_NAMES = ("value",)
    FUNCTION = "transmit"

    @classmethod
    def INPUT_TYPES(cls):
        return {"optional": {"source": ("*", {"forceInput": True})}}

    @classmethod
    def VALIDATE_INPUTS(cls, input_types):
        return True

    def transmit(self, source=None):
        return (source,)


class EnvyTriggerOutput(EnvyTrigger):
    # Only the explicitly submitted branch gets an execution target.
    CATEGORY = "_promptenvy"
    OUTPUT_NODE = True
    DEPRECATED = True


class SeedPreview(PromptEnvy):
    """Transient output for a preview queue containing only prompt dependencies."""
    CATEGORY = "_promptenvy"
    OUTPUT_NODE = True
    RETURN_TYPES = ()
    RETURN_NAMES = ()
    FUNCTION = "preview_branch"

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        return float("nan")

    def preview_branch(self, **kwargs):
        kwargs.pop("unique_id", None)
        pos, neg, *_, metadata = self.generate(**kwargs)
        return {"ui": {"envy_preview": [metadata]}, "result": ()}


NODE_CLASS_MAPPINGS = {"EnvyThief": EnvyThief, "EnvyGo": EnvyGo, "EnvyTrigger": EnvyTrigger, "EnvyTriggerOutput": EnvyTriggerOutput,
                       "EnvyThiefWidget": ThiefWidget, "EnvyThiefKSampler": ThiefKSampler,
                       "EnvyThiefReceiver": ThiefReceiver, "EnvyThiefReadWidget": ThiefReadWidget,
                       "EnvyThiefReadKSampler": ThiefReadKSampler,
                       "EnvyLoadImageURL": EnvyLoadImageURL, "EnvyImageTraits": EnvyImageTraits,
                       "EnvyIdentityEdit": EnvyIdentityEdit,
                       "EnvySeedRepeater": EnvySeedRepeater, "EnvyInfo": EnvyInfo,
                       "EnvySeed": EnvySeed, "PromptEnvySeedPreview": SeedPreview,
                       "EnvyousClient": EnvyousClient, "PromptEnvy": PromptEnvy, "PromptEnvyInput": PromptEnvyInput,
                       "EnvyLoadAdapter": adapters.EnvyLoadAdapter,
                       "EnvyAdaptationLoader": adapters.EnvyAdaptationLoader,
                       "PromptEnvyApplyLoRAs": loras.ApplyLoRAs}
NODE_DISPLAY_NAME_MAPPINGS = {"EnvyThief": "Envy Thief", "EnvyGo": "Envy GO", "EnvyLoadImageURL": "Envy Load Image URL",
                              "EnvyImageTraits": "Envy Image Traits", "EnvyIdentityEdit": "Envy Identity Edit",
                              "EnvyThiefWidget": "Envy Thief · Widget (legacy)", "EnvyThiefKSampler": "Envy Thief · KSampler (legacy)",
                              "EnvyThiefReceiver": "Envy Thief · Receiver", "EnvyThiefReadWidget": "Envy Thief · Widget",
                              "EnvyThiefReadKSampler": "Envy Thief · KSampler",
                              "EnvySeedRepeater": "EnvySeed Repeater", "EnvyInfo": "EnvyInfo",
                              "EnvySeed": "EnvySeed", "PromptEnvySeedPreview": "PromptEnvy Preview (internal)",
                              "EnvyousClient": "Envyous Client", "PromptEnvy": "PromptEnvy", "PromptEnvyInput": "PromptEnvy Input",
                              "EnvyLoadAdapter": "EnvyLoad Adapter",
                              "EnvyAdaptationLoader": "EnvyAdaptation - Loader",
                              "PromptEnvyApplyLoRAs": "PromptEnvy Apply LoRAs"}

conditions.register(NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS)
NODE_CLASS_MAPPINGS.update(PromptEnvySaveImage=SaveImage, PromptEnvySweep=Sweep, PromptEnvyComparisonGrid=ComparisonGrid)
NODE_DISPLAY_NAME_MAPPINGS.update(PromptEnvySaveImage="PromptEnvy Save Image", PromptEnvySweep="PromptEnvy Sweep", PromptEnvyComparisonGrid="PromptEnvy Comparison Grid")

WEB_DIRECTORY = "./web"


def preview(data):
    if not isinstance(data, dict) or not all(isinstance(data.get(k), str)
                                             for k in ("positive", "negative")):
        raise ValueError("Expected positive and negative text")
    seed = data.get("seed")
    if type(seed) is not int or not 0 <= seed < 2**53:
        raise ValueError("Invalid seed")
    if type(data.get("cleanup")) is not bool:
        raise ValueError("Invalid cleanup setting")
    trace = {"positive": [], "negative": []} if data.get("dryRun") else None
    pos, neg, *_, metadata = PromptEnvy().generate(data["positive"], data["negative"], seed,
                                       data["cleanup"], False, macros=data.get("macros", "{}"),
                                       recipe=data.get("recipe", ""), trace=trace, broadcast=True,
                                       variables=json.dumps(data.get("variables", [])))
    result = {"positive": pos, "negative": neg, **({"trace": trace} if trace else {})}
    if data.get("includePicks"):
        info = json.loads(metadata)
        result["picks"] = info["picks"]
        if info.get("api_sources"):
            result["api_sources"] = info["api_sources"]
    return result


def test_condition(data):
    if not isinstance(data, dict) or not isinstance(data.get("rule"), dict):
        raise ValueError("Expected a condition")
    rule = data["rule"].copy()
    if "upstream" in data:
        source = data["upstream"]
        if not isinstance(source, dict) or type(source.get("locked")) is not bool:
            raise ValueError("Invalid upstream prompt")
        if type(source.get("seed")) is not int or not 0 <= source["seed"] < 2**53:
            raise ValueError("Invalid seed")
        if source["locked"] and source.get("broadcast"):
            source = dict(source, variables=json.dumps(resolve_variables(source["variables"], source["seed"])))
        outputs = PromptEnvy().generate(**{key: source[key] for key in (
            "positive", "negative", "seed", "cleanup", "locked", "macros", "recipe", "broadcast", "variables")})
        for key, slot in data.get("links", {}).items():
            if key not in ("metadata", "lora_stack", "text") or slot not in (0, 1, 2, 3, 4, 5):
                raise ValueError("Invalid condition link")
            rule[key] = outputs[slot]
    return conditions.evaluate(**rule)


def _list_names(paths):
    from .engine import TOKEN
    names = set()
    for root, path in paths:
        name = path.relative_to(root).with_suffix("").as_posix()
        if TOKEN.fullmatch(f"__{name}__") and "__" not in name:
            names.add(name)
    return sorted(names)


def wildcard_names(root=WILDCARDS):
    return _list_names((folder, path) for folder in wildcard_roots(root) for path in wildcard_files(folder))


def watch_wildcards(version, name, root=WILDCARDS):
    from pathlib import Path
    from .wildcard_editor import edit_list
    signature = wildcard_signature(root)
    current = hashlib.sha256(repr(signature).encode("utf-8")).hexdigest()
    result = {"version": current}
    if version != current:
        result["names"] = _list_names((Path(row[0]), Path(row[1])) for row in signature)
    if name:
        try:
            result["revision"] = edit_list({"action": "revision", "name": name}, root)
        except (ValueError, OSError):
            result["revision"] = None
    return result


def bind_locked_sources(data):
    """Include matching locked records in the cache key without another lookup."""
    workflow = (data.get("extra_data") or {}).get("extra_pnginfo") or {}
    graph = workflow.get("workflow") or {}
    nodes = graph.get("nodes") if isinstance(graph, dict) else None
    props = {str(n.get("id")): n.get("properties") for n in nodes or []
             if isinstance(n, dict) and n.get("type") == "PromptEnvy"}
    for key, entry in data["prompt"].items():
        if not isinstance(entry, dict) or entry.get("class_type") != "PromptEnvy":
            continue
        fields = entry.get("inputs", {})
        fields.pop("api_snapshot", None)
        saved = props.get(str(key))
        if not fields.get("locked") or not isinstance(saved, dict):
            continue
        baseline = saved.get("promptEnvyLockedText")
        records = saved.get("promptEnvyApiSources")
        if not isinstance(baseline, dict) or not isinstance(records, list):
            continue
        matches = [r for r in records if isinstance(r, dict) and isinstance(r.get("image"), dict)
                   and r.get("side") in ("positive", "negative")
                   and baseline.get(r["side"]) == fields.get(r["side"])]
        if matches:
            fields["api_snapshot"] = json.dumps(matches, ensure_ascii=False)


def prepare_queue(data, send):
    script_settings.bind_queue(data)
    # Broadcast-only sources may have no executable output dependencies. Forward
    # the exact queue draw even when the executor never calls EnvySeed.emit.
    prompt = data.get("prompt")
    client = data.get("client_id")
    if not isinstance(prompt, dict):
        return prepare(data)
    bind_locked_sources(data)
    random_ids = [key for key, node in prompt.items() if isinstance(node, dict)
                  and node.get("class_type") == "EnvySeed" and node.get("inputs", {}).get("seed") == -1]
    stamp = time.time_ns() // 1000
    for key, node in prompt.items():
        if isinstance(node, dict) and node.get("class_type") == "EnvySeed":
            node.pop("envy_draw_time", None)
    for key in random_ids:
        prompt[key]["envy_draw_time"] = stamp
    result = prepare(data)
    if random_ids and isinstance(client, str) and client:
        draws = [{"id": str(key), "seed": prompt[key]["inputs"]["seed"],
                  "identity": prompt[key]["inputs"].get("identity")} for key in random_ids]
        send("promptenvy-seeds", {"draws": draws, "stamp": stamp}, client)
    return result


try:
    from server import PromptServer
except ModuleNotFoundError as exc:
    if exc.name != "server":
        raise
else:
    import asyncio
    import sqlite3
    from aiohttp import web
    import folder_paths

    from .responses import NO_STORE, error_response, json_only, read_part, reports_errors, storage_response
    from .user_files import migrate, settings_middleware
    from . import reboot
    reboot.register(PromptServer.instance.routes)
    migrate()
    PromptServer.instance.app.middlewares.append(script_settings.middleware(PromptServer.instance.user_manager))
    PromptServer.instance.app.middlewares.append(settings_middleware(PromptServer.instance.user_manager))
    loras.register_paths(folder_paths)
    PromptServer.instance.add_on_prompt_handler(lambda data: prepare_queue(data, PromptServer.instance.send_sync))

    def free_local_model(data):
        from .native_ai import release
        release()
        return data

    PromptServer.instance.add_on_prompt_handler(free_local_model)

    @PromptServer.instance.routes.post("/promptenvy/setting")
    @json_only
    async def setting_state(request):
        labels = {
            "DisplayLoaded": "Display LoRAs loaded", "ForcePopulate": "Force LoRA populate",
            "RememberSize": "Remember window size", "RememberPlacement": "Remember window placement",
            "Watch": "Watch wildcard files", "RemoveUnderscores": "Auto remove underscores",
            "MonitorCache": "Start seed and cache monitoring automatically",
            "Record": "Record executed prompts", "Locked": "Locked", "Broadcast": "Broadcast",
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

    @PromptServer.instance.routes.get("/promptenvy/lora-thumbnail")
    async def lora_thumbnail(request):
        from .lora_browser import thumbnail
        try:
            image = await asyncio.to_thread(thumbnail, folder_paths, request.query.get("name"))
        except (OSError, ValueError, ImportError):
            image = None
        if not image:
            raise web.HTTPNotFound()
        return web.Response(body=image, content_type="image/jpeg", headers={"Cache-Control": "private, max-age=60"})

    @PromptServer.instance.routes.get("/promptenvy/lora-roots")
    async def lora_roots(request):
        return web.json_response(await asyncio.to_thread(loras.roots, folder_paths),
                                 headers=NO_STORE)

    @PromptServer.instance.routes.get("/promptenvy/scripts")
    @reports_errors()
    async def script_catalog(request):
        from .microscript import suggestions
        return web.json_response(await asyncio.to_thread(suggestions), headers=NO_STORE)

    @PromptServer.instance.routes.get("/promptenvy/wildcards")
    async def list_wildcards(request):
        return web.json_response(await asyncio.to_thread(wildcard_names))

    @PromptServer.instance.routes.get("/promptenvy/wildcards/watch")
    async def wildcard_changes(request):
        state = await asyncio.to_thread(watch_wildcards, request.query.get("version"), request.query.get("name"))
        return web.json_response(state, headers=NO_STORE)

    @PromptServer.instance.routes.post("/promptenvy/condition")
    async def condition_preview(request):
        try:
            result = await asyncio.to_thread(test_condition, await request.json())
            return web.json_response(result)
        except (ValueError, TypeError, KeyError, OSError, RuntimeError, ImportError, AttributeError) as exc:
            return error_response(exc)

    @PromptServer.instance.routes.post("/promptenvy/director")
    @reports_errors()
    async def director_preview(request):
        return web.json_response(await asyncio.to_thread(preview_clients, await request.json()))

    @PromptServer.instance.routes.post("/promptenvy/api-debug")
    async def api_debug(request):
        from .script_civitai import last_response
        return web.json_response(last_response(), headers=NO_STORE)

    @PromptServer.instance.routes.post("/promptenvy/pre-preview")
    @reports_errors()
    async def pre_preview_cleanup(request):
        result = await asyncio.to_thread(recipes.clean_templates, await request.json())
        return web.json_response(result)

    @PromptServer.instance.routes.post("/promptenvy/resolve")
    @reports_errors("Cannot read wildcard file", status=400, failures=(OSError, RuntimeError))
    async def resolve_preview(request):
        result = await asyncio.to_thread(preview, await request.json())
        return web.json_response(result)

    from .history import history

    def profile_path(request, kind):
        return database(PromptServer.instance.user_manager, request, kind)

    @PromptServer.instance.routes.post("/promptenvy/system-prompt")
    @json_only
    @reports_errors("Could not access the system prompt file.")
    async def system_prompt_request(request):
        from .local_ai import manage_system_prompt
        path = profile_path(request, "ai_system_prompt").with_suffix(".txt")
        result = await asyncio.to_thread(manage_system_prompt, path, await request.json())
        return storage_response(result, path)

    @PromptServer.instance.routes.post("/promptenvy/ai-presets")
    @json_only
    @reports_errors("Could not access AI presets")
    async def ai_presets_request(request):
        from .local_ai import manage_presets
        path = profile_path(request, "ai_presets").with_suffix(".json")
        result = await asyncio.to_thread(manage_presets, path, await request.json())
        return storage_response(result, path)

    @PromptServer.instance.routes.post("/promptenvy/reference-image")
    @reports_errors()
    async def reference_image(request):
        from .image_url import download
        from .vision import normalize
        data = await request.json()
        if not isinstance(data, dict) or not isinstance(data.get("url"), str):
            raise ValueError("Enter a direct image URL.")
        raw = await asyncio.to_thread(download, data["url"])
        image, _ = await asyncio.to_thread(normalize, raw, 1536)
        return web.Response(body=image, content_type="image/jpeg", headers=NO_STORE)

    @PromptServer.instance.routes.post("/promptenvy/local-ai")
    @json_only
    async def local_ai_request(request):
        from .local_ai import IncompleteReply, run
        from .native_ai import watch
        debug = None
        status = 200
        try:
            data = await request.json()
            if isinstance(data, dict) and data.get("debug") is True:
                debug = {}
            if isinstance(data, dict) and isinstance(data.get("request"), str) and isinstance(data.get("client_id"), str):
                watch(data["request"], lambda text: PromptServer.instance.send_sync(
                    "promptenvy-ai", {"request": data["request"], "text": text}, data["client_id"]))
            result = await asyncio.to_thread(run, data, debug=debug)
        except IncompleteReply as exc:
            result, status = {"error": str(exc), "retryable": True}, 422
        except ValueError as exc:
            result, status = {"error": str(exc)}, 400
        if debug:
            result = {**result, "debug": debug}
        return web.json_response(result, status=status, headers=NO_STORE)

    @PromptServer.instance.routes.post("/promptenvy/community")
    @json_only
    @reports_errors("Could not read the community collections")
    async def community_collections(request):
        from .community import community
        path = profile_path(request, "community")
        return storage_response(await asyncio.to_thread(community, path, await request.json()), path)

    @PromptServer.instance.routes.post("/promptenvy/transfer")
    @json_only
    @reports_errors("Transfer failed. Check storage and file permissions.", status=400,
                    failures=(OSError, sqlite3.Error, RuntimeError))
    async def transfer_data(request):
        from .transfer import MAX_BYTES, export_data, restore
        try:
            if request.content_length and request.content_length > MAX_BYTES:
                raise ValueError("Transfer exceeds 64 MiB")
            data = await request.json()
            kinds = ["snippets", "history", "memory"]
            paths = {key: profile_path(request, key) for key in kinds}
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

    @PromptServer.instance.routes.post("/promptenvy/memory")
    @json_only
    @reports_errors("Memory unavailable")
    async def prompt_memory(request):
        from .memory import memory
        path = profile_path(request, "memory")
        result = await asyncio.to_thread(memory, path, await request.json())
        return storage_response(result, path)

    @PromptServer.instance.routes.get("/promptenvy/image-archive")
    @PromptServer.instance.routes.post("/promptenvy/image-archive")
    @reports_errors("Image archive storage unavailable")
    async def prompt_image_archive(request):
        from .image_archive import list_imports, read_preview, save_import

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

    @PromptServer.instance.routes.get("/promptenvy/inspector")
    @PromptServer.instance.routes.post("/promptenvy/inspector")
    @reports_errors("Inspector storage unavailable", invalid=(ValueError, TypeError))
    async def prompt_inspector(request):
        from .inspector_storage import diagnostics
        path = profile_path(request, "inspector")
        data = dict(request.query) if request.method == "GET" else await request.json()
        result = await asyncio.to_thread(diagnostics, path, request.method, data)
        return storage_response(result, path)

    @PromptServer.instance.routes.get("/promptenvy/history")
    @PromptServer.instance.routes.post("/promptenvy/history")
    @PromptServer.instance.routes.patch("/promptenvy/history")
    @PromptServer.instance.routes.delete("/promptenvy/history")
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

    @PromptServer.instance.routes.post("/promptenvy/lora-folder")
    @json_only
    @reports_errors("Could not open the folder")
    async def lora_folder(request):
        if not reboot.local(request):
            return error_response("Folders can only be opened from the computer running ComfyUI.", 403)
        from .lora_files import reveal
        await asyncio.to_thread(reveal, folder_paths, (await request.json()).get("name"))
        return web.json_response({"opened": True})

    from .counter import counts

    @PromptServer.instance.routes.post("/promptenvy/tokens")
    async def token_counts(request):
        try:
            result = await asyncio.to_thread(counts, await request.json())
            return web.json_response(result)
        except ValueError:
            raise web.HTTPBadRequest()
        except (ImportError, OSError, RuntimeError, TypeError):
            raise web.HTTPServiceUnavailable()

    from .wildcard_editor import edit_list

    @PromptServer.instance.routes.post("/promptenvy/list")
    @json_only
    @reports_errors("List unavailable or read-only", status=400, failures=(OSError, RuntimeError))
    async def wildcard_editor(request):
        return web.json_response(await asyncio.to_thread(edit_list, await request.json()))

    @PromptServer.instance.routes.post("/promptenvy/snippets")
    @json_only
    @reports_errors("Snippet storage unavailable")
    async def snippets_request(request):
        path = profile_path(request, "snippets")
        result = await asyncio.to_thread(library, path, await request.json())
        return storage_response(result, path)
