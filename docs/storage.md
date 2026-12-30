[← PromptEnvy](../README.md) · [All guides](README.md)

# Storage and backups

Where your data lives, and how to move it.

## User files and settings backups

On startup PromptEnvy moves existing AI, wildcard and LoRA path lists, GGUF backend overrides and their backups into the extension’s `user/` folder. If both locations contain a file, the copy in `user/` takes precedence and the original stays in place. Keep this folder private.

When ComfyUI loads or saves settings, PromptEnvy mirrors its saved preferences to `user/settings.json`. Each change keeps the previous version as `settings.json.bak`. Reloading unchanged settings preserves the backup. Additional ComfyUI profiles get separate copies under `user/profiles/<profile hash>/`.

Change preferences in ComfyUI. The snapshot is a one-way export and can be empty until you save a preference. It excludes the Civitai API key and the temporary force-populate action. History, snippets and AI presets stay in their existing locations.

## Storage folders and file imports

In **Settings → PromptEnvy → Storage**, set **History directory** and **Snippets directory** independently. Each is a folder relative to the active ComfyUI user directory on the server. For example, `Projects/Portraits` places the selected database in that subfolder. Both default to `PromptEnvy`. Blank restores the default. Absolute paths, parent traversal and symlinks are rejected.

Changing a folder switches databases. To transfer records, export from the old folder first, set the new folder, refresh the page and import the export there. Switching back still shows the original records. History exports include all pages, regardless of filters.

Choose **Import file** in Prompt history or the snippet library. Use UTF-8 files up to 8 MiB and 10,000 records per import. Split larger exports before importing.

| Format | Snippets | History |
| --- | --- | --- |
| JSON | Object, array or library export | Object, array or history export |
| JSONL | One snippet object per line | One history object per line |
| CSV | Header `name,text,category,favorite` | Header `positive,negative,seed,rating,favorite,tags` |
| TXT or Markdown | Whole file as one snippet, named from the filename | Each nonblank line becomes one positive prompt |

For CSV and JSON, snippets require `name` and `text`. History requires `positive` and defaults to empty negative text and seed 0. Quote CSV values containing commas or line breaks. History JSON exports preserve templates, timestamps and annotations. Imports skip existing snippet names and history run IDs. Without run IDs, identical imported prompt settings are deduplicated. Invalid records roll back the import.

## Portable prompts and profile backups

Open **Resolve & Preview → More → Transfer**. Both exports produce a versioned JSON file. Under **Import**, click **Choose JSON file…** to review the contents before confirming an import. Only import trusted files. New wildcard files are shared with **everyone on the ComfyUI server**. Backups may contain private prompts and filenames.

![The Transfer window with a chosen backup, its contents listed and Merge backup ready to click](transfer.png)

**Export prompt bundle** collects the two current template drafts, referenced library macros (including nested snippets), and wildcard files referenced by those templates and snippets. It follows nested lists and includes every option, even unselected ones. It leaves out unrelated snippets, history and preferences. **Import and replace draft templates** installs missing dependencies and loads the templates into the editor. Review them, then resolve or save. A conflicting snippet body or wildcard stops the import. The bundle does not recreate graph inputs, Director clients, recipes, seeds or model files.

**Download profile backup** captures the current profile and browser data in one file.

| Included | Details |
| --- | --- |
| History | Prompts, ratings, favorites, tags, saved generation details, image references, A/B votes and vocabulary rules |
| Snippets and memory | Snippets, persistent project and global entries, readable wildcard files in supported formats |
| LoRA collections | Favorites, stacks, custom triggers, display names, notes and web pages. Names, notes and web pages appear only for the same file: same path, size and modified date. |
| Zen | Your saved instruction presets and custom system prompt. **Enable custom system prompt** stays off until you turn it on in the new browser. |
| Current browser | Saved recipes and recipe bundles, prompt pairs, personal dictionary and Stash |
| Optional preferences | Encoder family, token budget, suggestion count, underscore handling, history recording and influence, wildcard watching |

To migrate, install PromptEnvy on the destination, choose the desired ComfyUI profile and storage directories, then open **Transfer** and choose the backup. Check **Restore preferences** only if you want to change those settings, including history recording. Click **Merge backup** and reopen the editor. Existing records win on matching keys. New memory IDs and dictionary words are added. Review the reported wildcard and snippet conflicts. Restoring the same backup again skips duplicates.

Close other editing tabs during transfer. Database changes commit together. If a file write fails, newly created wildcard files are removed. Browser storage is updated separately after the server merge. If it fails, free space and retry. The transfer limit is 64 MiB or the server upload limit, whichever is smaller.

### What a backup leaves out

Copy these files yourself if you want to keep them. Stop ComfyUI first. The first three are in the `PromptEnvy/` folder of your ComfyUI profile. The last is in the extension's `user/` folder, so copy it before deleting or reinstalling PromptEnvy.

| Data | File |
| --- | --- |
| Community collections, votes, vaults and trained embeddings | `community.sqlite3` |
| Seed and cache inspector runs | `inspector.sqlite3` |
| Imported image previews and their metadata | `imports.sqlite3` |
| Model speeds, locks, prompt tests and kept replies | `local_models.sqlite3` |

Online LoRA matches and their sample pictures are left out too. Use **Look up** again on the new computer.

Back up workflow files, model weights and generated images separately. Session memory, caches, thumbnails, hidden files, machine-specific paths, remote dictionary URLs and window layout are excluded. Keep an independent copy of the original installation before a migration.
