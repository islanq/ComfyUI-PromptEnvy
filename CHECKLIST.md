# PromptEnvy project checklist

## Progress at a glance

**85 of 96 active implementation items complete (89%).** 11 remain open. This is an unweighted count of [roadmap](README.md#roadmap) tasks. A small UI change counts as much as a module system. Live checks, release tasks and deferred ideas are tracked separately below.

**Installation gap.** At the [49bd82f audit](https://github.com/islanq/ComfyUI-PromptEnvy/tree/49bd82f), the working branch was [feature/promptenvy-node](https://github.com/islanq/ComfyUI-PromptEnvy/tree/feature/promptenvy-node). The default branch [main at 97ad260](https://github.com/islanq/ComfyUI-PromptEnvy/tree/97ad260) contained only the README and `.gitignore`. A default clone at that revision cannot register the node.

| Implementation area | Done | Open | Total |
| --- | ---: | ---: | ---: |
| Node and setup | 3 | 0 | 3 |
| Prompt resolution | 9 | 1 | 10 |
| Editor and preview | 14 | 0 | 14 |
| Modules and cleanup recipes | 9 | 3 | 12 |
| Storage and history | 18 | 0 | 18 |
| Workflow controls | 9 | 0 | 9 |
| Learning and integrations | 23 | 7 | 30 |
| **Total** | **85** | **11** | **96** |

**Verification snapshot.** A clean archive of the feature commit passed 32 Python tests and the Chromium smoke test with simulated ComfyUI services. The optional `regex` package was available. Ordinary autocomplete was confirmed working by the user after a fix. The other 18 live scenarios below still lack recorded end-to-end confirmation.

**Suggested next pass.** Start with installation, a fixed-seed queue and a locked workflow round trip. Then check the saved recipe chain and history links. These exercise the boundaries between the browser, ComfyUI and the saved workflow.

Mark completed tasks with `[x]`. Update the table when implementation rows change. Keep live checks open until the full scenario passes and record the ComfyUI version, frontend version and result.

## Release follow-up

- [ ] Publish the node on the intended install branch or document the feature branch explicitly on the default branch.
- [ ] Add a minimal importable workflow and verify it using the published installation instructions.
- [ ] Check licensing and redistribution terms for the code and bundled autocomplete data before distribution.

## Live ComfyUI verification

One user-confirmed check and 18 outstanding scenarios. Repeat the confirmed check when testing a release candidate.

- [ ] Check thumbnail loading, indexing speed, favorites and stack restoration on a live LoRA library.
- [ ] Check local LoRA triggers, saved phrases and recommendations against a real model collection.
- [ ] Verify LoRA search across configured roots and test resolved paths, weight changes and disabled tags with PromptEnvy Apply LoRAs, both with and without CLIP.
- [ ] Install from a clean checkout and confirm the node appears after restart.
- [ ] Connect both prompts to CLIP Text Encode nodes and queue a generation.
- [ ] Repeat with a fixed seed and compare the resolved text with the metadata.
- [ ] Edit a wildcard file and verify that the next run picks up the change.
- [ ] Save and reopen a workflow with locked prompts and verify exact text preservation.
- [ ] Verify the named input chain in a saved ComfyUI workflow.
- [ ] Verify preview, lock and restore after reloading a real ComfyUI workflow.
- [ ] Verify the editor in live ComfyUI light and dark themes.
- [ ] Cross-check counts against the installed ComfyUI tokenizer.
- [ ] Verify snippet library and macro queueing in a live ComfyUI workflow.
- [ ] Verify recording and restoration across a live ComfyUI restart.
- [x] Verify ordinary tag suggestions in live ComfyUI (user confirmed after the fix).
- [ ] Save and reopen a mixed chain with one paused item. Compare preview, queued output and the untouched opposite prompt.
- [ ] Queue two output branches with different loaders and a batch. Check image links, gallery, cache reuse and missing files.
- [ ] Confirm A/B preferences, vocabulary and history survive restart and stay isolated across ComfyUI users.
- [ ] Exercise dashboard filters, resizing and wording suggestions with an installed encoder. Check Undo and token deltas.

## Node and setup

- [x] Register the PromptEnvy node with positive, negative and JSON metadata outputs.
- [x] Document installation and include a working lighting list and example template.
- [x] Add automated tests for seeded output, piped inputs, cleanup, locking and wildcard errors.

## Prompt resolution

- [x] Resolve nested UTF-8 wildcard lists and weighted inline choices.
- [x] Keep positive and negative random choices independent and reproducible.
- [x] Reject missing, empty, circular and out-of-folder wildcard references.
- [x] Substitute `{{caption}}` and `{{input_1}}` before wildcard expansion.
- [x] Trim comma-separated tags and remove empty tags and exact duplicates.
- [x] Pass both prompt fields through unchanged when locked.
- [x] Add conditional wildcard selection based on earlier choices.
- [x] Support dynamic named inputs through chained PromptEnvy Input nodes with append, prepend, replace and basic cleanup.
- [x] Test chaining two PromptEnvy nodes in Python.
- [ ] Allow a saved cleanup recipe on an individual named input before merging. The current switch only trims and deduplicates.

## Editor and preview

- [x] Center the preview and support dragging and recentering the window.
- [x] Add a Resolve button and show the result beside the original template.
- [x] Allow edits to the preview and lock the result without losing the template.
- [x] Add Reroll and undo/redo for resolutions.
- [x] Highlight wildcards, weights, LoRA tags and comments.
- [x] Add wildcard autocomplete, tooltips and shortcuts for adjusting weights.
- [x] Collapse prompt sections and remember window position, size and panel state.
- [x] Expand the editor in focus mode.
- [x] Browse, edit and test wildcard lists inside ComfyUI.
- [x] Show standard CLIP-L token counts and overflow warnings.
- [x] Select tokenizer families and configure non-CLIP warning budgets.
- [x] Compare two history entries side by side.
- [x] Resize template and preview columns with the draggable divider or keyboard.
- [x] Resize the snippet library and adjust the split between browsing and editing.

## Modules and cleanup recipes

- [x] Stack recipes in ordered bundles and assign recipes or bundles independently from each prompt header.
- [x] Rename recipes and bundles and test the full sequence from the manager footer.
- [x] Mix, reorder and remove recipes and bundles in separate numbered prompt chains.
- [x] Pause and resume individual chain items while preserving their order and saved state.
- [x] Save, duplicate, import and export ordered JSON recipes.
- [x] Add weight normalization, banned-term removal and category sorting.
- [x] Support time-limited regex replacement steps.
- [x] Reorder steps by dragging and preview each change in a dry run.
- [x] Protect excluded tags during removal and accept an explicit target weight for normalization.
- [ ] Define module manifests and hooks for parse, expand, predict, clean and output.
- [ ] Load a sample module without modifying the core.
- [ ] Support trusted local Python steps.

## Storage and history

- [x] Configure separate history and snippet folders per ComfyUI user.
  - [x] Consolidate local path files under `user/` and back up each profile’s previous settings.
- [x] Import JSON, JSONL, CSV, TXT and Markdown and export both libraries as JSON.
- [x] Persist history, favorites, ratings and tags locally with SQLite.
- [x] Store reusable snippets in SQLite with categories, favorites, search and JSON import/export.
- [x] Insert or append snippet text and expand nested named macros in templates.
- [x] Record seeds and resolved prompts when enabled. Attach recognized loader names and linked saved outputs after successful browser-observed jobs.
- [x] Show output thumbnails and compare images alongside seeds and prompts with batch navigation.
- [x] Search, filter, favorite and reroll history entries.
- [x] Adjust autocomplete using recent ratings, favorites and co-occurring tags.
- [x] Save and restore paired prompt templates and transfer collections as JSON.
- [x] Capture actual wildcard selections for new unlocked runs and preserve them in history JSON.
- [x] Store session variables, recent picks, snippets and locks in memory.
- [x] Add session, project and global scopes with promotion between them.
- [x] Read TXT, CSV, JSON, YAML and Markdown wildcards and import prompts from PromptEnvy, ComfyUI and A1111 metadata in PNG, WebP and JPEG.
- [x] Add optional wildcard file watching with automatic list refresh and draft conflict protection.
- [x] Include referenced snippets and wildcard lists in portable prompt bundles.
- [x] Persist named variables for reuse across client templates and restarts in saved workflows. See [Director and Envyous Clients](README.md#director-and-envyous-clients).
- [x] Export and restore the full setup in one bundle, including history, recipes and wildcard lists.

## Workflow controls

- [x] Record A/B preferences for runs with matching PromptEnvy seeds.
- [x] Emit boolean and index outputs based on prompt text and LoRA tags.
- [x] Add rules for wildcard picks, token counts, model and history.
- [x] Build a rule editor with test mode and visible active branches.
- [x] Output an ordered LoRA stack and tag-free prompts for downstream nodes.
- [x] Apply a stack to MODEL and optional CLIP and report applied filenames to history.
- [x] Embed templates and results in PNG metadata using PromptEnvy Save Image.
- [x] Generate batches and wildcard comparison grids.
- [x] Run paired variants with a shared sampler seed. Voting currently checks only the PromptEnvy seed.

## Learning and integrations

- [x] Browse local LoRA thumbnails and search metadata, triggers and model families.
- [x] Show friendly LoRA names and allow personal name edits, retrieve notes and sample galleries by verified SHA-256, and pick a card thumbnail.
- [x] Save LoRA favorites per user and filter the catalog to starred models.
- [x] Save and append named LoRA stacks with ordered weights and disabled states.
- [x] Show registered LoRA directories and availability and support extra server roots via lora_paths.txt.
- [x] Search ComfyUI LoRA paths with order-independent partial terms and insert weighted tags.
- [x] Adjust LoRA weights, toggle, reorder, alphabetize and remove tags in either template.

- [x] Save personal words, add bundled tags and match suggestion display to underscore preferences.
- [x] Bundle a frequency-ranked dictionary and support a custom URL with local fallback.
- [x] Rank local tag completions by prompt context and recent saves or locks on each node.
- [x] Analyze local ratings for terms, wildcard picks and combinations.
- [x] Add a history dashboard with daily activity, longest streak, favorites, A/B winners and model usage.
- [x] Explore an interactive tag cloud, calendar heatmap, personal milestones and top-rated output gallery.
- [x] Remember separate history and dashboard layouts and explore local phrase alternatives with token comparisons.
- [x] Manage preferred wording, custom synonyms and hidden suggestions separately per prompt side.
- [x] Export and merge personal vocabulary backups without overwriting existing rules.
- [x] Review underlined wording suggestions and token costs directly in templates and editable previews.
- [x] Set the suggestion limit, optionally replace underscores and insert commas on click or Tab.
- [x] Inspect prompts for contradictory tags, conflicting weights and redundant wording before generation.
- [x] Use model information, upstream text and learned preferences to guide prediction beyond local tag ranking and explicit wildcard conditions.
- [x] Read local LoRA metadata, distinguish training tags and remember personal trigger phrases.
- [x] Suggest installed LoRAs used together and their observed weights from recorded history.
- [x] Check model family metadata before recommending LoRA combinations. Unknown families remain unverified.
- [ ] Add an optional local language model for prompt expansion.
- [ ] Build connectors with authentication, caching and rate limiting. Civitai Community supports optional authentication, rating limits, caching and throttling.
- [ ] Import Civitai reference prompts and analyze top-rated examples by model or genre. [Stage one](README.md#community-intelligence--civitai-lookup) collects Most Collected metadata by checkpoint version. Comparison analysis and suggestion integration remain open.
- [ ] Support sharing recipes and wildcard packs.
- [ ] Flag underperforming terms using rating comparisons and show sample sizes.
- [ ] Turn an imported reference prompt into a reusable template with wildcard substitutions.
- [ ] Select wildcard candidates by semantic similarity to a requested mood.

## Deferred pending a decision

These two recipe ideas are on hold and excluded from active progress.

- [ ] Support YAML recipe files.
- [ ] Add recipe presets for SD1.5, SDXL, Flux and Pony.


## Director milestones (tracked separately from the original roadmap)

- [x] Toggle Director broadcast, fetch eligible clients and edit collapsible client rows with seed and text previews inside the main editor.
- [x] Capture shared wildcard choices per queued prompt and isolate each client's snapshot.
- [x] Output text, seed, LoRA stack and clean text with derived, fixed, inherit and offset seeds.
- [ ] Live check with two samplers. Fix the master seed, change only Upscale and verify whether ComfyUI reuses Base. Repeat after saving and reopening the workflow.
- [x] Compare queue snapshots with execution and cache events in the Seed & cache inspector. Browser tests use simulated events.
- [x] Share named variables between main prompts and clients with individual locks, selective rerolls and live previews.
- [x] Show connected CLIP loader names in recorded history and dashboard summaries.
- [x] Restore recorded Director snapshots including variable definitions, locks, mappings, client prompts and seed settings. Browser tests use simulated queue history.
- [x] Map logical LoRA names to target model families with per-family paths, weights and disabled entries.

### Intelligence Lab roadmap (tracked separately)

- [x] Explore local tag vectors, shared prompt counts and LoRA weight averages per Community collection.
- [x] Navigate an interactive graph of overlap and learned tag relationships.
- [x] Collect up to 20 pages in stoppable batches and persist CPU-trained tag vectors.
- [x] Compare learned tag embeddings with the overlap baseline on held-out prompts grouped by creator.
- [x] Blend checkpoint-specific overlap, learned context and history in positive autocomplete with influence controls and source evidence.
- [x] Suggest installed LoRAs by matched Civitai version and display observed mean weights.
- [x] Train separate positive and negative personal indexes with rating, favorite and comparison weighting, source evidence and a forget control.
- [x] Discover registered and custom model folders, run GGUF and Hugging Face models locally and release them after inference.
- [x] Discover models served by Ollama, LM Studio and llama.cpp and rerank candidate tags by embedding similarity.
- [x] Preview two chat model expansions with the same prompt and tags, elapsed time and optional token counts.
- [ ] Compare hybrid retrieval against each individual source on held-out examples.
- [ ] Record user ratings and aggregate model comparison results.
- [ ] Review privacy and dataset permissions before adding portable model exports.

### Adapter workflow

- [x] Add EnvyLoad Adapter and EnvyAdaptation - Loader with optional CLIP and chaining.
- [x] Route the original base to directed clients with an independent override per branch.
- [x] Test LoRA isolation and encoding of clean positive, negative and client text with mocked ComfyUI nodes.
- [ ] Verify a live multi-pass generation using real checkpoints, CLIP and LoRA files.

### Shared seeds and connected previews

- [x] EnvySeed with named INT broadcast, random, fixed and reuse-last actions.
- [x] Automatic source selection, receiver editing, local opt-out and direct wire priority.
- [x] Resolve and reroll connected seeds with upstream-only preview jobs and seed change hints.
- [x] Resolve Director and referenced client seeds at execution time.
- [ ] Verify a third-party random seed node and shared sampler in a live ComfyUI workflow.

### Seed feedback, LoRA indexing and window preferences

- [x] Show the latest random seed on EnvySeed and disable the button after reuse.
- [x] Preload LoRA metadata, retain complete results across refreshes and offer a forced rebuild.
- [x] Separate window size and placement preferences, both enabled by default.
- [x] Optionally log applied LoRAs and model weights in both downstream loaders.

### Seed repeaters and generation info

- [x] EnvySeed Repeater with synchronized sources, pass-through and signed offsets.
- [x] EnvyInfo with prompt, LoRA, seed, sampler, model and dimension outputs plus JSON for multiple passes.
- [ ] Confirm the new nodes in a live ComfyUI workflow with multiple samplers.

### Wording, image import and settings

- [x] Offer whole-phrase vocabulary replacements while typing and underline matches in templates and previews.
- [x] Preview images locally and inspect formatted workflow JSON with insert, replace and append actions.
- [x] Read PNG comf chunks, nested JSON and additional WebP and JPEG EXIF encodings.
- [x] Prefill Community from an optional Civitai key setting and suppress unchanged toggle announcements.

### Selection rewriting
- [x] Offer local rewrites, alternatives and custom presets for templates and editable previews.
- [x] Review token changes and preserve protected expressions before applying edits.
- [ ] Check quality and latency with a user’s local chat model on real prompts.
- [x] Show native model status and force-eject the active worker from Local AI or the rewrite toolbar.
- [x] Add Zen rewrite workspace with hover previews, selectable alternatives, prompt templates and saved instructions.
- [x] Move Zen by its title, select GPU mode, generate multiple results with independent AI seeds and tune sampling.
- [x] Support optional thinking mode and collapsible per-result model reasoning in Local AI and Zen.
