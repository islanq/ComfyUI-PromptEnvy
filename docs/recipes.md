[← PromptEnvy](../README.md) · [All guides](README.md)

# Cleanup recipes

Ordered cleanup steps for finished prompts.

![Side by side: cleaning a messy prompt by hand takes 18 clicks and 32 keys. A saved recipe takes 4 clicks](compare-recipe.webp)

Both sides end with the same text. The recipe was saved beforehand, and you can reuse it on any prompt.

Use **Resolve & Preview → More → Manage recipes** to create, test, save and rename recipes and bundles. Assign them to a prompt separately in **Resolve & Preview**.

Every step has a number and a color. **Preview** runs the whole recipe or bundle on your prompt without changing it:

- Point at a step, or edit its rules, to see the text after that step. Added words are filled with the step's color and removed words are struck through. **↵** marks a changed line break.
- **Result** shows the final text, with each change in the color of the step that made it. **Before** shows the starting text. The numbered buttons above the text show each step too, including from the keyboard.
- Each step says how many changes it made, **No change** or **Off**.
- In a bundle, steps inside a recipe are numbered under it, such as **2.1**.
- With [negative prompts on](editor.md#global-window-and-lora-settings), use the menu beside **Preview** to test the negative prompt.

The icons beside **Save** rename, duplicate, delete, import and export. Rest the pointer on one to see its name.

![Pointing at step 1 marks the words it replaced](recipe-step.png)

![The result, with each change in its step's color](recipe-result.png)

Use **More → Pre-preview cleanup** to clean the editable templates as the preview opens. This runs before wildcard and script resolution.

- **Add recipe** adds a recipe or bundle to the list. Add as many as you need, up to 24 steps in total. Each one works on the result of the one before.
- Drag the items or use the arrows to reorder them. You can also pause an item or remove it.
- **Run now** applies the list immediately, and **Save settings** keeps it with the node.
- With **Enable negative prompts** on, the negative template has its own list.

Choose **Save templates** to keep the cleaned draft on the node.

![Pre-preview cleanup running three recipes in order](pre-preview.png)

1. Create a recipe called **Replacements**. Add **Find and replace**, enter `cloud` and `blue sky`, then save.
2. Click **New recipe** and save **Remove duplicate tags** as **Cleanup**.
3. Click **New bundle**. Add **Replacements**, then **Cleanup**. Name the bundle and save it. Drag entries or use the arrows to reorder. Uncheck one to skip it.
4. Close the manager. In the **Positive prompt** header, use **Add cleanup** to append the bundle. For `cloud, blue sky`, the first recipe produces `blue sky, blue sky` and the second produces `blue sky`. The negative prompt keeps its own chain.
5. Choose **Save templates** to keep the workflow editable or **Lock preview** to use literal results. Closing without saving discards assignment changes. With connected inputs, click **Resolve** to see the full result.

Each prompt header shows a numbered chain, even while collapsed. Add any combination of **Basic cleanup**, saved recipes and bundles. Each item processes the previous result. Drag items or use the arrows to reorder them. Use **Ⅱ** to pause an item and **▶** to resume it in place. Paused items appear crossed out and stay paused when you save and reopen the workflow. Remove individual items or choose **Clear chain** to remove all items from that prompt. Basic cleanup trims and deduplicates tags. When steps are active, uncheck **Apply cleanup** in the editor footer to bypass both chains without removing them. Locked output bypasses cleanup.

Recipes and bundles are stored in this browser's local storage for the current server address. Use JSON export and import to transfer them. Bundles copy their component recipes when added, and the workflow stores a copy of the assigned steps. To pick up later changes, re-add the edited recipe to the bundle and remove the old bundle from the chain and add the updated one. **Workflow steps** identifies embedded steps without a saved chain label. Each side supports up to 24 steps including paused chain items. Older recipes with different positive and negative rules appear as two reusable recipes.

| Step | Behavior |
| --- | --- |
| Normalize spacing | Collapse whitespace, trim tags and remove empty entries |
| Remove duplicate tags | Keep the first occurrence of each exact tag |
| Normalize weights | Set all explicit emphasis weights to the target, leaving unweighted tags alone. Leave blank to preserve values and format `(cat:1.200)` as `(cat:1.2)` |
| Clamp weights | Bound explicit emphasis weights between two numbers |
| Remove tags | Remove exact comma-separated tags, ignoring case. The comma-separated **Always keep** list takes priority within this step |
| Find and replace | Replace a literal substring throughout the text |
| Regex replacement | Use the Python `regex` package with capture references and a 100 ms matching timeout |
| Order tag groups | List comma-separated tags on each line, highest priority group first. Unlisted tags follow |
| Underscores to spaces | Keep LoRA tags and wildcard references intact |
| Remove # comment lines | Drop lines beginning with # after optional whitespace |

For API workflows, `recipe` is a JSON string such as `{"positive":[{"type":"underscores"},{"type":"dedupe"}],"negative":[]}`. Set `cleanup` to true. With `cleanup` on and no recipe, basic cleanup runs. The regex step needs the `regex` package, normally installed with Transformers.
