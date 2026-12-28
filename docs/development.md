[← PromptEnvy](../README.md) · [All guides](README.md)

# Development

Code layout, tests, and extension points.

## Code layout

The Python files hold the nodes, prompt logic and server routes. The interface is plain JavaScript in `web/`, split in two:

- **Logic** — `*_store.js` and a few rule files such as `predictions.js` and `seeds.js`. They hold state, calculations and server requests, and never touch the page.
- **Windows and controls** — every other script. They draw the interface and call the logic files.

`__init__.py` only registers things with ComfyUI. The work is in these files:

- `prompt_node.py` is the PromptEnvy node. `triggers.py`, `seeds.py`, `thief.py` and others hold the rest.
- `engine.py` resolves wildcards, choices and variables.
- `routes.py` has the server routes the editor calls. `previews.py` answers its preview requests.
- `prompt_queue.py` prepares each workflow as it is queued.

Local models run outside ComfyUI's own process, across four files:

- `native_models.py` finds GGUF files and model folders.
- `native_backend.py` picks and checks the llama.cpp build. The setup commands in the Local AI guide run it through `native_ai.py`.
- `native_worker.py` is the separate process that loads a model and answers.
- `native_ai.py` starts that process, sends it requests, and keeps or frees the model.

Shared helpers keep features consistent, so use them before writing a new version:

- `web/requests.js` sends JSON to the server and turns a failed reply into an error with the server's explanation.
- `web/save_notice.js` downloads files, reads a chosen file and shows where something was saved.
- `web/ui.js` builds windows, asks before closing unsaved work and pins a window in place.
- `responses.py` has the checks and error replies for server routes.
- `user_files.py` hashes large files and replaces a file without risking the old copy.

`node tests/separation.mjs` fails if a logic file touches the page or a window file sends its own server request.

`standalone/PromptEnvy.html` embeds a copy of the shared image parser. Run `python standalone/sync_reader.py` after editing the parser.

## Colors, fonts and icons

`web/tokens.css` holds the shared colors, fonts and sizes. Use its variables in the other stylesheets. `ui.css` styles what every window shares, such as buttons, text boxes and resizable panels. Each large window has its own file, such as `recipes.css` or `community.css`, and `panels.css` covers the small ones. Files load in the order listed in `web/ui.js`, so a window's rule wins over an equally specific shared one. Window backgrounds and text follow ComfyUI's theme, and each `light-dark()` color has a light and a dark version.

Icon colors show the kind of tool: `write` puts words in the prompt, `keep` finds and restores work, `refine` cleans and checks, `direct` covers models, LoRAs and other nodes, and `remove` deletes or closes.

`web/icons.js` holds the icons. To show one on a window's button, name it: `button("Library", open, {icon:"books", kind:"write"})`. The **Button style** setting can hide that button's icon or text. When the text is data, such as a folder or tag name, add `content:true` so it always shows. Use `iconButton()` for a small repeated action that shows only its icon. Its label becomes the tooltip and the name for screen readers, and `setIcon()` changes both later. `setLabel()` changes the icon and text of a button that shows both. `iconSelect()` puts an icon in a dropdown, `searchBox()` puts one in a search field, and `iconToggle()` makes an on/off button such as Favorite. Dashboards use `statTiles()` for headline numbers and `panelSection()` for a panel, whose kind also colors its bars. For a button on a node, call `addNodeIcon()` from `web/node_icons.js`. It covers ComfyUI's classic and Nodes 2.0 views.

The icons are from Phosphor 2.1.1. The fonts are Gabarito and JetBrains Mono, and their licenses are in `web/assets/`.

## Tests

Run these from the repository root. A few Python tests need PyTorch and aiohttp, so use ComfyUI's Python environment.

```bash
python -m unittest discover -s tests
for test in tests/*.mjs; do node "$test"; done
```

The `tests/*_browser.py` scripts are optional and need Playwright for Python with Chromium. Each file covers one feature and runs on its own, for example `python tests/recipes_browser.py`. Tests of the editor start from `tests/editor_page.py`, which opens Resolve & Preview on an empty workflow and answers its API. Begin each new feature’s checks from that clean page instead of adding to another file.

GitHub runs all of these on every pull request and shows the results at the bottom of its page. The steps are in `.github/workflows/tests.yml`. If a test needs another Python package, add it there too.

## Extending the function registry

Trusted server code can register a callable during module initialization. The first argument receives the seeded random generator. For example, add the following inside a PromptEnvy module and use `{text.upper("blue sky")}` to produce `BLUE SKY`.

```python
from .microscript import register

def upper(rng, text):
    return str(text).upper()

register("text.upper", upper)
```

Only registered functions can run. Templates cannot import modules or execute Python. Reserve the `api.` prefix for network functions and keep service URLs fixed in server code. Each resolved prompt allows 128 calls including up to four API calls. Individual expressions allow 2,048 characters and 12 levels of nesting. Braces and vertical bars remain reserved for template syntax.
