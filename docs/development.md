[← PromptEnvy](../README.md) · [All guides](README.md)

# Development

Code layout, tests, and extension points.

## Code layout

`__init__.py` only registers things with ComfyUI. The Python code is grouped by job:

| Folder | What it holds |
| --- | --- |
| `comfy_nodes/` | The nodes. `prompt_node.py` is PromptEnvy itself. |
| `prompts/` | Wildcards, choices and variables (`engine.py`), cleanup recipes, snippets and token counts. |
| `scripting/` | Scripts inside prompts: Civitai lookups, local model calls and your own functions. |
| `ai/` | Local models. |
| `lora/` | Finding, describing and managing LoRA files. |
| `records/` | What PromptEnvy saves: history, memory, community data and imported images. |
| `api/` | Server routes (`routes.py`), preview replies, and the step that prepares each queued workflow. |
| `shared/` | Settings and file helpers that every folder uses. |

Local models run outside ComfyUI's own process, across four files in `ai/`:

- `native_models.py` finds GGUF files and model folders.
- `native_backend.py` picks and checks the llama.cpp build.
- `native_worker.py` is the separate process that loads a model and answers.
- `native_ai.py` starts that process, sends it requests, and keeps or frees the model.

`native_ai.py` and `vision.py` in the main folder only run the commands from the [Local AI guide](local-ai.md).

Data stays in the main folder: `user/`, `wildcards/`, `providers/` and `krea2_tags.csv`.

The interface is plain JavaScript in `web/`. `promptenvy.js` starts it, and each part has its own folder with its scripts and styles: `editor`, `library`, `director`, `nodes`, `thief`, `inspector`, `history`, `community`, `images`, `lora` and `ai`. `web/shared/` holds what they all use. The scripts are split in two:

- **Logic** — `*_store.js` and a few rule files such as `predictions.js` and `seeds.js`. They hold state, calculations and server requests, and never touch the page.
- **Windows and controls** — every other script. They draw the interface and call the logic files.

Give every script its own file name, even across folders, so tests and error messages stay clear.

Shared helpers keep features consistent, so use them before writing a new version:

- `web/shared/requests.js` sends JSON to the server and turns a failed reply into an error with the server's explanation.
- `web/shared/save_notice.js` downloads files, reads a chosen file and shows where something was saved.
- `web/shared/ui.js` builds windows, asks before closing unsaved work and pins a window in place.
- `web/shared/slide.js` slides every `<details>` section in a window open and closed, and respects reduced motion. `createModal` turns it on.
- Windows stay still while their contents change. Messages with `role="status"` have a line reserved, and `tests/steady_windows_browser.py` checks that nothing gets pushed.
- Windows and menus fade in and out from the rules at the end of `web/shared/tokens.css`, so a new `pe-modal` dialog or `pe-` popover gets them for free. Take a closed one off the page with `removeFaded` from `web/shared/fade.js`, or it vanishes at once. With reduced motion everything is instant. Browser tests run that way, and a test of the motion turns it on with `page.emulate_media(reduced_motion="no-preference")`.
- `api/responses.py` has the checks and error replies for server routes.
- `shared/user_files.py` hashes large files and replaces a file without risking the old copy.

`node tests/separation.mjs` fails if a logic file touches the page, a window file sends its own server request, or a script or stylesheet names a file that doesn't exist.

`standalone/PromptEnvy.html` embeds a copy of the shared image parser. Run `python standalone/sync_reader.py` after editing the parser.

## Colors, fonts and icons

`web/shared/tokens.css` holds the shared colors, fonts and sizes. Use its variables in the other stylesheets. `ui.css` beside it styles what every window shares, such as buttons, text boxes and resizable panels. Each large window has its own file, such as `library/recipes.css` or `community/community.css`, and `panels.css` covers the small ones. Files load in the order listed in `web/shared/ui.js`, so a window's rule wins over an equally specific shared one. Window backgrounds and text follow ComfyUI's theme, and each `light-dark()` color has a light and a dark version.

Text and corners come in a few sizes, and `node tests/sizes.mjs` fails on any other:

| Corner | Use |
| --- | --- |
| 14px | Windows |
| 12px | Cards and sections |
| 10px | Menus, toolbar groups and boxes inside a card |
| 8px | Anything you press or type in |
| 6px | Small chips, tabs and thumbnails |

Text is 12px for notes, 13px for controls, 14px for reading and writing, 16px for headings, 18px for headings in a window's main area, 21px for window titles and 24px for headline numbers. Icons can be any size.

Icon colors show the kind of tool: `write` puts words in the prompt, `keep` finds and restores work, `refine` cleans and checks, `direct` covers models, LoRAs and other nodes, and `remove` deletes or closes.

`web/shared/icons.js` holds the icons. To show one on a window's button, name it: `button("Snippets", open, {icon:"books", kind:"write"})`. The **Button style** setting can hide that button's icon or text. When the text is data, such as a folder or tag name, add `content:true` so it always shows. Use `iconButton()` for a small repeated action that shows only its icon. Its label becomes the tooltip and the name for screen readers, and `setIcon()` changes both later. `setLabel()` changes the icon and text of a button that shows both. `iconSelect()` puts an icon in a dropdown, `searchBox()` puts one in a search field, and `iconToggle()` makes an on/off button such as Favorite. Dashboards use `statTiles()` for headline numbers and `panelSection()` for a panel, whose kind also colors its bars. For a button on a node, call `addNodeIcon()` from `web/nodes/node_icons.js`. It covers ComfyUI's classic and Nodes 2.0 views.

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

Trusted server code can register a callable during module initialization. The first argument receives the seeded random generator. For example, add the following to a module in the extension's main folder, import that module from `__init__.py`, and use `{text.upper("blue sky")}` to produce `BLUE SKY`.

```python
from .scripting.microscript import register

def upper(rng, text):
    return str(text).upper()

register("text.upper", upper)
```

Only registered functions can run. Templates cannot import modules or execute Python. Reserve the `api.` prefix for network functions and keep service URLs fixed in server code. Each resolved prompt allows 128 calls including up to four API calls. Individual expressions allow 2,048 characters and 12 levels of nesting. Braces and vertical bars remain reserved for template syntax.
