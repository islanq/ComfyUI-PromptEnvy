"""Local ComfyUI restart with a short-lived confirmation token."""
import asyncio
import ipaddress
import logging
import os
import secrets
import subprocess
import sys
import time
from urllib.parse import urlsplit

from aiohttp import web


def restart():
    # Keep interpreter flags such as Windows portable's -s and module launches.
    args = [sys.executable, *sys.orig_argv[1:]] if hasattr(sys, "orig_argv") else [sys.executable, *sys.argv]
    if os.name == "nt":
        args = [subprocess.list2cmdline([arg]) for arg in args]
    logging.info("[EnvyPrompt] Restarting ComfyUI")
    close_log = getattr(sys.stdout, "close_log", None)
    if close_log:
        try:
            close_log()
        except Exception:
            logging.exception("[EnvyPrompt] Could not close log")
    os.execv(sys.executable, args)


def local(request):
    try:
        peer = ipaddress.ip_address(request.remote)
        host = urlsplit("//" + request.host).hostname
        return (peer.is_loopback and (host == "localhost" or ipaddress.ip_address(host).is_loopback)
                and request.headers.get("Origin") == f"{request.scheme}://{request.host}"
                and request.headers.get("Sec-Fetch-Site", "same-origin") == "same-origin"
                and request.content_type == "application/json")
    except (ValueError, TypeError):
        return False


def register(routes):
    token, expires, pending = "", 0, False

    @routes.post("/promptenvy/reboot-token")
    async def issue(request):
        nonlocal token, expires
        if not local(request):
            raise web.HTTPForbidden()
        token = secrets.token_urlsafe()
        expires = time.monotonic() + 30
        return web.json_response({"token": token}, headers={"Cache-Control": "no-store"})

    def execute():
        nonlocal pending
        try:
            restart()
        except OSError:
            logging.exception("[EnvyPrompt] Restart failed")
        finally:
            pending = False

    @routes.post("/promptenvy/reboot")
    async def reboot(request):
        nonlocal pending, token
        supplied = request.headers.get("X-PromptEnvy-Reboot-Token", "")
        if (not local(request) or not token or time.monotonic() >= expires
                or not secrets.compare_digest(supplied.encode(), token.encode())):
            raise web.HTTPForbidden()
        if pending:
            raise web.HTTPConflict()
        token, pending = "", True
        # Let aiohttp send the acknowledgement before replacing the process.
        asyncio.get_running_loop().call_later(0.5, execute)
        return web.json_response({"restarting": True}, status=202)
