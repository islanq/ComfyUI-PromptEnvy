# PromptEnvy project checklist

Use this file to track the [README roadmap](README.md#roadmap). Edit `[ ]` to `[x]` when a task is complete and save the change with the work. Keep live verification separate from implementation.

## First milestone · Verify the node in ComfyUI

- [x] Register the PromptEnvy node with positive, negative and JSON metadata outputs.
- [x] Document installation and include a working lighting list and example template.
- [x] Add automated tests for seeded output, piped inputs, cleanup, locking and wildcard errors.
- [ ] Install from a clean checkout and confirm the node appears after restart.
- [ ] Connect both prompts to CLIP Text Encode nodes and queue a generation.
- [ ] Repeat with a fixed seed and compare the resolved text with the metadata.
- [ ] Edit a wildcard file and verify that the next run picks up the change.
- [ ] Save and reopen a workflow with locked prompts and verify exact text preservation.

## Prompt resolution

- [x] Resolve nested UTF-8 wildcard lists and weighted inline choices.
- [x] Keep positive and negative random choices independent and reproducible.
- [x] Reject missing, empty, circular and out-of-folder wildcard references.
- [x] Substitute `{{caption}}` and `{{input_1}}` before wildcard expansion.
- [x] Trim comma-separated tags and remove empty tags and exact duplicates.
- [x] Pass both prompt fields through unchanged when locked.
- [x] Add conditional wildcard selection based on earlier choices.
- [x] Support dynamic named inputs through chained PromptEnvy Input nodes with append, prepend, replace and cleanup rules.
- [x] Test chaining two PromptEnvy nodes in Python.
- [ ] Verify the named input chain in a saved ComfyUI workflow.

## Editor and preview
- [x] Center the preview and support dragging and recentering the window.

- [ ] Verify preview, lock and restore after reloading a real ComfyUI workflow.

- [x] Add a Resolve button and show the result beside the original template.
- [x] Allow edits to the preview and lock the result without losing the template.
- [x] Add Reroll and undo/redo for resolutions.
- [x] Highlight wildcards, weights, LoRA tags and comments.
- [x] Add wildcard autocomplete, tooltips and shortcuts for adjusting weights.
- [x] Collapse prompt sections and remember window position, size and panel state.
- [x] Expand the editor in focus mode.
- [ ] Verify the editor in live ComfyUI light and dark themes.
- [x] Browse, edit and test wildcard lists inside ComfyUI.
- [x] Show standard CLIP-L token counts and overflow warnings.
- [x] Select tokenizer families and configure non-CLIP warning budgets.
- [ ] Cross-check counts against the installed ComfyUI tokenizer.
- [x] Compare two history entries side by side.

## Modules and cleanup recipes

- [x] Stack recipes in ordered bundles and assign recipes or bundles independently from each prompt header.
- [x] Rename recipes and bundles and test the full sequence from the manager footer.
- [x] Mix, reorder and remove recipes and bundles in separate numbered prompt chains.
- [x] Pause and resume individual chain items while preserving their order and saved state.

- [ ] Define module manifests and hooks for parse, expand, predict, clean and output.
- [ ] Load a sample module without modifying the core.
- [x] Save, duplicate, import and export ordered JSON recipes.
- [ ] Support YAML recipe files.
- [x] Add weight normalization, banned-term removal and category sorting.
- [ ] Add recipe presets for SD1.5, SDXL, Flux and Pony.
- [x] Support time-limited regex replacement steps.
- [ ] Support trusted local Python steps.
- [x] Reorder steps by dragging and preview each change in a dry run.

## Storage and history

- [x] Configure separate history and snippet folders per ComfyUI user.
- [x] Import JSON, JSONL, CSV, TXT and Markdown and export both libraries as JSON.

- [ ] Store session variables, recent picks, snippets and locks in memory.
- [x] Persist history, favorites, ratings and tags locally with SQLite.
- [x] Store reusable snippets in SQLite with categories, favorites, search and JSON import/export.
- [x] Insert or append snippet text and expand nested named macros in templates.
- [ ] Verify snippet library and macro queueing in a live ComfyUI workflow.
- [x] Record seed, model, LoRAs and output image links with resolved prompts.
- [x] Show output thumbnails and compare images alongside seeds and prompts with batch navigation.
- [x] Search, filter, favorite and reroll history entries.
- [x] Adjust autocomplete using recent ratings, favorites and co-occurring tags.
- [ ] Verify recording and restoration across a live ComfyUI restart.
- [ ] Add session, project and global scopes with promotion between them.
- [ ] Add pluggable CSV, JSON, YAML, Markdown and PNG metadata readers.
- [ ] Add optional file watching for the editor.
- [x] Save and restore paired prompt templates and transfer collections as JSON.
- [ ] Include referenced snippets and wildcard lists in portable prompt bundles.

## Workflow controls

- [ ] Emit boolean and index outputs based on prompt text and LoRA tags.
- [ ] Add rules for wildcard picks, token counts, model and history.
- [ ] Build a rule editor with test mode and visible active branches.
- [ ] Output a LoRA stack and embed templates and results in image metadata.
- [ ] Generate batches and wildcard comparison grids.
- [x] Record preferences in same-seed A/B comparisons.

## Learning and integrations

- [x] Save personal words, add bundled tags and match suggestion display to underscore preferences.
- [x] Bundle a frequency-ranked dictionary and support a custom URL with local fallback.

- [x] Rank local tag completions by prompt context and recent saves or locks on each node.
- [ ] Verify ordinary tag suggestions in live ComfyUI.

- [x] Analyze local ratings for terms, wildcard picks and combinations.
- [x] Add a history dashboard with daily activity, longest streak, favorites, A/B winners and model usage.
- [x] Explore an interactive tag cloud, calendar heatmap, personal milestones and top-rated output gallery.
- [x] Remember separate history and dashboard layouts and explore local phrase alternatives with token comparisons.
- [x] Manage preferred wording, custom synonyms and hidden suggestions separately per prompt side.
- [x] Export and merge personal vocabulary backups without overwriting existing rules.
- [x] Review underlined wording suggestions and token costs directly in templates and editable previews.
- [ ] Suggest relevant terms and flag weak or conflicting combinations.
- [ ] Use prompt context and prior choices to guide predictions and wildcards.
- [ ] Remember LoRA triggers and suggest compatible LoRAs and weights.
- [ ] Add an optional local language model for prompt expansion.
- [ ] Build connectors with authentication, caching and rate limiting.
- [ ] Import Civitai reference prompts and analyze top-rated examples by model or genre.
- [ ] Support sharing recipes and wildcard packs.
