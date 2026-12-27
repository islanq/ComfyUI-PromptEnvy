"""Shared checks, errors and replies for PromptEnvy's server routes."""
from functools import wraps
import sqlite3
from urllib.parse import quote

from aiohttp import web

NO_STORE = {"Cache-Control": "no-store"}


def error_response(message, status=400):
    return web.json_response({"error": str(message)}, status=status)


def storage_response(result, *locations):
    """Reply with JSON and tell the browser where the data is stored, for its save notice."""
    headers = dict(NO_STORE)
    if locations:
        headers["X-PromptEnvy-Location"] = quote("\n".join(map(str, locations)))
    return web.json_response(result, headers=headers)


def json_only(handler):
    """Refuse a request with a body unless it is JSON. GET requests have no body to check."""
    @wraps(handler)
    async def checked(request):
        if request.method != "GET" and request.content_type != "application/json":
            raise web.HTTPUnsupportedMediaType()
        return await handler(request)
    return checked


def reports_errors(unavailable=None, *, status=500, invalid=ValueError, failures=(OSError, sqlite3.Error)):
    """Send a route's expected errors as JSON so its window can show them.

    The text of an `invalid` error was written for the user and is sent as it is. A failure from
    `failures` may contain file paths, so the user sees `unavailable` instead. Leave `unavailable`
    out to let those failures reach ComfyUI's own error handling and log.
    """
    def decorate(handler):
        @wraps(handler)
        async def reported(request):
            try:
                return await handler(request)
            except invalid as exc:
                return error_response(exc)
            except failures:
                if unavailable is None:
                    raise
                return error_response(unavailable, status)
        return reported
    return decorate


async def read_part(part, limit, message):
    """Read one part of an upload, stopping with `message` as soon as it exceeds `limit` bytes."""
    content = bytearray()
    while chunk := await part.read_chunk():
        content.extend(chunk)
        if len(content) > limit:
            raise ValueError(message)
    return content
