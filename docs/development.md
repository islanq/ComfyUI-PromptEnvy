[← PromptEnvy](../README.md) · [All guides](README.md)

# Development

Code layout, tests, and extension points.

## Code layout

The Python files hold the nodes, prompt logic and server routes. The interface is plain JavaScript in `web/`, split in two:

- **Logic** — `*_store.js` and a few rule files such as `predictions.js` and `seeds.js`. They hold state, calculations and server requests, and never touch the page.
- **Windows and controls** — every other script. They draw the interface and call the logic files.

Shared helpers keep features consistent, so use them before writing a new version:

- `web/requests.js` sends JSON to the server and turns a failed reply into an error with the server's explanation.
- `web/save_notice.js` downloads files, reads a chosen file and shows where something was saved.
- `web/ui.js` builds windows, asks before closing unsaved work and pins a window in place.
- `responses.py` has the checks and error replies for server routes.
- `user_files.py` hashes large files and replaces a file without risking the old copy.

`node tests/separation.mjs` fails if a logic file touches the page or a window file sends its own server request.

`standalone/PromptEnvy.html` embeds a copy of the shared image parser. Run `python standalone/sync_reader.py` after editing the parser.

## Tests

Run these from the repository root. A few Python tests need PyTorch and aiohttp, so use ComfyUI's Python environment.

```bash
python -m unittest discover -s tests
for test in tests/*.mjs; do node "$test"; done
```

The `tests/*_browser.py` scripts are optional and need Playwright for Python with Chromium. Run each one directly, for example `python tests/preview_browser.py`.

## Extending the function registry

Trusted server code can register a callable during module initialization. The first argument receives the seeded random generator. For example, add the following inside a PromptEnvy module and use `{text.upper("blue sky")}` to produce `BLUE SKY`.

```python
from .microscript import register

def upper(rng, text):
    return str(text).upper()

register("text.upper", upper)
```

Only registered functions can run. Templates cannot import modules or execute Python. Reserve the `api.` prefix for network functions and keep service URLs fixed in server code. Each resolved prompt allows 128 calls including up to four API calls. Individual expressions allow 2,048 characters and 12 levels of nesting. Braces and vertical bars remain reserved for template syntax.
