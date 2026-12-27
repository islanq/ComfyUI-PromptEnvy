[← PromptEnvy](../README.md) · [All guides](README.md)

# Templates and wildcards

Choices, wildcard files, conditions, and named inputs.

## Template reference

- Use `{2::red|1::blue}` for relative weights. Plain choices have weight 1. Nest choices directly, as in `{2::{red|blue}|1::green}`, or reference a file inside a choice.
- Add UTF-8 files such as `wildcards/styles/night.txt` and reference them with `__styles/night__`. In TXT files each nonblank line is an option. Lines starting with # are ignored. Lines can reference other lists or contain inline choices.
- Connect strings to `caption` or `input_1` and insert them with `{{caption}}` or `{{input_1}}`. Unconnected values become empty strings. Inserted text participates in expansion.
- Choose **Add cleanup → Basic cleanup** in the desired prompt header to trim comma-separated tags and remove empty tags and exact duplicates in first-seen order. Keep it off for prose or intentional repetition.

## Wildcard file formats

Place a UTF-8 file in `wildcards/` and type its name without the extension between double underscores. For example, `wildcards/styles/night.json` becomes `__styles/night__`. Each file defines one list. All formats support nested references, inline choices and relative weights such as `3::moonlight`. The editor, autocomplete, queued prompts and Sweep use the same list names.

**JSON** accepts an array of strings or an object with an `options` array.

```json
["moonlight", "soft window light", "__lighting__"]
```

**YAML** accepts a sequence or an `options` sequence. Quote values containing YAML punctuation. PyYAML is required only for YAML files. Aliases are unsupported.

```yaml
options:
  - moonlight
  - "2::soft window light"
```

**CSV** reads the first column in a headerless file. A header can identify a `text`, `prompt`, `value` or `option` column and an optional nonnegative `weight`. Quote prompts containing commas.

```csv
prompt,weight
"moonlight, blue shadows",3
soft window light,1
```

**Markdown** reads bulleted or numbered items, ignoring surrounding prose. Without list markers it follows TXT rules.

```md
# Night
- moonlight
- soft window light
```

Use lowercase extensions. If several files share the same relative name, the first matching extension wins in this order — `.txt`, `.csv`, `.json`, `.yaml`, `.yml`, `.md`, `.markdown`. Rename duplicates to use them separately.

## Wildcard lists

![Wildcard lists down the left, with the contents of the lighting list beside them](wildcard-editor.png)

For extra wildcard folders, copy [wildcard_paths.example.txt](../user/wildcard_paths.example.txt) to `user/wildcard_paths.txt`. Enter one absolute server folder per line. Blank lines and lines starting with `#` are ignored. Use dedicated wildcard folders only, since all ComfyUI users can read supported files in them. The built-in folder wins duplicate names, followed by extra folders in listed order. Reopen the editor to refresh. External lists are read-only and excluded from full library backups. Individual prompt exports include referenced lists.

**Search wildcards** matches every space-separated fragment anywhere in the folder path or list name, in any order. For example, type `at d brigh` in the Wildcards window and press Enter to open the first match. Use **Test draft** to sample it. In a template or list draft, type `__at d brigh__` and accept a suggestion such as `__atmospheric_details_bright__`. Suggestions start after the opening `__`. Accept the full name before resolving.

**Wildcards** opens existing lists in the extension's shared wildcards folder. Choose a list on the left to edit it. Edit the original file using its [wildcard format](#wildcard-file-formats). **Test draft** samples without saving and advances the test seed. **Save shared list** replaces that file for all users of this server after confirmation. Reopen the list if another edit changed it. Resolve again to see changes. The editor accepts up to 65,536 characters. Only expose this feature to trusted users with permission to edit these shared files.

**Watch wildcard files** is optional and off by default. Enable it in ComfyUI settings under PromptEnvy, then reopen the editor. Every three seconds while the editor is open and the tab is visible, PromptEnvy checks the server's wildcard folder for changed names, modification times and sizes. The browser receives the list of names only when the catalog changes. The selected file also gets a content hash check, which detects edits even if its size and timestamp stayed the same.

- Add, rename or remove a file to update the list and editor autocomplete.
- Edit a file externally to reload its contents in **Wildcards**. An unsaved draft stays in place and saving is blocked on conflict. Copy the draft before choosing **Reload from disk** or leaving a deleted list.
- The watcher leaves prompt text, previews and seeds alone. Click **Resolve** to refresh a preview or queue the workflow to use updated lists. Locked text remains locked. Closing the editor stops polling.

## Conditional wildcards

Try `{portrait|landscape}, {if portrait?__lighting__|wide angle}`.
A portrait gets one of the bundled lighting options. A landscape gets “wide angle”.
The condition checks whole words or phrases in the text already resolved on that side of the prompt, ignoring case. Only the chosen branch runs. Conditions also work inside wildcard files. Use a nested choice such as `{if portrait?{soft|dramatic}|wide}` for multiple alternatives.

## Local variables and conditions

A declaration is silent. It samples its right-hand side once per prompt resolution. Put declarations before their uses. Positive, negative and client templates have separate scopes. For values shared across nodes use Director variables.

```text
${value={apples|pears|peaches}}
I like ${value}, because ${value} is my favorite thing.
My best friend's favorite thing is also ${value}.
${if value==pears?A green pear|__lighting__}
```

Use `${light=__lighting__}` to draw a wildcard once. Comparisons use exact, case-sensitive text. Only the chosen branch runs. Duplicate definitions, self-references and unknown variables raise an error. Type `${` for suggestions from earlier declarations. For function arguments use `${value}` directly or inside a double-quoted string.

## Named inputs

![PromptEnvy Input filling a placeholder, with the resolved prompt on the right](node-input.png)

1. Connect a string output (including another PromptEnvy node's positive output) to **PromptEnvy Input → text**.
2. Name it `subject`, select **replace** and choose **positive**. Connect the node's **inputs** output to the main PromptEnvy node's **inputs** socket.
3. Try `{{subject}}, {if portrait?__lighting__|wide angle}` as the positive template.
4. To add another name, insert another PromptEnvy Input or [Envy Image Traits](images.md#envy-image-traits) in the chain. Each node accepts the previous bundle through **inputs**.

**Replace** fills matching placeholders. **Prepend** and **append** add comma-separated text in chain order without a placeholder. Target either prompt or both. Each input's cleanup runs before merging. The main cleanup runs after expansion. Locking bypasses the whole chain's effect on the prompts.

Use unique names like `style_2`. The built-in names `caption` and `input_1` are reserved. Unknown placeholders stay visible so you can spot typos. Expansion is limited to 32 levels, 1,024 expansion steps and 65,536 characters per prompt.
