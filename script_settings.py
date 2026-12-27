"""Carry request-specific script settings to Comfy's separate execution thread."""
from collections import OrderedDict
from contextvars import ContextVar
from functools import wraps
import secrets
from threading import Lock

_current = ContextVar("promptenvy_civitai", default=None)
_worker = ContextVar("promptenvy_worker", default=False)
_profiles = OrderedDict()
_lock = Lock()
KEEP_MINUTES = 5


def in_worker():
    if _worker.get():
        return True
    # API and subgraph executions can lack the web queue's settings handle.
    try:
        from comfy_execution.utils import get_executing_context
    except ImportError:
        return False
    return get_executing_context() is not None


def models():
    return _current.get()[4] if _current.get() else ("", "", "", 0)


def settings():
    return _current.get()[:3] if _current.get() else ("", "PG", "")


def resolution_order():
    return _current.get()[3] if _current.get() else "As written"


def keep_loaded():
    """Minutes to keep a local model after a request. 0 frees it right away."""
    return _current.get()[5] if _current.get() else KEEP_MINUTES


def middleware(manager):
    from aiohttp import web

    @web.middleware
    async def bind(request, handler):
        path = request.path.removeprefix("/api")
        if request.method != "POST" or path not in (
            "/prompt", "/promptenvy/api-debug", "/promptenvy/resolve", "/promptenvy/director", "/promptenvy/local-ai", "/promptenvy/list", "/promptenvy/condition"
        ):
            return await handler(request)
        profile = manager.get_request_user_id(request)
        saved = manager.settings.get_settings(request)
        key = saved.get("PromptEnvy.Community.CivitaiKey") or ""
        rating = saved.get("PromptEnvy.Community.MaximumRating", "PG")
        value = (key.strip() if isinstance(key, str) else "", rating if isinstance(rating, str) else "PG", profile)
        order = saved.get("PromptEnvy.Scripts.ResolutionOrder")
        value += (order if order in ("Local text first", "Functions first") else "As written",)
        defaults = tuple(str(saved.get("PromptEnvy.Scripts." + k) or "").strip()
                         for k in ("TextModel", "EncoderType", "GGUFModel"))
        layers = saved.get("PromptEnvy.Scripts.GGUFLayers", 0)
        minutes = saved.get("PromptEnvy.LocalAI.KeepLoaded", KEEP_MINUTES)
        minutes = min(max(minutes, 0), 60) if type(minutes) in (int, float) else KEEP_MINUTES
        value += ((*defaults, layers), minutes)
        marker = _current.set(value)
        try:
            return await handler(request)
        finally:
            _current.reset(marker)
    return bind


def bind_queue(data):
    prompt = data.get("prompt")
    if not isinstance(prompt, dict):
        return
    scope = None
    for node in prompt.values():
        if not isinstance(node, dict) or node.get("class_type") not in (
            "PromptEnvy", "EnvyousClient", "PromptEnvySweep", "PromptEnvySeedPreview"
        ):
            continue
        fields = node.get("inputs")
        if not isinstance(fields, dict):
            continue
        # Ignore any handle supplied by a workflow, including a replayed queue item.
        fields.pop("script_scope", None)
        if _current.get() is None:
            continue
        if scope is None:
            with _lock:
                scope = next((k for k, v in _profiles.items() if v == _current.get()), None) or secrets.token_hex(16)
                _profiles[scope] = _current.get()
                _profiles.move_to_end(scope)
                if len(_profiles) > 256:
                    _profiles.popitem(last=False)
        fields["script_scope"] = scope


def scoped(function):
    @wraps(function)
    def execute(*args, script_scope=None, **kwargs):
        if script_scope is None:
            return function(*args, **kwargs)
        with _lock:
            value = _profiles.get(script_scope)
        if value is None:
            raise ValueError("Civitai settings expired. Queue the workflow again.")
        marker = _current.set(value)
        worker = _worker.set(True)
        try:
            return function(*args, **kwargs)
        finally:
            _worker.reset(worker)
            _current.reset(marker)
    return execute
