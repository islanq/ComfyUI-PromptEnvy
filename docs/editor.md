[← PromptEnvy](../README.md) · [All guides](README.md)

# Prompt editor

Write templates, preview results, and reuse text.

## Node controls

Hover over a control for a usage tip. **Seed source** selects Local or a shared Envy Seed. Local keeps ComfyUI’s standard **Seed Control** options. While nothing in the prompt is random, the seed stays the same so ComfyUI can reuse earlier results. It still changes when a text input, **metadata** or **info** is connected, when **Broadcast** is on, or when the prompt uses snippets or scripts. Set it to **fixed** to keep it in those cases too. For Envy Seed, choose **Random each time** (−1), **New fixed Random** to draw once and switch to **Use Last Seed**, or **Use Last Seed** to keep the last observed value. **Locked** uses the current text literally. Enable **Broadcast** to reveal **Director** and match the **Director** name on your Envyous Clients.

![The PromptEnvy node connected to two CLIP Text Encode nodes](node-promptenvy.png)

Press **Ctrl+Alt+P** to open **Resolve & Preview**. If the workflow has several PromptEnvy nodes, select one first. The optional **metadata** output is a JSON string with both templates, the results, the seed and the settings.

Use **Snippets** for reusable text, **Prompt History** to revisit runs, and **Seed & Cache Inspector** to compare queued jobs. Open **Resolve & Preview → More → Manage recipes** to edit recipes and bundles. For shared variables, turn on **Director broadcast** inside **Resolve & Preview** and expand **Variables**.

## Preview controls

![Resolve & Preview with templates on the left and results on the right](editor.png)

**Suggest**, **LoRA**, **Vision** and **Wording** sit beside each **Template**. Narrow windows show only their icons, so hover one to see its name. The count beside them shows words, then characters and sentences where they fit. Hover it to see all three. A long count is cut short instead of pushing the buttons.

Drag the middle divider to give more room to the template or preview. Both prompt rows stay aligned. Double-click the divider to reset it, or focus it and use the arrow keys or Home. **Snippets** has a separate adjustable divider and resizes from the lower-right corner. Both windows remember their layouts independently. On narrow screens the columns stack.

The editor opens centered the first time. Drag the title bar to move it, double-click to recenter, or resize from the lower right. With [negative prompts on](#global-window-and-lora-settings), click the positive or negative heading to slide that section closed and give the other one its room. This browser remembers the layout. Delete questions open beside the button you clicked, or in the middle when there is no room, and you can drag them the same way. **Focus**, the corners icon in the title bar, temporarily expands the window.

The row at the top holds the tools you reach for most: **Snippets**, **Wildcards**, **History**, **Check prompts** and the **Director broadcast** switch. The rest are under **More**. Icon colors show the kind of tool: green to insert, blue for saved work, amber for cleanup and checks, and violet for Director. The node's buttons use the same colors. Tab enters the row once, then the arrow keys, Home and End move between buttons.

Once you know the icons, choose **More → Show all tools as icons** to put every everyday tool in the row. Hover an icon to see its name. Press and hold an icon, then drag it where you want it, or focus it and press Shift with the left or right arrow key. **Reset icon order** and **Show tool names** are under **More**. This browser remembers your choice and the order.

![Every tool as an icon in the editor's top row, with More open](editor-tools.png)

Actions on the current preview stay at the bottom.

With local inputs, opening the editor resolves the current templates on the ComfyUI server. **Reroll** advances the preview seed by one. **Resolve** retries the current seed. In a prompt box, press Ctrl+Enter (⌘ on Mac) to resolve or Ctrl+Shift+Enter to reroll.

After you change a template, its old preview fades and shows **Outdated** until you resolve again. Problems appear in red above the buttons. For example, a choice with a missing `{` or `}` stays in the preview as plain text, so the editor tells you.

**Undo** and **Redo**, or Ctrl+Z and Ctrl+Shift+Z (⌘ on Mac) in a prompt box, step through the last 100 changes to templates, previews and resolved results. Typing without a pause counts as one step. If you change recipes or variables, earlier steps keep their templates but need **Resolve** again.

Closing the editor leaves the node as it was. If you closed it with unsaved edits, open it again and choose **Undo** to bring them back. **Edit Prompt** offers **Bring back unsaved text** instead. Both last until you reload the page or the workflow. **Save templates** turns green while the templates differ from the ones you opened.

**Lock preview** writes both results and the local preview seed into the node, enables literal output and saves the original fields in workflow properties. Reopen the editor and click **Restore templates** to return to the original text, seed, cleanup and lock settings. Switching off the lock manually leaves the current text in place. Workflow files can contain both versions.

With linked inputs, you can edit templates and insert snippets. Click **Resolve** to evaluate upstream inputs. Saving or locking preserves the external seed connection.

## Editing prompts

![The small prompt editor suggesting a wildcard name](quick-edit.png)

- Click **Edit Prompt** on the canvas node to work in a small editor. Highlight a range before opening it to edit that selection.
- Select text in Resolve & Preview and choose **Add to stash** to cut it into browser-stored working notes. Open **Stash** and choose **Insert at cursor** to reuse it. You can edit a stashed note in place.

  ![The Stash window with three saved notes, each with an insert button and a trash can](stash.png)
- Edit either template in the left column. **Save templates** writes the templates and current local seed to the node and turns off locking. To keep a fixed result instead, click **Resolve**, edit the preview and choose **Lock preview**. Restoring brings back the edited templates.
- Type `__` in a standard PromptEnvy node text box or in the preview editor’s template column to suggest local wildcard files, including subfolders. Narrow the list by typing, move with the arrow keys and accept with Tab, Enter or a click. Escape dismisses suggestions. Leave the field and return to refresh the list. Suggestions include `wildcards/` and configured extra folders. The resolved preview column accepts literal text only.
- Select text in any editable field and press Ctrl+↑ or Ctrl+↓ (⌘ on Mac) to adjust emphasis by 0.1. Selecting a complete expression such as `(cat:1.2)` adjusts its existing weight.
- Hover over highlighted wildcards, inputs, weights, LoRA tags and comment lines for hints. Lines beginning with `#` after optional spaces or tabs are highlighted and skipped during resolution, including API calls, random draws and wildcard lookups. Inline hashes remain literal. Wildcard files still skip comment lines.

## Check prompts

In **Resolve & Preview**, the **Check prompts** count updates as you type. Open it to review findings, then click either phrase to select it in the editor. The checker reads the editable previews when current and switches to the templates after a template edit or when preview is unavailable. Resolve again to check the actual wildcard picks. Connected text that arrives only during workflow execution cannot be checked here.

![Findings for different weights, a repeated tag, opposing tags, and a tag used in both prompts, each on its own card](check-prompts.png)

The browser compares comma-separated and newline-separated tags, ignoring differences in case, underscores and spacing. It flags repeated tags, repeated English words, different weights such as `fog, (fog:1.3)`, and tags used in both positive and negative prompts. Active LoRA paths are compared across both sides, including separate model and CLIP strengths. Disabled and all-zero LoRAs are skipped.

A small set of English phrase pairs flags possible contradictions, mixed styles and similar wording. For example, `day, night` is flagged in a positive prompt. Excluding both in a negative prompt is allowed. Unresolved choices, macros and wildcard expressions are skipped. These are local rules and can miss prose or intentional emphasis. Findings never change text or block generation.

## Prompt counter

The editor counts words, characters and sentences in your browser as you type. Weights and LoRA tags are not counted as words.

CLIP models such as SDXL read 75 tokens at a time, so a token count is more useful there. Choose a text encoder in **Settings → PromptEnvy → Tokens → Prompt counter**. A small bar then shows how much of the encoder's limit the prompt uses. It turns amber near the limit and red over it. **Wording** uses the same setting to compare its suggestions.

This setting changes the counters only. Your workflow still chooses the actual encoder. Select by family regardless of parameter count, precision or quantization.

| Setting | Typical encoder | Text budget |
| --- | --- | --- |
| CLIP-L | Standard CLIP | 75 per 77-position chunk |
| LongCLIP | Extended CLIP with 248 positions | 246 per chunk |
| Qwen 2.5 / 3 / VL / Krea 2 | Qwen 2.5-VL, Qwen 3, Qwen 3-VL, Krea 2 | User-defined |
| Qwen 3.5 | Qwen 3.5 including 9B variants | User-defined |
| T5-XXL | Standard T5-XXL | User-defined |
| UMT5-XXL | Wan multilingual T5-XXL | User-defined |
| Gemma 2 | Gemma 2 2B | User-defined |

**Non-CLIP text token budget** defaults to zero for counts only. Set a positive content budget for your workflow to enable warnings. Amber begins at 86% and red indicates overflow or multiple CLIP chunks. Check the resolved preview to include expanded wildcards.

For Gemma 2 and UMT5, PromptEnvy looks for a matching local safetensors filename beginning with `gemma2` or `umt5` (ignoring underscores and hyphens) and reads only its embedded `spiece_model`. To override discovery, set **SentencePiece encoder filename** to the exact filename relative to the ComfyUI text encoder directory. Clear it when switching families. Other profiles use ComfyUI's bundled tokenizer files. If a tokenizer is missing, the counter displays **unavailable**.

Token counting sends the four fields to your ComfyUI server after a typing pause. Counts exclude special tokens, padding, chat templates, image inputs and custom embedding expansion. Custom vocabularies and workflow-specific processing can change the final encoder length.

## Prompt pairs

In **Resolve & Preview → Pairs**, enter a name and choose **Save current templates** to capture both editor templates together. Saving an existing name asks before replacing it. Select a saved pair to review both sides, then choose **Replace both templates**. An empty side clears that template. The seed and cleanup chains stay unchanged. Resolve again to refresh the preview or choose **Save templates** to update the node.

Pairs are local to this browser and server address. **Export JSON** downloads a JSON array with `name`, `positive` and `negative` strings per pair. **Import JSON** accepts up to 8 MiB, skips duplicate names and rejects the whole file if any entry is invalid. Wildcard and macro references remain in the text. Transfer the referenced lists and snippets separately.

## Snippet library and macros

Open **Snippets** on the node or inside Resolve & Preview. Give a snippet a unique, case-sensitive name such as `studio_light`, enter `soft light, __lighting__`, and click **Save snippet**. Search by name, category or text. To mark a favorite, click the star beside its name, then **Save snippet**. The star beside the search box shows favorites only. Import and export are the arrow icons under the list.

![The snippet library with a snippet that uses two others](snippets.png)

- **Insert macro** places `{{@studio_light}}` at the cursor. You can also type it directly in either template. Editing the saved snippet affects future resolutions.
- **Insert text** copies the body into the selected prompt. **Append text** places it at the end. The copied body can still contain references to other snippets.
- For a nested example, save `portrait_style` with the body `{{caption}}, {{@studio_light}}, {film|digital}`. Use `{{@portrait_style}}` in the positive template. Macros expand before input substitution, wildcard selection and cleanup. Only template text and nested snippets are scanned for macros. Locked output bypasses expansion.
- **Export JSON** downloads all saved snippets. **Import file** accepts an array such as `[{"name":"studio_light","text":"soft light","category":"Lighting","favorite":true}]`. Existing names are skipped. Invalid entries cancel the entire import.

By default the library lives in the current ComfyUI user's `PromptEnvy/snippets.sqlite3`. Names accept letters A–Z, digits, underscores, dots and hyphens, starting with a letter, digit or underscore. Missing names, circular references and excessive expansion raise errors. Snippets are limited to 16,384 characters each and nesting to 16 levels.

The browser includes referenced definitions with each queue request. These can appear in API exports and image metadata. A shared workflow using live macros needs the matching snippets in the recipient's library. For direct API calls pass the optional `macros` input as a JSON **string** mapping names to bodies, such as `{"studio_light":"soft light"}`.

## Memory

Open **Resolve & Preview → Memory**. The panel opens in Session. Choose a scope before saving, or select an entry and use **Copy to project** or **Copy to global**. Copying preserves the source. Entries with identical names are separate snapshots.

![The Memory window with a saved snippet and recent wildcard picks beside a new snippet ready to save](memory.png)

| Scope | Lifetime and visibility |
| --- | --- |
| Session | Shared by tabs and workflows in the current ComfyUI profile until the server process restarts. Refreshing the browser keeps it. |
| Project | Enter a name and click **Open project**. Workflows using the same case-sensitive name in this profile share the entries. The node remembers the last project name when you save the workflow. |
| Global | Available to all workflows in this ComfyUI profile. |

Project and global entries live in the profile's `PromptEnvy/memory.sqlite3`. Each scope holds 100 named entries. Delete removes just the selected copy. Memory is separate from recorded history and the macro library.

- **Snippets** — Select text in either template before opening Memory or type a snippet in the panel. Give it a name and choose **Save snippet**. To reuse it, place the cursor in the desired template, open Memory and insert the entry.
- **Recent picks** — The browser automatically sends wildcard selections from preview resolutions and node execution messages to Session, even with history recording off. Up to 20 distinct picks are kept separately from named entries. Picks are the selected wildcard options and can still contain nested syntax.
- **Save variables** — With Director broadcast enabled, save the current definitions, reroll counters and locks. Restoring replaces the variable list after confirmation. Unlocked variables resolve against the current seed. Client connections and LoRA mappings stay as they are.
- **Save preview** — Save both templates, the exact editable preview text and prompt seed. Restoring replaces the editor draft after confirmation. Choose **Lock preview** to keep the exact result, or **Resolve** to use current recipes, variables and lists.

Opening a project never applies entries automatically. Save templates or lock the preview to commit restored drafts to the node.

## Global window and LoRA settings

Under **ComfyUI Settings → PromptEnvy**, **Remember window size** and **Remember window placement** are independently enabled by default. Changes apply when you reopen a window.

- **Enable negative prompts** is off by default, so PromptEnvy nodes, **Resolve & Preview** and **Pre-preview cleanup** show only the positive prompt. Turn it on to show the negative prompt everywhere.
  - Turning it off keeps any negative text you wrote.
  - A node still shows its negative prompt while a connection uses it: the **negative** input, the **negative** or **negative_clean** output, or an **adapter** or **lora_stack** output when there is negative text.
  - ComfyUI's Nodes 2.0 always shows the two negative outputs.
- **Button style** chooses how buttons look in PromptEnvy windows, and changes open windows right away:

  ![The editor's toolbar with icons and text, icons only, and text only](button-style.png)

  - **Icons and text** is the default.
  - **Icons only** saves space. Hover a button to see its name.
  - **Text only** hides the icons, also on node buttons.

  To make the icons on buttons larger or smaller, use the size menu beside the **T** text size in the title bar of **Resolve & Preview**. It goes from 75% to 200%, covers every PromptEnvy window, and is remembered in this browser.

  Small icon buttons such as Delete always show their icon, and buttons on nodes always show their text.
- **Confirm before deleting stash entries** is on by default. Turn it off to delete stashed notes with one click.
- **Always show full paths** controls the file paths in PromptEnvy's model menus. **Always** is the default, **Never** shows names only, and **On Hover** shows the path when you point at a model.
- **Magnify text while selecting** is on by default. Drag to select text in a PromptEnvy window and an enlarged view of it follows the pointer. Touchscreens keep their own magnifier.
- **Force LoRA populate** starts a full background refresh and switches off when finished. Use it after replacing files or changing sidecars under existing filenames.
- **Display LoRAs loaded** is off by default. Enable it to print a line such as `[EnvyPrompt] loaded: Krea2/lighting.safetensors:0.75` in the ComfyUI server and browser consoles when PromptEnvy Apply LoRAs or Envy Adaptation Loader applies a LoRA. The number is the model weight. Reusing a cached loader result does not run the loader again.
- Startup silently restores saved settings. Changing a PromptEnvy boolean setting or the node’s **Locked** or **Broadcast** switch reports **ACTIVATED** or **DEACTIVATED** in both consoles. The purple `[EnvyPrompt]` prefix identifies these messages. Set `NO_COLOR` to disable terminal coloring. The LoRA logging switch controls load messages independently of these confirmations.

## ComfyUI main menu

- **File → ⟳ Reboot ComfyUI** (**Ctrl+Alt+R**) asks for confirmation. Save your workflow and let queued jobs finish first. On localhost, 127.0.0.1 or [::1], PromptEnvy restarts Python with the original launch arguments. Remote connections require ComfyUI-Manager and reboot permission.
- **Edit → Refresh EnvyPrompt Wildcards** rescans the built-in and configured wildcard folders even when watching is off. Resolve again to update existing previews.
