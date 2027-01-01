[← PromptEnvy](../README.md) · [All guides](README.md)

# LoRAs

Find, organize, and apply LoRAs.

## LoRA search and controls

In **Resolve & Preview**, click **Add LoRA** (the purple stack icon) beside either template to open the [LoRA browser](#visual-lora-browser), or type `<lora:` in a template or node prompt box to search in place. The search uses the relative paths returned by ComfyUI's LoRA index, including extra LoRA roots configured in ComfyUI. It caches the list for one minute. Refresh ComfyUI's model list after installing files.

Try `krea sli light` or `light KREA sli`. Every fragment must occur somewhere in the path, in any order and without regard to case. Both queries match `Krea2/Sliders/lighting.safetensors` and exclude `SDXL/Sliders/lighting.safetensors`. Slash and backslash both separate search terms. Narrow the query to see more specific matches.

- Select with ↑ or ↓. Click or press **Tab** to insert `<lora:Krea2/Sliders/lighting.safetensors:1.0>, `. **Enter** omits the comma. The original relative path, separators, extension and underscores are preserved.
- Each `<lora:path:weight>` tag gets a row under its template with its picture and name. Use the switch to turn it off or on. Drag the slider or type a weight. Negative weights are allowed, and typed weights can go past the ends of the slider. Click the name to open its details, or **×** to remove it.
- Trigger words that are not in the prompt yet appear under each active LoRA. Click one to add it after the tag.
- To change a name inside an existing tag, edit it and pick a match. The weight after the `:` stays as it is.
- Select one or more LoRA loaders on the canvas, right-click one of them, and choose **Copy LoRA tags** to paste their names and strengths into a prompt. Standard loaders and rgthree Power LoRA Loader are supported. Separate model and CLIP strengths use two values, and disabled LoRAs use `<lora-off:...>`. Connected values that are only known when queued are skipped.
- Drag the bar above the LoRA list to change its height, or click **Collapse** to hide it. After **Lock preview**, editing the node text directly brings that side’s edited text into the left template on reopening. **Restore templates** still recovers the original pair.
- Drag **⠿** to reorder, or focus it and press ↑ or ↓. Open **⋯** for **Sort LoRAs A–Z**, **Strip paths** and **Save as stack**. Reordering moves only the tags, leaving surrounding words in their original positions. **Strip paths** keeps the folder when another LoRA has the same filename.
- **Save templates** retains disabled entries as `<lora-off:path:weight>`. **Resolve** omits them. **Lock preview** uses the literal preview. Manually locking an unresolved template also passes through its literal markers.

## Visual LoRA browser

![The Browse page with a LoRA's details open beside the grid](lora-browse.png)

The window has four pages. **Browse** finds and adds LoRAs, **Stacks** holds saved sets, [**Duplicates**](#delete-loras-and-extra-copies) reviews and removes extra copies, and **Manage** refreshes the library and lists your LoRA folders.

Click **Add LoRA** beside a template. The browser opens with the cursor in its search box. Click a card to add that LoRA, and click it again to remove it. Adding it back restores its last weight. Press **Enter** in the search box to add the first match. **Save templates** commits the edits to the node.

- Choose a folder on the left to see only its LoRAs and subfolders. Scroll down to load more.
- Sort by **Name A–Z**, **Newest first** (file date) or **Most used** (your last 1,000 recorded runs). The button at the end of the row switches between cards and one LoRA per line. Both choices are remembered.

- Open the info icon on a card, or click a LoRA's name under the template, to show its details beside the grid. Trigger words and your usual weight come first, and one click puts either in the prompt. **Your stats** shows runs, average weight, weight range, last use, usual weights, models and the share of rated runs you liked, from your last 1,000 recorded runs. Stats stay on your computer. Press **Esc** to close the details.
- **My notes** holds your notes, trigger words, display name and web page for the LoRA. **Save** stores all four.
- Search by relative path, title, author, family or trigger phrase in any word order. Indexing starts in the background at startup. On the first scan, filenames appear first and the family dropdown becomes available when indexing completes. Closing the browser does not interrupt the scan. The latest completed catalog is cached in browser storage where available. Reopening checks for added or removed filenames. Full metadata refreshes run on startup or opening if the catalog is over a day old. The previous results stay available during refresh. The family filter groups known base model labels and keeps missing metadata under **Unknown**. A family label does not guarantee compatibility.
- Click the star on a card to favorite a LoRA. Click the star beside the sort list to show only favorites. **Manage → Check for new files** finds added or removed LoRAs. **Reload all details** also reads every file's metadata again.
- Place a local image beside a model, for example `lighting.preview.png` or `lighting.jpg` next to `lighting.safetensors`. The browser supports PNG, JPEG and WebP previews up to 32 MiB and 24 megapixels. It generates thumbnails locally. Cards without usable previews still support search and insertion.
- On **Stacks**, name the LoRAs in your prompt and choose **Save current stack**. This captures up to 64 literal tags in order, including weights and disabled states. Using an existing name asks before replacing that stack.
- Each stack is a card listing its LoRAs and weights. **Add** puts them at the end of the prompt and skips LoRAs already there, unless you clear **Skip LoRAs already in the prompt when adding**. **Replace** swaps the prompt's LoRAs for the stack and keeps your other text. The pencil renames a stack and the trash can deletes it. LoRAs missing from your folders are marked. Stacks are saved in the active ComfyUI profile.

  ![Saved stacks as cards with Add and Replace](lora-stacks.png)

- An Envyous Client has the same list [on the node](director.md#loras-on-a-client).
- In the prompt editor's LoRA list, open **⋯**. **Strip paths** removes folders from LoRA tags and **Save as stack** opens the **Stacks** page. Filenames must uniquely identify installed LoRAs when their folders are omitted.
- Favorites and named stacks are stored in the active ComfyUI user's history database, independent of recording. They are excluded from history JSON exports.

### Friendly names and optional online lookup

Cards use the model name in a local Civitai sidecar when available, then the filename with underscores replaced by spaces. Embedded training titles remain searchable. The info icon shows the original path and embedded title.

**Duplicates → Scan for duplicates** also saves a fingerprint of every LoRA in `user/lora_hashes.sqlite3` in the PromptEnvy extension folder. Later scans reuse fingerprints for unchanged files. Local tags can use a unique filename without a folder. Civitai prompt imports reuse indexed SHA-256 hashes and can match remote tag names with different folders, separators or Krea2/KR2 spelling. Ambiguous and unresolved imports appear in API debug. Run the duplicate scan again after adding or replacing LoRAs to make their hashes available to imports.

Open the info icon on a card and choose **Look up** under **Online details** to save a verified match. Browsing and refreshing stay local. The server reads the file to compute SHA-256. It never uploads the model, local path or prompt.

- **civitai.com** and **civitai.red** receive the hash. PromptEnvy checks it against the returned files and saves the published model name, trigger words, web page and version notes, falling back to the model description. The selected host must support the public by-hash API. API redirects and sign-in are unsupported.
- **huggingface.co** requires a public `owner/repository`. PromptEnvy compares the repository’s LFS hashes locally and uses the repository name, README excerpt and available cover, preview and sample images, including files in the samples, examples and images folders. Repositories with multiple models share the same title and notes.

Fill in **Display name** and choose **Save** to set a personal name. Save a blank name to restore automatic naming. Both names stay searchable. Your custom name survives new lookups and clearing a match.

A verified lookup downloads up to six sample thumbnails, even when a local preview exists. Click a sample in the details to make it the card thumbnail. **Use default thumbnail** restores the local preview or the first available sample. Repeat **Look up** for matches saved before sample support. Civitai thumbnails can follow HTTPS redirects between trusted Civitai image and storage hosts. Videos and inaccessible images are skipped. If no images load, the details show the reason and keeps any cached gallery for the same file. A successful lookup replaces the gallery and keeps the selected image if still available.

Names, notes and thumbnails are cached in your user history database and ignored if file size or modification time changes. **Clear match** removes the online details and samples. Model files, local images, tags and stacks stay unchanged.

## Delete LoRAs and extra copies

To delete one LoRA, open its details and choose **Delete file…** at the bottom. PromptEnvy names the file and asks first, and **Delete** unlocks after three seconds. If the prompt uses the LoRA, its tag stays until you remove it.

![The Duplicates page with the extra copies selected](lora-duplicates.png)

The **Duplicates** page lists LoRAs that are exact copies of each other, largest savings first.

1. Choose **Scan for duplicates**. The first scan reads every file, so it can take a while. Results are remembered, so the page opens with them next time. The button and the line below it show whether the page is loading earlier results or scanning. The library scan that runs at startup has its own line, and you can scan for duplicates while it runs. If ComfyUI restarts during a scan, the page waits for up to three minutes and then carries on.
2. Tick the copies to delete, or choose **Select extra copies** to tick all but the suggested one. Each copy shows its folder, the pictures, notes and metadata beside it, how often it appears in your last 1,000 recorded runs, and whether it is in this prompt, a favorite, in a stack or has notes. The suggested copy says why it was picked. Without your own choice, that is the copy with the most files beside it, then one in this prompt, a favorite, in the most stacks, most used or with notes, then the shortest path. Nothing is ticked for you when the page opens.
3. To steer the suggestions, set **Favor** to a drive or folder, choose **Most used** to favor the copy you use most, and choose **JSON**, **Pictures** or **Notes** to favor copies with those files beside them. They count in that order. Only runs that PromptEnvy recorded are counted. These choices are remembered in this browser, and changing them clears the selection.
4. Choose **Open folder** to see a copy in your file manager before deciding. LoRA details have the same button. It works only in a browser on the computer running ComfyUI, at a local address such as `127.0.0.1`.
5. Choose **Delete files…** and confirm. The button, the line under it and the file itself show the progress.

You can select every copy of a LoRA. The group and the confirmation warn that none will be left. Otherwise PromptEnvy checks that the copy that stays is still an identical, separate file before each deletion. Symlinks, junctions and hard links to one file are not listed as copies. The page shows the other names under **Same file as**, prefers to keep a file that links lead to, and warns before a deletion makes a linked name stop working. **Delete file…** in the details gives the same warning. Only names inside your LoRA folders can be found. This prompt, your stacks, favorite, triggers, notes and online details switch to the copy that stays, which keeps its own where it has them. Other workflows that use a deleted path need changing by hand.

On Windows, files move to the Recycle Bin. Windows asks first, on the computer running ComfyUI, if a file can't go there. On other systems they are deleted permanently. Pictures, notes and metadata files beside a deleted LoRA stay in its folder. If a LoRA can't be deleted, ComfyUI may still have it open. Free VRAM and try again.

## LoRA triggers and recommendations

Select a LoRA with **Add LoRA** or template autocomplete. Up to five personal or declared triggers appear under its row. Click a phrase to insert it after the tag. Click the LoRA's name to open its full details, including title, author and base model where available.

- **Trigger words** come from explicit fields in local safetensors headers or a neighboring `name.civitai.info` or `name.safetensors.civitai.info` file. PromptEnvy reads headers up to 8 MiB and sidecars up to 1 MiB. Reading them downloads nothing and loads no weights. After a [verified Civitai lookup](#friendly-names-and-optional-online-lookup), the trigger words published there are added to this list.
- **My triggers** stores up to 32 comma-separated plain phrases per relative LoRA path in your current history database. Save a blank field to clear them. This works with history recording off. Personal triggers are separate from history JSON exports.
- **Frequent training tags** summarizes the 12 most frequent remaining tags in `ss_tag_frequency`. These are caption statistics and may have no special activation effect.
- **Often used with** checks the latest 1,000 history records and keeps those with the selected LoRA in their loader context, skipping ratings of 1–2. It shows up to six other installed LoRAs ranked by liked runs, then total shared runs. A favorite, rating of 4–5 or A/B win counts once as liked. The most frequent observed single weight gets suggested, with liked runs counting twice. A partner without a recorded weight defaults to 1. Click a suggestion to apply it to the template.
- **Often used with** compares local or previously matched base metadata for each suggested pair with the target family when available. A known conflict shows **Potential mismatch** and cannot be clicked. Missing or ambiguous metadata stays **Unverified**. A pair can match even if the target is unknown. These are family hints only. They do not validate tensor shapes, guarantee results or block manual LoRA selection.

## Apply a LoRA stack

![PromptEnvy Apply LoRAs between the model loaders, text encoders, and sampler](node-apply-loras.png)

1. Connect **PromptEnvy → lora_stack** to **PromptEnvy Apply LoRAs → lora_stack**.
2. Connect your checkpoint or diffusion **MODEL** and optionally your **CLIP** to **PromptEnvy Apply LoRAs**.
3. Send the modified **MODEL** to the sampler. If you connected **CLIP**, use the returned **CLIP** for both text encoders. With model-only loading, keep your existing encoder wiring.
4. Connect **positive_clean** to its text encoder. If you use [negative prompts](editor.md#global-window-and-lora-settings), connect **negative_clean** to theirs. These outputs omit recognized LoRA tags. Avoid applying the same tags again with a separate text parser.

The `LORA_STACK` is a list of `(relative filename, model strength, CLIP strength)` triples. For `<lora:Krea2/Sliders/lighting.safetensors:0.7>` both strengths are 0.7. For separate strengths, type `<lora:Krea2/Sliders/lighting.safetensors:0.7:0.3>` manually. The editable control rows support single weights. Tags are read after resolution and cleanup, or from the literal locked prompts. Disabled and all-zero tags are omitted. Positive tags run first, then negative tags. Both affect the shared model. A negative prompt does not reverse the weight. Repeated tags in the resolved text apply repeatedly. An empty stack passes the inputs through unchanged.

The companion node checks all names against ComfyUI's index before loading. Use a full relative filename to avoid ambiguity. If a name is missing or matches several files, that LoRA is skipped with a yellow warning in the ComfyUI terminal, and the run continues without it. A damaged or incompatible file can still stop the run. When history recording is enabled, applied filenames are included in the generation details when ComfyUI returns the loader's execution output.

## LoRA directories

Open **Resolve & Preview → Add LoRA → Manage**. ComfyUI's registered roots appear in lookup order with their availability on the **server**. Identical relative paths share one search entry and the first matching root wins. Different subfolders remain distinct. **Check for new files** checks the folders and reloads the index.

ComfyUI's existing `extra_model_paths.yaml` entries are included automatically. To add more roots through PromptEnvy, enter absolute server paths under **Add folders** and select **Download lora_paths.txt**, or copy [lora_paths.example.txt](../user/lora_paths.example.txt) to `user/lora_paths.txt`. Example file contents on Windows are shown below.

```text
D:\Models\LoRAs
E:\Shared models\LoRAs
```

Use one unquoted directory per line. Append to an existing file to keep earlier paths. Restart ComfyUI and reload the browser. This registers the roots globally for all ComfyUI users and loaders. The browser can list registered paths and download a configuration file. Only someone with server file access can install it. Use trusted folders and remember that users with access to the folder panel can see absolute server paths.
