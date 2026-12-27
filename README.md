# PromptEnvy

> *Make every other prompt box green with envy.*

A smarter prompting framework for ComfyUI that weaves wildcards, history, LoRAs, and external data into better prompts.

---

## Getting started

The **PromptEnvy** node includes a preview editor alongside standard ComfyUI widgets.
Clone the repository into ComfyUI's `custom_nodes` directory and restart ComfyUI.
No extra Python dependencies are required.

1. Add **PromptEnvy** and connect its positive and negative outputs to the text inputs of two CLIP Text Encode nodes. Convert their text widgets to inputs if needed.
2. Queue the default example, `a {red|blue} bicycle, __lighting__`. Set the seed control to **fixed** to repeat a result with unchanged files and inputs. Change the seed to reroll.
3. Click **Resolve & Preview** or press **Ctrl+Alt+P** (select a PromptEnvy node first if there are several) to inspect the positive and negative results before queuing. Edit either result and choose **Lock preview** to use both exactly as shown.
4. The optional metadata output is a JSON string with both templates, results, seed and settings.

### User files and settings backups

On startup PromptEnvy moves existing AI, wildcard and LoRA path lists, GGUF backend overrides and their backups into the extension’s `user/` folder. If both locations contain a file, the copy in `user/` takes precedence and the original stays in place. Keep this folder private.

When ComfyUI loads or saves settings, PromptEnvy mirrors its saved preferences to `user/settings.json`. Each change keeps the previous version as `settings.json.bak`. Reloading unchanged settings preserves the backup. Additional ComfyUI profiles get separate copies under `user/profiles/<profile hash>/`.

Change preferences in ComfyUI. The snapshot is a one-way export and can be empty until you save a preference. It excludes the Civitai API key and the temporary force-populate action. History, snippets and AI presets stay in their existing locations.

### ComfyUI main menu

- **File → ⟳ Reboot ComfyUI** (**Ctrl+Alt+R**) asks for confirmation. Save your workflow and let queued jobs finish first. On localhost, 127.0.0.1 or [::1], PromptEnvy restarts Python with the original launch arguments. Remote connections require ComfyUI-Manager and reboot permission.
- **Edit → Refresh EnvyPrompt Wildcards** rescans the built-in and configured wildcard folders even when watching is off. Resolve again to update existing previews.

### Node controls

Hover over a control for a usage tip. **Seed source** selects Local or a shared EnvySeed. Local keeps ComfyUI’s standard **Seed Control** options. For EnvySeed, choose **Random each time** (−1), **New fixed Random** to draw once and switch to **Use Last Seed**, or **Use Last Seed** to keep the last observed value. **Locked** uses the current text literally. Enable **Broadcast** to reveal **Director** and match the **Director** name on your Envyous Clients.

Use **Snippets** for reusable text, **Prompt History** to revisit runs, and **Seed & Cache Inspector** to compare queued jobs. Open **Resolve & Preview → Manage recipes** to edit recipes and bundles. For shared variables, turn on **Director broadcast** inside **Resolve & Preview** and expand **Variables**.

### Envy Load Image URL

Paste a direct public HTTP or HTTPS image link into **url** or connect **EnvyInfo → source_url**. Connect **image** to **Preview Image**. The **mask** output marks transparent areas in white.

Enable **save_original** to keep the original file in `input/PromptEnvy/`. Identical downloads share one file. Supports PNG, JPEG, WebP and GIF up to 32 MiB and 32 megapixels. Animated images use the first frame. Avoid private links or tokens because workflows can store URLs.

### Envy Image Traits

Use a reference image to steer a prompt by style, theme, number of people and more. A vision model describes the traits you choose, and you place them in your template.

![Envy Image Traits connected to the PromptEnvy inputs socket](docs/image-traits.png)

1. Connect **Load Image** or **Envy Load Image URL** to **image**, and the node’s **inputs** output to **PromptEnvy → inputs**.
2. For Krea 2, connect the **CLIP** your workflow already loads and keep **model** on **Connected CLIP**. No second model is loaded. The encoder file must include its vision weights, such as `qwen3vl_4b_fp8_scaled.safetensors`.
3. Turn on the traits you want and insert them by name, for example `{{people}} in a night market, {{theme}}, {{style}}`.

| Trait | Describes |
| --- | --- |
| `{{people}}` | How many people are visible |
| `{{subject}}` | The main subject and what it is doing |
| `{{style}}` | Medium, technique and rendering style |
| `{{theme}}` | Genre, theme and mood |
| `{{setting}}` | Place, time and surroundings |
| `{{lighting}}` | Light sources, direction and quality |
| `{{colors}}` | Main colors and palette |
| `{{composition}}` | Framing, camera angle and depth of field |

- To use another encoder, choose it under **model**. The list shows the text encoders Zen marks **sees images**. PromptEnvy loads it in a separate process, moves ComfyUI’s models out of VRAM first, and unloads it afterward. GGUF models are available in Zen but not here.
- Changing the prompt or its seed reuses the description. The image is read again only when the image, the model or the traits change.
- To mix references, chain two nodes through **inputs** and turn on different traits in each, such as **style** from one image and **people** from another. The same trait can’t be on in both.
- The **text** output lists the descriptions. Connect it to **Preview as Text** to check them.
- Traits you turn off are not filled in, so remove their placeholders from the prompt. **Resolve & Preview** queues this node with the other connected inputs, so the first preview can load the vision model.
- The result is a text description, so it carries over the general look rather than an exact style. Counts are less reliable in crowds. To give Krea 2 the image itself, see [Krea 2 reference images](#krea-2-reference-images).

### EnvyInfo

Connect PromptEnvy’s **info** output to **EnvyInfo**. Existing sockets retain their positions. Connect **all_info** to a text display to inspect the full JSON.

| Outputs | Contents |
| --- | --- |
| prompt, negative, positive_clean, negative_clean | Resolved prompts and versions with LoRA tags removed |
| loras, lora_stack | Active tags as text and a reusable stack, including inherited adapter weights |
| seed, sampler_seed | Prompt expansion seed and separately identified sampling seed |
| scheduler, sampler, steps, cfg, denoise | Sampling settings |
| resolution, width, height, batch_size | Dimensions and batch size from the connected latent source when known |
| model, all_info | Model filename and JSON with templates, picks, variables, LoRA weights and configured passes |

For live API calls, **source_url**, **source_resolution**, **source_tags** and **source_loras** describe the first selected image. Tags and LoRA resources are JSON arrays. Source LoRAs are informational and are never automatically loaded from these records. **api_sources** lists each selection in positive then negative order, including its provider, prompt side and complete returned image object. The same array appears in **all_info** when available. The API can omit fields. **Lock preview** preserves selected source records in the workflow for matching prompt text. Old locks and manually entered plain text have no source lookup. Review these outputs before sharing because they may contain creator names, URLs and generation metadata.

EnvyInfo reads the queued graph without running extra samplers. Individual sockets use the nearest downstream sampling pass, with ties ordered by node ID. **all_info** lists the other passes under **passes**. These are configured settings. A conditional branch may never execute. Dynamic values produced only at runtime may be unavailable. Missing numeric settings return `-1` and missing text returns an empty string. Check these before wiring them into other nodes.

### Optional model and conditioning adapters

Connect **EnvyLoad Adapter** to the optional **adapter** input on PromptEnvy. Connect PromptEnvy’s **adapter** output to **EnvyAdaptation - Loader**. This route can replace separate Apply LoRAs and CLIP Text Encode nodes.

```text
Checkpoint MODEL + CLIP → EnvyLoad Adapter → PromptEnvy → EnvyAdaptation - Loader → model, clip, condition
                                                ⋮
                                  Director broadcast (Main)
                                                ⋮
                                       Envyous Client → EnvyAdaptation - Loader → model, clip, condition
```

- Use **model** for the sampler. The loader applies active LoRAs from the resolved prompt in stack order, then encodes the cleaned text with the resulting CLIP. Both active and disabled LoRA tags are stripped before encoding. Leave the separate Apply LoRAs node out of this route to avoid applying weights twice.
- **condition** defaults to the main positive prompt. For both sampler inputs, connect a second loader to the same adapter output and choose **negative**. Each loader applies the same branch stack independently. A client always encodes its single text.
- Enable **Director broadcast** and give the client the same Director name. With its **adapter** input empty and output connected, the client inherits the Director’s incoming adapter at queue time. For example, a main prompt with a lighting LoRA and a client with a detail LoRA each start from the same source. Only lighting affects the main result and only detail affects the client. An explicit client input takes priority. Standalone clients need their own input.
- **Chaining** an adapter into EnvyLoad Adapter replaces the base model, inherits CLIP unless overridden and keeps earlier LoRA instructions. A subsequent prompt appends its own LoRAs and replaces the text. Use a fresh source for independent branches or incompatible model families.
- **Model only** works without CLIP. In that case leave **clip** and **condition** disconnected. An adapter passed directly from source to loader has no prompt to encode. Existing text, seed, metadata and stack outputs keep their original positions.

### Krea 2 reference images

Krea 2’s text encoder can see, so it can read a reference image directly instead of a description. Use the adapter route above and connect one or two images to **image** and **image_2** on PromptEnvy.

![A reference image connected to PromptEnvy through the adapter route](docs/reference-images.png)

| Method | Connect | Good for |
| --- | --- | --- |
| Vision only | Images, with no VAE or LoRA | Loose likeness and theme |
| Style reference | Images, a VAE on **EnvyLoad Adapter → vae** and [Ostris’s style reference LoRA](https://huggingface.co/ostris/krea2_turbo_style_reference) in the prompt, such as `<lora:krea2_style_reference:1>` | Applying an image’s style to a new prompt |

- Connect **model** and **condition** from **EnvyAdaptation - Loader** to the sampler.
- Refer to the images as `Picture 1` and `Picture 2`, for example `two friends in a night market, in the style of Picture 1`. An image used alone is always `Picture 1`.
- Load the encoder with type **krea2**. The file must include its vision weights.
- The style LoRA was trained for Krea 2 Turbo with one or two images. This method needs ComfyUI 0.29.0 or later. Leave **vae** empty when you aren’t using a reference LoRA.
- References apply only to the positive prompt. Broadcast clients don’t receive them.
- PromptEnvy’s text outputs can’t carry images, so connecting an image without an adapter stops the run with an explanation.
- Image masks are not supported.

### Envy Identity Edit

Change a photo while keeping the person recognizable, or place a person into a scene. This uses the [Krea 2 Identity Edit LoRAs](https://huggingface.co/conradlocke/krea2-identity-edit) and needs ComfyUI 0.29.0 or later. No other node pack is required.

![Envy Identity Edit between PromptEnvy and EnvyAdaptation - Loader](docs/identity-edit.png)

1. Set up the adapter route and connect your photo to PromptEnvy’s **image**. For two images, connect the scene to **image** and the person to **image_2**.
2. Connect PromptEnvy’s **adapter** output to **Envy Identity Edit**, and its output to **EnvyAdaptation - Loader**.
3. Connect the VAE, and the same empty latent as the sampler. The photo is fitted to that size without stretching. Stay at or below 2 megapixels.
4. Write the change as the prompt and add one LoRA, such as `Dress her in a red raincoat. <lora:krea2_identity_edit_v2:1>`.

| Task | LoRA | Suggested settings |
| --- | --- | --- |
| Restage one person | Identity Edit V2 | **fidelity** 2, either **placement** |
| Place a person into a scene | Identity Edit V2 | **fidelity** 2–3, **scene_fidelity** 1, **restage freely** |
| Recolor, add or restyle | General Edit V2 | **fidelity** 4, **match layout** |
| Remove something | General Edit V2 on Krea 2 Raw | **fidelity** 4, 20 steps, CFG 3 |

- These settings come from the LoRA author, who recommends 8 steps and CFG 1 on Turbo for the other tasks.
- **fidelity** sets how strongly the output follows the person, or the only image. 1 leaves it unchanged. High values resist edits.
- At CFG above 1, connect a second loader set to **negative** and leave the negative prompt empty. It sees the images too.
- Use one LoRA at a time. Both at full strength produce noise.
- **Envy Identity Edit** has its own VAE input, and ignores the one on EnvyLoad Adapter. Without a connected image it does nothing.
- The V2 LoRAs are free for personal, non-commercial use. Commercial use needs a license from their author.

The image fitting, placement and fidelity follow [comfyui-krea2edit](https://github.com/lbouaraba/comfyui-krea2edit) (Apache-2.0).

### Director and Envyous Clients

Give a **PromptEnvy** node a unique `director` name (default `Main`). Set its seed control to fixed for repeatable previews. Add **Envyous Client** nodes anywhere in the same graph, with matching director names. No cable to the director is needed.
1. Open **Resolve & Preview** and turn on **Director broadcast** beside the PromptEnvy title. The switch updates the node immediately. Enable it on just one director per group, including when reopening an older workflow.
2. Eligible clients appear automatically. **Fetch clients** beside the client count refreshes the list while retaining drafts for clients still present. Standalone, muted, bypassed and other groups’ clients are excluded.
3. Expand a client below **Negative prompt** to edit its template and preview its seed and resolved text. **Save templates** or **Lock preview** saves the client templates alongside the main prompts. Locking only freezes the main prompts. Closing discards template drafts.

Turning broadcast off hides the rows and stops directing that group. Switch clients to Standalone if they need to run without a broadcasting director. Legacy API prompts that omit the broadcast field retain the previous behavior.

Try these four clients with one director.

| Name | Template | Seed mode |
| --- | --- | --- |
| Hair | `{silver\|black\|auburn}` | derived |
| Light | `__lighting__` | derived |
| Base | `portrait, {{Hair}} hair, {{Light}}, <lora:portrait_xl:0.8>` | inherit |
| Upscale | `fine {{Hair}} hair, {{Light}}, <lora:portrait_krea:0.6>` | offset |

Replace the example LoRAs with installed files. Connect Base and Upscale to their respective branches. Use **text** for the full prompt, or **clean_text** for an encoder and **lora_stack** for PromptEnvy Apply LoRAs. Connect **seed** to a sampler's converted seed input. Leave the internal **snapshot** socket disconnected.

- Client references are case-sensitive and work in client templates. Use unique names like `Hair_Color` without spaces. A missing, duplicate or circular reference reports an error. Ordinary PromptEnvy positive and negative templates retain their existing input syntax.
- Use `{{Main.prompt}}` in an Envyous Client template to insert its Director’s resolved positive prompt. Replace `Main` with the matching Director name. For example, `{{Main.prompt}}, fine detail` appends text for an upscale pass. The client’s [LoRA mapping rules](#model-aware-lora-mappings) can replace or omit any matching LoRA tags in that text.
- Use `{{Main.text}}` for the positive prompt with LoRA tags removed or `{{Main.loras}}` for just its active LoRA tags. Click **+ LoRA** in a client template inside Resolve & Preview, or type `<lora:` in the client template to search and insert a LoRA.
- **derived** hashes the master seed and client name. Renaming changes the derived seed. **inherit** copies the master. **offset** adds seed_value modulo 2⁵³. **fixed** uses seed_value independently, though references can still change. Standalone clients use seed_value and their own template without joining a director.
- Each ComfyUI prompt submission resolves shared values once. Every image in a single batch shares the snapshot. Queue separate prompts to reroll. The preview uses current widget values, so changing seeds or wildcard files before queueing can change results.
- Keep client names and Director settings local. Connected seeds resolve when their upstream nodes run. API submissions must include the director and referenced clients in the prompt. Preview supports up to 256 clients. Use the standard ComfyUI prompt server and keep a group in one graph.
- With local seeds, only a client’s resolved text and seed enter its snapshot. Connected seeds can also add dependencies on referenced clients. Editing Upscale leaves Base's inputs unchanged. ComfyUI decides cache reuse and can still evict results. A fixed seed does not freeze wildcard files or model weights.

#### EnvySeed and external previews

Add **EnvySeed** and give it an identity such as `EnvySeed 01`. PromptEnvy and Envyous Client automatically follow the first available source in the graph. Pick another under **Seed source**, or choose **Local** to use the original seed controls and client modes. A direct seed wire takes priority. The standard INT output can also feed a sampler.

- **🎲 Randomize each time** sets `-1`. Each queue draws one shared value per source.
- **⏸️ New Fixed Random Seed** draws once and keeps the value. You can also type a fixed integer from 0 to 9007199254740991.
- **♻️ Use Last Seed** starts disabled on EnvySeed. While the seed field stays at `-1`, the button shows the latest random draw as soon as the server prepares the queue, even for wireless broadcasts. You do not need to wait for the image to finish. Click it to fix that seed and reset the button until the next random draw. Use this after a random preview to repeat it on the next run.

Editing a broadcast from a receiver changes the source immediately for everyone, even if you close the editor without saving templates. Connected and broadcast clients use the supplied seed directly.

**Resolve** and **Reroll** request a fresh evaluation of connected inputs. The editor shows **External Seed** and compares successive results. A repeated value suggests a fixed source. A changed value could also come from a counter. The source controls whether its value advances. Standard seed controls advance before the preview is submitted. Resolve and Reroll copy the returned seed back to supported writable seed widgets on the connected node, including through simple reroutes. The rgthree Seed node keeps its random (`-1`), increment (`-2`) or decrement (`-3`) mode. Its last-seed display shows the draw used by the preview. If an earlier version left a fixed number in the node, select **Randomize Each Time** once to resume random draws. Read-only outputs and edits made while waiting are left alone.

A connected preview submits a separate ComfyUI queue job for the required upstream inputs, including external seeds of fetched clients. It leaves out downstream generation and saving. Expensive upstream nodes can still run, and the preview appears in ComfyUI history.

#### EnvySeed Repeater

Select an EnvySeed under **Source** and connect the repeater’s **seed** output to a sampler or another integer input. Each repeater follows the same draw as its selected source, including random draws. A direct wire takes priority. Choose **Local** to enter an independent seed.

| Mode | Source seed 42 and offset 5 |
| --- | --- |
| Fixed | 42 |
| Offset + | 47 |
| Offset - | 37 |

**Fixed** passes through the received seed unchanged. The two offset modes reveal **Offset value** and a read-only **Adjusted seed**. Arithmetic wraps modulo 2⁵³. The display shows pending until the first random draw is known.

#### Shared variables

With **Director broadcast** on, expand **Variables** and choose **+ Add variable**. For example, name one `Eyes` and enter `{green|blue|brown}` as its template. Use `{{Eyes}} eyes` in the main positive or negative prompt, a client template, or another variable. Variables can use wildcard files. Only clients can reference other clients. Use unique names across variables, clients and named inputs. Up to 64 variables are supported.

To share an editable part of the prompt, put it in a Director variable named `SharedPrompt`. Use `{{SharedPrompt}}` in the main positive template and `{{SharedPrompt}}, fine detail` in the client template. Both receive the same variable value and can apply their own template text and LoRA mappings.

- **Lock** holds the displayed result across seed changes. **Unlock** returns to the template.
- **Reroll** advances just that variable's random stream. Dependent values update too. Random choices may repeat.
- **Save templates** commits the definitions, locks and rerolls to the workflow. Closing without saving discards variable edits. Use **Restore snapshot** in recorded history to restore these workflow settings.
- Click **Resolve** to refresh wired seeds after fetching clients.

#### Model-aware LoRA mappings

Turn on **Director broadcast** and expand **LoRA mappings**. Add a rule with a name, target family, source LoRA, replacement LoRA, and weight. Set the client’s **Target family** to match the rule. **Default family** is used when the client leaves its target blank.

For example, the Director can keep `<lora:krea2_turbo_distill_8Step_r256.safetensors:1>` in its prompt. Add a rule named `Turbo sub` for **Krea2 Turbo**, with `krea2_turbo_distill_8Step_r256` as the source, `krea2_turbo_ultra_4steps.safetensors` as the replacement, and `0.4` as the weight. Set the client's template to `{{Main.prompt}}`. Its preview and queued text will use `<lora:krea2_turbo_ultra_4steps.safetensors:0.4>`.

Use a relative path when filenames repeat across folders. A replacement can use the same file to change its weight. **Disabled** removes the matching tag for that family. Other families keep the original tag. The Director’s prompt keeps its original literal tags.

**Logical LoRA aliases** still work. Leave **Source LoRA** blank to use a logical name such as `Character` with `{{LoRA.Character}}`. Set **Default family** for the main prompts and clients with a blank target. For example, create three rows with the same logical name.

**Krea2**, **Krea2 Raw**, and **Krea2 Turbo** are separate family choices. Add a mapping row for each variant you use and select the matching **Target family** in the client.

| Logical name | Family | Installed file | Weight | Disabled |
| --- | --- | --- | --- | --- |
| Character | SDXL | XL/alice.safetensors | 0.8 | No |
| Character | Krea2 | Krea2/alice.safetensors | 1 | No |
| Character | Flux | Leave blank | — | Yes |

1. Search the path box with fragments in any order, such as `krea ali`, and choose the installed relative path from the matches. The filenames above are examples.
2. Enter `portrait, {{LoRA.Character}}` in a main or client template. Set **Target family** in the upscale client's row to `Krea2`. Family labels accept custom text and ignore case. Logical names are case-sensitive.
3. Check the resolved previews and choose **Save templates**. Each consumer resolves references using its own target, even when the reference comes through a shared variable or another client. The Flux example produces just `portrait`.
4. Connect each branch's **lora_stack** to **PromptEnvy Apply LoRAs** and its clean text to the encoder. The mapping weight applies to both model and CLIP.

Mapping selects LoRAs only. Choose the family to match the actual checkpoint in each branch. PromptEnvy does not switch checkpoints or verify model compatibility. Missing mappings produce an error, so use **Disabled** to intentionally skip one combination. **Lock preview** freezes the main prompt's resolved tags. Restore templates to remap them.

#### Director snapshots in prompt history

Enable **Record executed prompts** in the PromptEnvy history settings, turn on **Director broadcast** and queue a workflow that executes the main PromptEnvy node. After the job succeeds, open **Prompt History** and expand **Director** on its card. The connected browser reads the submitted job from ComfyUI history. Jobs that execute only clients, older entries and jobs without accessible queue history may have no snapshot.

Review the variable values, client prompts, effective seeds and mappings. **Restore snapshot** prompts before replacing the main prompt pair, recipe, lock state, master seed, variable definitions, rerolls, locks, LoRA mappings and matching client templates, seed modes, seed values and families. The same director name and one active Envyous Client per saved name are required. Missing or ambiguous clients stop the restore before edits. Extra clients keep their own settings but share the restored Director values.

Leave **Lock all recorded variable values** unchecked to restore the original locks. Check it to freeze the recorded values, then unlock individual variables in the editor to try variations. Client text is regenerated from templates on the next queue. The snapshot does not recreate graph wiring, external wildcard files, macro libraries, model weights or sampler settings. Changes to them can change results.

Snapshots are saved with history and included in JSON exports, including client text and relative LoRA paths. Review exports before sharing. When ComfyUI reports a cached main result with different client settings, the new snapshot gets its own entry.

### Standalone image prompt reader for Windows

Download [PromptEnvy.html](standalone/PromptEnvy.html) using GitHub’s **Download raw file** button. Keep the `.html` extension. Double-click the file to open it in a current Edge or Chrome browser. You can move it anywhere or create a desktop shortcut. No installation, server, internet connection or ComfyUI workflow is needed.

Drop a PNG, JPEG or WebP file into the window or use **Choose image**. Choose a source to inspect a template, resolved prompt or grid tile, then copy either prompt or save both as UTF-8 text. **Clear** removes the current image and prompts from the page. The same metadata limitations as the editor apply.

For maintainers, run `python standalone/sync_reader.py` after editing the shared image parser. The offline browser test in `tests/standalone_browser.py` verifies the embedded reader is current.

### Import prompts from an image

Drop a PNG, WebP, JPG or JPEG file onto the open PromptEnvy editor, or click **Import image** to open the local image reader, then **Choose image**. Choose a source, review the two text fields and check the templates you want to replace. **Apply to templates** edits the draft. Use **Resolve** to preview or **Save templates** to commit. Empty fields start unchecked, and **Cancel** leaves your draft alone.

Expand **Embedded workflow · JSON** to inspect the formatted workflow or API prompt, even if a custom node has no recognized prompt fields. **Pop out JSON** opens it in a separate window. Select text, choose **Positive** or **Negative**, then insert at the saved cursor, replace the template, or append. The selection is copied literally, including any quotes or JSON escapes you highlight. Workflow JSON can contain private paths or credentials, so review it before sharing.

- PromptEnvy records offer resolved text and original templates, including individual comparison tiles.
- ComfyUI prompt graphs can supply PromptEnvy node text or positive and negative text from standard sampler connections to CLIP Text Encode. For workflow-only files, individual supported text nodes appear as fallback choices. Custom conditioning chains may be unreadable.
- A1111 generation parameters can come from PNG text, EXIF UserComment or JPEG comments. The settings line is excluded.

The browser reads metadata from files up to 64 MiB. In ComfyUI, the importer also sends the image and extracted metadata to the server to store a reduced WebP preview and metadata in the active profile’s `PromptEnvy/imports.sqlite3`. Imports with identical original bytes share one record. Open **Gallery** to search by filename, hash, or metadata.

Imported text follows normal template syntax when resolved. If an image was re-encoded or shared without its metadata, try the original.

### Saving PNG metadata

Use **PromptEnvy Save Image** in place of Save Image for outputs you want to annotate. Connect the decoded **IMAGE** to **images** and the matching PromptEnvy **metadata** output to **metadata**. Optionally wire the same integer that feeds KSampler's seed to **sampler_seed**. The prompt seed alone cannot identify the sampler seed.

The PNG contains a JSON text field called `promptenvy` alongside ComfyUI's usual prompt and workflow fields. The main node records the submitted templates, resolved positive and negative text, prompt seed, wildcard picks, Director values, family and cleanup settings. Locked runs record the literal text submitted to the node. Review these details before sharing. ComfyUI's `--disable-metadata` suppresses all of these fields.

For individual sweep images, wire Sweep's **metadata** directly to the saver alongside VAE Decode's images. Sweep records include the row, label and configured sampler seed. Connect that seed to KSampler to keep the record accurate.

For comparison sheets, also connect Sweep's **metadata** to Comparison Grid's **metadata**. Pair **grid** with **grid_metadata** to save the column count and ordered tile records, or pair **selected_image** with **selected_metadata** to save just the chosen run. Keep one decoded image per sweep row.

### Comparison grids

Add **PromptEnvy Sweep** and **PromptEnvy Comparison Grid** to a standard text-to-image workflow. Start with the defaults to compare golden hour, soft window light and moonlight on the same bicycle.

1. Connect Sweep's **positive** and **negative** through separate CLIP Text Encode nodes to KSampler. Use the same checkpoint and a latent batch size of **1**.
2. Convert KSampler's **seed** widget to an input if needed and connect **sampler_seed**. Keep both Sweep seeds fixed. ComfyUI runs the sampler once per row with the same noise seed.
3. Connect KSampler through VAE Decode to Grid's **images** and Sweep's **labels** directly to Grid's **labels**. Connect **grid** to Preview Image.
4. Set **select** to the tile number and queue again to get **selected_image** at original resolution and **selected_label** as text. Leave **columns** at 0 for automatic layout.

| Sweep mode | What changes |
| --- | --- |
| wildcard | Put `__lighting__` in either template and enter `lighting` in **wildcard**. Visits up to **count** positive-weight entries in file order. Direct occurrences in both templates share the same value. |
| values | Put `{{variant}}` in either template. Enter one phrase per line in **values**, up to **count**. |
| A/B | Use `{{variant}}` and exactly two nonempty lines. Set the entire positive template to `{{variant}}` to compare complete prompts. Ignores **count**. |
| variations | Generates **count** rows by incrementing **prompt_seed** while keeping **sampler_seed** fixed. Random picks may repeat. |

Sweeps support up to 32 rows. Start small because decoded images stay in memory. Grid also accepts an ordinary IMAGE batch of up to 64 frames without labels. Selection does not record a history vote. Existing history votes compare PromptEnvy seeds and cannot verify sampler wiring.

### Conditional workflow controls

Use **PromptEnvy Condition** to turn a resolved prompt or a Director value into a Boolean and an integer index. Each node evaluates one rule. To skip a face detailer unless the prompt mentions a portrait, wire the graph as follows.

1. Connect PromptEnvy **positive** or an Envyous Client **text** output to the condition's **text** input. Convert the text widget to an input if needed.
2. Choose **text**, **whole phrase**, and enter `portrait` in **query**. This matches “studio portrait” and ignores “portraiture” and LoRA filenames.
3. Connect **matched** to **PromptEnvy Switch · IMAGE**. Connect the detailed image to **if_true** and the original image to **if_false**. Send **selected** to Save Image.
4. Click **Test rule** to preview a local text sample or one directly connected PromptEnvy node using local settings. For clients, upstream links or multiple sources, queue the graph. **Last run** shows the last execution result. The **branch** string carries the same label.

Switches request only the selected input through ComfyUI lazy evaluation. Another output such as Preview Image on the detailed path can still cause that branch to run. Switches also support LATENT, CONDITIONING, MODEL, CLIP, STRING and LORA_STACK. For third-party selectors, set **true_index** and **false_index** to their expected values. **Invert** flips the result before choosing the index.

| Source | Input and example |
| --- | --- |
| text | Use resolved text. LoRA tags are stripped. Text comparisons ignore case. |
| active LoRA | Connect **lora_stack** or supply tagged text. **present** checks for any active entry. **contains** with `Sliders/lighting` searches relative paths. A supplied stack takes priority. |
| variable | Connect **metadata**. Enter the case-sensitive name in **key**, e.g. `Hair`, and compare the resolved value to `silver`. |
| positive / negative wildcard | Connect **metadata**. Enter the list name in **key**, e.g. `lighting`, or leave blank for any list. Tests the recorded picks on that side, up to 32 short pairs. Locked text makes no new picks. |
| model family | Connect **metadata** and compare the configured Director default family, e.g. `Krea2`. This label is user supplied. |
| CLIP-L tokens | Connect **text** and choose **at least** with `76` to detect more than one standard chunk. Uses the local CLIP-L tokenizer independently of preview settings. |
| history matches | Enter the history search term in **key**, or leave blank for all saved entries. Use **at least**, **at most** or **equals** with a whole number. The browser supplies the current user's matching entry count when queuing. Headless requests must supply **history_count** as a decimal string. |

Test results do not record a generation. PromptEnvy metadata now includes resolved Director values, the default family and recorded wildcard picks. Review metadata before sharing.

### Seed and cache inspector

Click **Seed & Cache Inspector** on a PromptEnvy node, choose **Start monitoring**, then close the inspector and queue two jobs. For a controlled test, fix the master seed and change only the Upscale client template between runs. Reopen the inspector when both finish. Choose a **Workflow**, **Run**, and **Compare with** baseline. Filter by **Changed** to see which inputs differ or **Seeds and clients** to review shared seeds.

- **Seed** shows the queued seed, a client’s effective seed and mode, or the client seed feeding a sampler directly. The arrow points to its source node ID. Other linked seed sources show Unknown. Numeric values outside JavaScript’s safe integer range are flagged.
- **Observed** uses ComfyUI events. Cached means the server reported a cache hit. Started means the node began execution, even if the job later failed. Unknown can indicate an unused branch or a missing event. A cache hit alone does not prove the output was consumed.
- Click a column heading to sort. **Sequence** is the observed start order. **Timestamp** and **Execution time** depend on the events available for that run.
- **Input changes** compares queued input signatures, resolved client text, variable values and upstream graph links. Upstream IDs identify branches to investigate. A changed input does not prove why a node executed. Unchanged inputs can still run after cache eviction, file changes or custom node invalidation.
- Monitoring is independent of prompt history recording. Completed, failed, and interrupted jobs are saved when job history is available. PromptEnvy uses ComfyUI’s workflow ID when present and uses the graph’s structure otherwise. Saved runs live in `PromptEnvy/inspector.sqlite3` in the active profile. **Clear live** clears the tab’s live records. To monitor at startup, enable **Start seed and cache monitoring automatically** in ComfyUI settings.
- **Dashboard** shows daily runs, cache hits, node timings, and recurring patterns for the latest 100 saved runs per workflow. Timing and cache totals use completed runs.

### Storage folders and file imports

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

### Portable prompts and profile backups

Open **Resolve & Preview → Transfer**. Both exports produce a versioned JSON file. Choose a file to review the contents before confirming an import. Only import trusted files. New wildcard files are shared with **everyone on the ComfyUI server**. Backups may contain private prompts and filenames.

**Export prompt bundle** collects the two current template drafts, referenced library macros (including nested snippets), and wildcard files referenced by those templates and snippets. It follows nested lists and includes every option, even unselected ones. It leaves out unrelated snippets, history and preferences. **Import and replace draft templates** installs missing dependencies and loads the templates into the editor. Review them, then resolve or save. A conflicting snippet body or wildcard stops the import. The bundle does not recreate graph inputs, Director clients, recipes, seeds or model files.

**Download profile backup** captures the current profile and browser data in one file.

| Included | Details |
| --- | --- |
| History | Prompts, ratings, favorites, tags, saved generation details, image references, A/B votes and vocabulary rules |
| Library and memory | Snippets, persistent project and global entries, readable wildcard files in supported formats |
| LoRA collections | Favorites, stacks, custom triggers and aliases. Aliases still require matching file revisions. |
| Current browser | Saved recipes and recipe bundles, prompt pairs and personal dictionary |
| Optional preferences | Encoder family, token budget, suggestion count, underscore handling, history recording and influence, wildcard watching |

To migrate, install PromptEnvy on the destination, choose the desired ComfyUI profile and storage directories, then open **Transfer** and choose the backup. Check **Restore preferences** only if you want to change those settings, including history recording. Click **Merge backup** and reopen the editor. Existing records win on matching keys. New memory IDs and dictionary words are added. Review the reported wildcard and snippet conflicts. Restoring the same backup again skips duplicates.

Close other editing tabs during transfer. Database changes commit together. If a file write fails, newly created wildcard files are removed. Browser storage is updated separately after the server merge. If it fails, free space and retry. The transfer limit is 64 MiB or the server upload limit, whichever is smaller.

Back up workflow files, model weights and generated images separately. Session memory, caches, thumbnails, hidden files, machine-specific paths, remote dictionary URLs and window layout are excluded. Keep an independent copy of the original installation before a migration.

### Memory

Open **Resolve & Preview → Memory**. The panel opens in Session. Choose a scope before saving, or select an entry and use **Copy to project** or **Copy to global**. Copying preserves the source. Entries with identical names are separate snapshots.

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

### Snippet library and macros

Open **Snippets** on the node or **Library** inside Resolve & Preview. Give a snippet a unique, case-sensitive name such as `studio_light`, enter `soft light, __lighting__`, and click **Save snippet**. Search by name, category or text and mark favorites for quick access.

- **Insert macro** places `{{@studio_light}}` at the cursor. You can also type it directly in either template. Editing the saved snippet affects future resolutions.
- **Insert text** copies the body into the selected prompt. **Append text** places it at the end. The copied body can still contain references to other snippets.
- For a nested example, save `portrait_style` with the body `{{caption}}, {{@studio_light}}, {film|digital}`. Use `{{@portrait_style}}` in the positive template. Macros expand before input substitution, wildcard selection and cleanup. Only template text and nested snippets are scanned for macros. Locked output bypasses expansion.
- **Export JSON** downloads all saved snippets. **Import file** accepts an array such as `[{"name":"studio_light","text":"soft light","category":"Lighting","favorite":true}]`. Existing names are skipped. Invalid entries cancel the entire import.

By default the library lives in the current ComfyUI user's `PromptEnvy/snippets.sqlite3`. Names accept letters A–Z, digits, underscores, dots and hyphens, starting with a letter, digit or underscore. Missing names, circular references and excessive expansion raise errors. Snippets are limited to 16,384 characters each and nesting to 16 levels.

The browser includes referenced definitions with each queue request. These can appear in API exports and image metadata. A shared workflow using live macros needs the matching snippets in the recipient's library. For direct API calls pass the optional `macros` input as a JSON **string** mapping names to bodies, such as `{"studio_light":"soft light"}`.

### Prompt pairs

In **Resolve & Preview → Pairs**, enter a name and choose **Save current templates** to capture both editor templates together. Saving an existing name asks before replacing it. Select a saved pair to review both sides, then choose **Replace both templates**. An empty side clears that template. The seed and cleanup chains stay unchanged. Resolve again to refresh the preview or choose **Save templates** to update the node.

Pairs are local to this browser and server address. **Export JSON** downloads a JSON array with `name`, `positive` and `negative` strings per pair. **Import JSON** accepts up to 8 MiB, skips duplicate names and rejects the whole file if any entry is invalid. Wildcard and macro references remain in the text. Transfer the referenced lists and snippets separately.

### Check prompts

In **Resolve & Preview**, the **Check prompts** count updates as you type. Open it to review findings, then click either phrase to select it in the editor. The checker reads the editable previews when current and switches to the templates after a template edit or when preview is unavailable. Resolve again to check the actual wildcard picks. Connected text that arrives only during workflow execution cannot be checked here.

The browser compares comma-separated and newline-separated tags, ignoring differences in case, underscores and spacing. It flags repeated tags, repeated English words, different weights such as `fog, (fog:1.3)`, and tags used in both positive and negative prompts. Active LoRA paths are compared across both sides, including separate model and CLIP strengths. Disabled and all-zero LoRAs are skipped.

A small set of English phrase pairs flags possible contradictions, mixed styles and similar wording. For example, `day, night` is flagged in a positive prompt. Excluding both in a negative prompt is allowed. Unresolved choices, macros and wildcard expressions are skipped. These are local rules and can miss prose or intentional emphasis. Findings never change text or block generation.

### Cleanup recipes

Use **Resolve & Preview → Manage recipes** to create, test, save and rename recipes and bundles. Assign them to a prompt separately in **Resolve & Preview**.

Every step has a number and a color. **Preview** runs the whole recipe or bundle on your prompt without changing it:

- Point at a step, or edit its rules, to see the text after that step. Added words are filled with the step's color and removed words are struck through. **↵** marks a changed line break.
- **Result** shows the final text, with each change in the color of the step that made it. **Before** shows the starting text. The numbered buttons above the text show each step too, including from the keyboard.
- Each step says how many changes it made, **No change** or **Off**.
- In a bundle, steps inside a recipe are numbered under it, such as **2.1**.
- Use the menu beside **Preview** to test the negative prompt.

![Pointing at step 1 marks the words it replaced](docs/recipe-step.png)

![The result, with each change in its step's color](docs/recipe-result.png)

Use **Pre-preview cleanup** to clean the editable templates as the preview opens. Assign a recipe or bundle to either prompt, or click **Run now** to apply the selected cleanup immediately. The negative selector appears when the node uses a negative prompt. This runs before wildcard and script resolution. Choose **Save templates** to keep the cleaned draft on the node.

1. Create a recipe called **Replacements**. Add **Find and replace**, enter `cloud` and `blue sky`, then save.
2. Click **New recipe** and save **Remove duplicate tags** as **Cleanup**.
3. Click **New bundle**. Add **Replacements**, then **Cleanup**. Name the bundle and save it. Drag entries or use the arrows to reorder. Uncheck one to skip it.
4. Close the manager. In the **Positive prompt** header, use **+ Add cleanup** to append the bundle. For `cloud, blue sky`, the first recipe produces `blue sky, blue sky` and the second produces `blue sky`. The negative prompt keeps its own chain.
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

For API workflows, `recipe` is a JSON string such as `{"positive":[{"type":"underscores"},{"type":"dedupe"}],"negative":[]}`. Set `cleanup` to true. Existing workflows without a recipe retain basic cleanup. The regex step needs the `regex` package, normally installed with Transformers.

### Prompt history and learning

In **Settings → PromptEnvy → History**, turn on **Record executed prompts** to save prompt pairs, templates, seeds, cleanup settings and timestamps. Recording starts off. The browser saves results when it receives a PromptEnvy execution event. Previewing, editing and headless API calls without a connected editor do not record entries. A cached result uses its existing run ID.

After a successful job, the connected browser checks ComfyUI job history for the recorded run. Reopen **Prompt History** after completion to see searchable model and LoRA names and links to saved images. PromptEnvy follows downstream connections and reads literal `ckpt_name`, `unet_name` and `lora_name` inputs from those nodes and their dependencies. Merged branches can show several loaders. Custom loaders and dynamically supplied names may be missing. These details are informational and restoring text leaves the workflow loaders unchanged.

The **CLIP** line lists text encoder filenames from connected CLIP loaders, including multi-encoder loaders and matching Director client branches. **Embedded** identifies the checkpoint supplying CLIP when a separate encoder filename is unavailable. These names come from graph connections, independently of the token counter setting. Custom switches, dynamically supplied filenames and inactive paths can make the list incomplete or include unused encoders. The dashboard lists recorded encoders under **Setup → Text encoders**.

Each entry can include up to 64 names per category and 64 output image references. Available temporary output previews can be archived as reduced WebP copies in the history database. JSON exports include image references. If job history is unavailable, the prompt record still works.

The history search bar and dashboard filters stay pinned while you scroll. Open **Prompt History** on a node to search across entries for the current ComfyUI user. Check Favorite, choose a rating or enter tags, then click **Save**. Click a thumbnail to open the available image. For batches, use the arrows to choose an output. Select **Compare** on two entries, even across pages, to see images, seeds and prompt text side by side. Each column has independent batch controls synced with its history card. Narrow windows stack the entries. Missing images leave the text available. **Remove image** detaches the selected image from its history entry. **Delete** removes an entry after confirmation.

- **Use exact text** locks both resolved prompts on the current node.
- **Use templates** restores editable templates and the recorded seed. The current workflow supplies connected inputs.
- **Reroll** restores templates with the next seed. None of these actions queues a generation.

When two entries have the same PromptEnvy seed, choose **Prefer A** or **Prefer B**. Switch sides or use **Clear preference** at any time. The choice follows the prompt pair even if you reverse the comparison order. It applies to the whole run, including every batch image. Matching prompt seeds do not guarantee matching sampler seeds or model settings. Different seeds still support visual comparison.

Preferences stay in the local history database and are excluded from JSON exports. Deleting either entry removes its comparison. Winning at least one comparison gives an entry one extra autocomplete boost, regardless of win count. Votes leave ratings and favorites unchanged.

**History influence** ranges from 0 (off) to 100. Increasing it boosts frequent tags and combinations in the latest 20 entries across nodes, separately for positive and negative prompts. Favorites and ratings of 4–5 get extra weight. Ratings of 1–2 are skipped. This control is independent of recording and the existing in-memory suggestions.

By default the database is stored in plain text within SQLite at `PromptEnvy/history.sqlite3` under the ComfyUI user directory on the server. Users sharing a ComfyUI profile share its history. Turning off recording keeps existing entries. History records node results even if downstream image generation fails.

### Community embeddings

Collect well-loved prompts for a whole model family, choose which ones count, and train a small embedding that suggests wording as you type. Open **Resolve & Preview → Suggestions → Community** beside either template.

![A collection of made-up prompts with images, reactions and buttons to promote, use less or leave out each one](docs/community-gallery.png)

1. **New collection.** Pick a **model family**, such as Krea2, which covers Krea 2 and Krea 2 Turbo. PromptEnvy preselects the family of your workflow. Add up to 8 Civitai tags if you want a subject, such as `portrait`. Results must have every tag, so one or two give a larger collection.
2. **Collect prompts.** Choose how many images to search, up to 4,000, by **Most collected** or **Most reactions**. Images without a prompt are skipped. **Stop** keeps what was found, and **Collect 1,000 more** continues from there.
3. **Gallery.** Browse the images behind the collection with their reactions, creator and prompt. Click an image to open it on Civitai: civitai.com for PG, civitai.red for higher ratings. **▲** makes a prompt count three times in training, **▼** a quarter, and **✕** leaves it out. Click again to undo. Filter by vote, search the prompts, or drag **Size** for larger images. PromptEnvy remembers the size. Rest the pointer on an image for a much larger view, then press **S** to save the original or Esc to close it. S types normally while you are in a text box.
4. **Train embedding.** Takes a few seconds on the CPU and downloads nothing. It needs at least 50 different prompts. Around 300 is workable, and results improved little beyond 1,000 in testing. Train again after voting or collecting more.
5. **Analytics.** Shows what the embedding learned and how it changes your suggestions. See below.
6. **Training vaults.** Click **☆** on a prompt to save it to a vault. The menu beside the search chooses which one, and the first ☆ creates **Favorites**. You can also drag an image onto a vault in the sidebar, or onto **+ New vault** to start one with it. See below.
7. **Explore.** Type a phrase to see the ones used most like it, and click a neighbor to follow it.
8. **Use for suggestions.** Turns the embedding on for positive prompts in this browser. The one in use is bold with an **In use** badge. See [Community suggestions in the editor](#community-suggestions-in-the-editor).

![The phrases closest to “crashing waves” in a trained example](docs/community-explore.png)

![Resting the pointer on a thumbnail opens a much larger view beside it, with the save shortcut underneath](docs/community-zoom.png)

#### Analytics

![Analytics for a made-up collection: four summary numbers and suggestions for a phrase, split between your history and the community](docs/community-analytics.png)

Opens first for a trained collection.

- **The four numbers** show how many prompts it studied and from how many creators, how much your promoted and vault prompts steer the training, how much of its common wording is new to you, and how much say it has in your suggestions.
- **Try it** takes any phrase or prompt and lists what would be suggested next. Move the balance slider and the list changes as you drag. Each bar shows how much comes from your history and how much from the community. As the order changes, a row that rises or appears flashes green with **▲**, and one that sinks flashes red with **▼**. The right column compares it with your history alone: **New**, or the place it had. Wording that was pushed out is listed underneath. It works before you turn the embedding on, and saves nothing except the balance.
- **Is it any good?** compares it with always offering the most common wording.
- **How your style differs** lists phrases the community uses more than you, and the ones you use more.

![Phrases the community uses more, beside phrases you use more, with the share of prompts for each](docs/community-style.png)

#### Training vaults

![A vault of saved prompts, with buttons to vote on each one or remove it](docs/community-vault.png)

A vault keeps favorite prompts from any collection or model family. Click ☆ or drag images onto it, including from one vault to another.

![Dragging a gallery image onto a vault, which lights up in the sidebar](docs/community-drag.png)

Make as many as you like with **+ New vault**. You can use one in two ways:

- **Add it to other trainings.** Open a collection and check the vault under **Also train with**. Its prompts count as promoted, unless you vote them down inside the vault. A prompt you left out of the collection stays out. When a vault changes, collections that use it say **Train again**.
- **Train it on its own** once it holds 50 different prompts.

Vaults keep their own copies, so they stay complete when you delete the collection the prompts came from. **Remove** takes a prompt out of a vault.

#### Merge collections

**Merge collections…** combines two or more searches, vaults or earlier merges into a new collection. Your votes come along, and an image found twice counts once and keeps its first vote. The originals don’t change. A merged collection cannot collect more, so extend the originals and merge again. If the prompts come from more than one model family, the embedding is labeled **Mixed**, works with every model and suggests no LoRAs.

**What the score means.** Training sets aside one creator in five, shows the embedding the first half of their prompts and counts how many of its 6 suggestions appear in the second half. The second number does the same with the most common wording, which is hard to beat. In a test on 3,257 public Krea2 prompts, the embedding averaged 1.5 to 1.9 of 6 across three splits, against 1.3 to 1.7 for common wording. It measures wording, not image quality. No score appears when there are too few creators.

**Maximum rating** defaults to PG and includes every lower rating. PromptEnvy remembers it in ComfyUI settings and applies it to new collections, the gallery and Civitai micro-scripts. Lowering it hides higher-rated images in the gallery but does not remove them from a collection or its embedding.

**Civitai account** takes an optional read-only API key, since anonymous results are limited. Use it only on a trusted local or HTTPS ComfyUI server. A key typed here lasts until you leave the form. To fill it in every time, save **Civitai API key** under **Settings → PromptEnvy → Community**, which may be readable by anyone with access to that profile. Collections made with different keys stay separate.

**What is sent and stored.** Nothing is requested until you click **Collect**. It sends the family, tag numbers, order and rating to [Civitai's images endpoint](https://developer.civitai.com/site/reference/images), at most one request per second, with a one-minute pause if Civitai asks for it. Opening the gallery loads thumbnails from Civitai, and resting on one loads a larger copy. Your prompts, files and history are never sent. `PromptEnvy/community.sqlite3` in your ComfyUI profile keeps each image's ID, address, creator name, prompt, reactions and LoRA versions, plus your votes and the trained embedding. API keys are not stored there. The file is excluded from profile backups. **Delete…** removes a collection or vault after asking.

### Rewrite highlighted text

In **Resolve & Preview**, highlight words in a positive or negative template or editable preview. Choose **Model** to discover and select a local chat model. Choosing a chat model in the Local AI playground also sets this browser’s default. For fast repeated edits, try a non-thinking 4B chat model kept loaded in Ollama or LM Studio.

Choose **Rewrite**, **Expand**, **Condense**, **Alternatives** or **Custom**. Custom instructions can be saved in your ComfyUI user profile. Ctrl+Shift+R requests Rewrite while text is selected if the browser passes the shortcut through. Use the toolbar if your browser reserves it for reload.

Review the original and suggested text with full-prompt replacement token estimates. **Replace** changes the selection, **Append** inserts a comma and the suggestion immediately after it, and **Regenerate** retries. Cancel leaves the prompt alone. Use Ctrl+Z for native text undo in Chromium. Preview changes also support the editor’s Undo button.

Selecting text alone sends nothing to the model. Rewrites send only the selected prompt text by default. Enable **Let the model read the text around it** in Zen to send up to 240 characters on either side for context. The option resets when you leave Zen. Check server forwarding before using private text. Include entire LoRA tags, wildcards, variables and weighted groups when highlighting. PromptEnvy masks these expressions in the selection and rejects missing or reordered placeholders. Append is hidden for protected selections to avoid duplicating them.

#### Zen

Zen puts your text, images and instructions on the left and the result on the right. Narrow windows stack them.

**Choose a model** with the button at the top. It opens a dashboard of your GGUF files, model folders and ComfyUI text encoders, grouped by family. Click a model to choose it and see its details. **Can’t write text** holds embedding models and other formats that Zen is unlikely to run. Use **Models from** to list Ollama, LM Studio or llama.cpp instead. **Run on** sets CPU, partial GPU or full GPU for GGUF, and **Encoder type** is remembered separately for each ComfyUI encoder. **Rescan** looks for new files. **Use for scripts** saves the model as the default for local script calls. The selection menu uses the same dashboard.

- **What it’s good at** — A general note about the family, plus labels from the file, its name and its Hugging Face tags. Models marked **Sees images** can read reference images now. **Needs a projector to see images** means the mmproj file published with the model is missing. Badges on each row show quantization, MTP, vision, thinking you can switch off, reasoning that is always on, and tool calling. Hover one for an explanation. Thinking and tool badges come from the model’s chat template, so a file without one shows none. Zen itself doesn’t use tools.
- **Speed on this computer** — Average time per reply, tokens per second and loading time, kept separately for speed tests, text, images, Thinking and device. Finished replies from Zen, Local AI and scripts count. **Test speed** loads the model, warms it up, then times the same request with a reply of up to 128 tokens. Rows show tokens per second when known, preferring a speed test. Servers such as Ollama are not timed.
- **📊 Analytics** — Compares writing speed, reply time and loading time for the models shown, so choose a family or search to narrow it. Bars rank the models, and lines on a bar mark up to 30 recent runs. The scatter chart compares speed with file size. Color shows whether a model ran on the GPU, in ComfyUI or on the CPU. Everyday replies differ in length, so use speed tests to compare models. **Test models** runs the missing speed tests one at a time and skips model folders, which run on CPU. **Stop testing** or closing the dashboard ends it.
- **Average reply length** — In words and characters, counting only finished answers and not thinking. Speed tests are left out because their length is capped. The text isn’t kept. Compare models under **📊 Analytics › Reply length**.
- **Average think time** — How long a thinking model thinks before it answers, by level, and how often it had to be stopped at the limit. Compare models under **📊 Analytics › Think time**.
- **Hugging Face** — **Look up** hashes the file on your computer and searches huggingface.co by its file and folder name. It accepts only a repository that lists the same SHA-256, then shows its licence, downloads and an excerpt from the model card. A quantized model shows the original model’s description when one is available. The file, its hash and your prompts are never sent. Model folders are matched by their first weights file. **Look up all** checks every model without a saved result. Nothing is looked up until you click.
- **Vision tensors** — How many tensors in the file have “visual” or “vision” in their names. For GGUF models this counts the matching projector file. Quantized files can store extra tensors per layer, so compare counts only between files in the same format.
- **Lock and Delete** — **Delete…** asks first, then moves the model to the Recycle Bin on Windows. On other systems it deletes permanently, and the question says so. Click **Unlocked** to lock a model. The server refuses to delete a locked model, one that is generating, or a folder that also holds other models. A lock applies only to deletion in PromptEnvy. A GGUF model’s projector file is kept.
- **Filters** — Check abilities, such as Sees images or Thinking, and file types, such as GGUF. Models must have every checked ability and match any checked file type. The charts, speed tests and prompt tests use the same filters.
- **🔔 Didn’t follow instructions** — Appears under a Zen reply. It saves the reply, the exact messages sent, the settings and a reason. Zen counts every finished reply by its settings without saving the text, so **📊 Analytics › Error rate** can compare models, instructions, temperature, Thinking and more. Click 🔔 again to remove a record. Only you decide what counts as an error.
- **📊 Analytics › Prompt tests** — Saves prompts with the result you expect and runs them on the models shown, with the temperatures and Thinking modes you choose. An embedding GGUF, such as `bge-small-en-v1.5`, scores each reply by cosine similarity to the expected result. Similarity measures meaning, so ⚠ separately marks replies that seem to add text such as “Here is…”. Use **Load file…** for a JSON list: `[{"name": "", "system_prompt": "", "instructions": "", "prompt": "", "expected": ""}]`. Name and system prompt are optional. Editing a test clears its results.
- Double-click a bar, dot or card in Analytics to open that model’s details.
- **A−** and **A+** change the dashboard’s text size.

Speeds, hashes, lookups and locks are saved in `user/local_models.sqlite3` in the PromptEnvy extension folder. Delete that file to clear them.

Resize Zen from the lower-right corner. Zen follows **Remember window size** and **Remember window placement** independently of the compact toolbar. Drag the full title bar to move the window, including partially off-screen. Double-click it to recenter. Zen also remembers the heights of its text boxes. If the browser is too small for the saved position, windows move into view and return to their place when there is room again. In the dashboard, search all families with space-separated fragments in any order. For example, `q4 qwen 8b` matches a path containing all three fragments. Press Enter to choose the first match. The Local AI chat, comparison and embedding pickers support the same search. **Runs** makes 1–8 sequential requests. Zen Alternatives runs at least three independent requests with one seed per choice. Incomplete replies are skipped and reported. Text appears in the result as the model writes it. **Cancel** stops the model and keeps it loaded.

**Thinking** in Zen and Local AI requests reasoning from compatible models. In Zen, the slider sets how long a model may think: **Light** (512 tokens), **Medium** (1,536), **Heavy** (4,096) or **Cram session** (12,288). At the limit, GGUF models, model folders and ComfyUI encoders stop thinking and answer from the thoughts they have. Local AI and prompt tests use Medium. Servers such as Ollama get the extra tokens but can’t be stopped early. The allowance is added to Max length and increases native context if necessary, so higher levels take longer, use more VRAM and may reload the model. The checkbox is off for models that can’t think and stays on for models that always do. Thoughts appear in their own collapsed box above the result, with a word count while the model thinks. Zen remembers whether you keep it open, and it follows the previewed choice. Replace and Append use only the final answer. Providers that do not expose reasoning have no panel. If a reply is cut off, cancelled or rejected, Zen keeps what was written and says why, but only a finished reply can be applied. If the answer itself is cut off, increase Max length in Generation settings.

**AI seed** is independent of workflow seeds. Check **Random** or enter -1 to draw a new starting seed on every generation. The AI seed field shows the actual starting value. Uncheck Random to reuse it, or type a fixed seed from 0–2147483647. Each run increments the seed and wraps to zero. Each card and its preview show the run seed. Seeded wording variation is on by default. When sampling, it uses the seed to choose a phrasing hint alongside the model’s sampler. Disable it under Generation settings to keep the instructions identical across seeds. Repeated wording is flagged on the card. Fixed seeds can help reproduce a result with the same backend and settings. Turning off **Sample** requests greedy decoding, which can produce duplicates.

**Generation settings** controls generated length in tokens, temperature, top K, top P, min P, repetition and presence penalties. Minimum length suppresses the GGUF end token, but other stop sequences may still end output. External servers receive seed, temperature, max tokens, top P and presence penalty, with support depending on the server. MTP and reusable inference state are unavailable. Zen saves sampling settings in this browser.

Highlight a phrase in Resolve & Preview and choose **Zen**. The larger, resizable workspace shows an editable **Your text** draft beside the result. Edit that draft before generating, or click **Apply text** to replace the original selection directly without AI. Surrounding text stays intact; closing Zen discards unapplied edits. Editing the draft clears previous generated choices. You can also switch between **Zen** and **Compact** after generating to review the same suggestions.

Choose a template such as **Cinematic**, **Prompt tags** or **Natural language**, or type your own instructions. **Save preset** stores instructions in your ComfyUI profile under `PromptEnvy/ai_presets.json` by default. Instructions support multiple lines without a PromptEnvy character cap. Model context and server request limits still apply.

**Save system prompt** writes the custom system prompt to `PromptEnvy/ai_system_prompt.txt` in the active ComfyUI profile by default. Zen shows the full path after saving. The previous saved copy is kept as `ai_system_prompt.txt.bak`. An existing browser-stored prompt appears as a draft until you save it to the profile.

**Debug** shows the latest batch of model inputs, including system instructions, protected placeholders and any surrounding text you enabled. It shows messages before backend chat formatting and tokenization. The debug view stays in memory for this editor session.

Click **Generate** or press Ctrl+Enter in the instructions box. **Alternatives** requests at least three versions. Hover over a choice to preview it and click to keep it selected. Moving away from the choices restores the selected result.

**Replace** and **Append** use the selected result.

### Zen reference images

To use an image inside a workflow instead of by hand, see [Envy Image Traits](#envy-image-traits).

#### ComfyUI Text Generation with safetensors

Click **Vision** and open the model list. Under **ComfyUI text encoders**, choose one marked **sees images**, such as `qwen3vl_4b_bf16.safetensors` with **krea2** on a recent ComfyUI build. Keep **Use default template** enabled. Attach one to four images, select **Describe image** or supply instructions, and click **Generate**. No GGUF projector is needed.

Every ComfyUI TextGen request, including text-only Zen and `{local.textGen(...)}`, runs in a separate Python process. The first request loads the encoder, which needs enough free VRAM alongside ComfyUI. Later requests reuse it while it stays loaded. A failed request never retries inside the server. **Force eject** stops the worker. Zen requires an idle workflow queue. Scripts can run within their own queued workflow.

With references attached, Zen refuses to generate if the tokenizer omits image tokens. Debug shows the image dimensions and encoder type.

#### GGUF

1. Place a vision-capable GGUF and its matching **mmproj** GGUF together in a dedicated directory such as `ComfyUI/models/LLM/Qwen2.5-VL/`. Keep `mmproj` in the projector filename. Text-only models cannot interpret images.
2. Click **Vision** next to a prompt field, including an empty field, or open **Images** inside Zen. Choose a GGUF marked **sees images** in the model list.
3. Add up to four PNG, JPEG, WebP or GIF references by file, drop, clipboard or direct public image URL. The ComfyUI server downloads URLs. Auto reads each projector’s type and width to find one built for the model, preferring one beside it. Older projectors without this information need to be the only one beside the model. Otherwise click **Rescan** in the model list and choose the file under **Advanced image options**.
4. Choose **Describe image**, **Extract style**, **Extract subject**, **Merge references**, **Reverse prompt**, **Compare prompt** or custom instructions. Generate, review and choose **Replace** to insert at the cursor or replace the selection.

Auto recognizes Qwen2.5-VL by filename, Qwen3-VL and Qwen3.5 by filename or model type, and tries generic MTMD when a dedicated handler is unavailable. Select a handler manually for renamed models. Select LLaVA 1.5 or 1.6 explicitly. Run the existing `native_ai.py --check-gpu` or `--check-gguf` diagnostic to list handler classes. Model architecture, projector and chat template support depend on the installed llama-cpp-python build. Version 0.3.19 lacks the generic MTMD handler. No automatic backend upgrades are performed.

Images are converted to JPEG and sent to the ComfyUI host for local inference. Zen keeps attachments in memory until you leave Zen. Debug shows dimensions, handler and projector. Lower **Max edge** or use fewer images if context or VRAM runs out. Zen requests at least 4,096 context tokens per attached image.

#### Optional private Qwen vision backend

**Default GGUF** uses your existing CPU or GPU backend. If it already provides the Qwen handler you need, no additional install is necessary. **Private · JamePeng** uses a separate Python package directory. **Auto** uses that directory for Qwen3-VL and Qwen3.5 images when configured. Qwen3.5 text also uses it, because older builds cannot load that model. Other text-only runs use your normal backend. Debug shows the actual handler, backend and version after a successful run.

For Windows portable, choose a [JamePeng wheel](https://github.com/JamePeng/llama-cpp-python/releases) compatible with your embedded Python, GPU, CUDA and driver. From the portable root, substitute your downloaded wheel path below and use a fresh target directory. Skip the pip line if you already have the fork in a separate directory and point the setup command there.

~~~powershell
$py = ".\python_embeded\python.exe"
$node = ".\ComfyUI\custom_nodes\ComfyUI-PromptEnvy"
& $py -m pip install --no-deps --target .\envy_vision "C:\Downloads\YOUR_WHEEL.whl"
& $py "$node\native_ai.py" --set-vision-backend .\envy_vision --gpu
~~~

The probe checks initialization, Qwen handler availability and GPU offload before writing `user/gguf_vision_backend.txt` in PromptEnvy. Omit `--gpu` for CPU builds. A successful probe does not guarantee compatibility with a particular model or projector. Select **Default GGUF** to bypass the private build. No weights are downloaded.

To inventory existing safetensors without loading weights, run the following from the same PowerShell session.

~~~powershell
& $py "$node\vision.py" .\ComfyUI\models\text_encoders
~~~

The report counts common vision tensor names per file and flags missing nearby configuration files. Shards may contain only part of a model. Use the ComfyUI Text Generation engine to try supported vision encoders.

### Native model status and Force eject

GGUF and ComfyUI TextGen models stay loaded for five minutes after a request, so the next one skips loading. Change this in **Settings → PromptEnvy → Keep local model loaded**. Use 0 to unload right away. **Free VRAM** in the status row unloads the model now. Queueing a workflow, choosing another model or changing its context or GPU layers also unloads it. Only one model is kept at a time.

The rewrite toolbar and Local AI panel show the active native model, elapsed seconds, CPU or requested GPU layers, and progress through loading, generating or embedding, and unloading. Open **Model** in the toolbar to choose CPU, Partial GPU with a layer count, or Full GPU. Use Full GPU with a GPU-enabled llama-cpp-python build and enough free VRAM.

**Force eject** stops the displayed PromptEnvy native worker and discards its result. Wait for **Idle** before retrying. Text appears as it is generated. **Cancel** or closing the panel stops the model within about two seconds and normally keeps it loaded. Ollama, LM Studio and llama.cpp servers show text only when finished and may keep running after you cancel. The worker is shared across users of the ComfyUI host, so check which job is active. Ejection leaves image generation models and external inference servers alone.

### Local AI playground

Open **Resolve & Preview → Suggestions → Local AI** on either side. **ComfyUI folders** scans automatically when opened. Expand **Model folders and backends** to see scanned roots, missing paths and access errors. Discovery works without loading weights or starting another server.

#### Native model files

PromptEnvy searches ComfyUI’s models directory and registered model roots (including extra model paths, excluding custom nodes and configs). For additional locations, copy [ai_paths.example.txt](user/ai_paths.example.txt) to `user/ai_paths.txt`. Add one absolute folder per line, such as `D:\Models\LLM`, then click **Discover models**. Nested directory links are skipped. A linked folder can be added explicitly as a root.

- **GGUF** needs the optional `llama-cpp-python` package in ComfyUI’s Python environment. For Windows portable, run the following from the folder containing `python_embeded` and restart ComfyUI. Use a compatible GPU wheel instead if you want offloading.
  ```powershell
  .\python_embeded\python.exe -m pip install --only-binary=llama-cpp-python --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/cpu llama-cpp-python
  ```
- **Hugging Face** uses the local Transformers and PyTorch installation on CPU. Choose a complete directory with `config.json`, tokenizer files and `model.safetensors` or its shard index. Chat requires a supported causal language model and chat template. Ranking uses mean pooling. Custom Python model code is disabled. Individual ComfyUI text encoder files are insufficient.
- **Role labels** are filename hints. Both pickers show all candidates with likely matches first. Image generation GGUFs, unsupported architectures and incomplete models may appear but cannot perform these tasks.
- **Context** defaults to 2,048 tokens. **GGUF device** defaults to CPU. Choose Partial GPU with a layer count or Full GPU with a GPU-enabled build. Start small if image models are already loaded. Native requests keep one model loaded at a time. Timings include loading.

Use trusted model directories only. Any user with access to this ComfyUI instance can see scanned paths and run these models.

#### External inference servers

Alternatively, start an OpenAI-compatible server on the same machine as ComfyUI. Select a provider and click **Discover models**. These providers list only served models and need no additional PromptEnvy dependencies.

| Provider | Default port | Optional server environment variable |
| --- | --- | --- |
| Ollama | 11434 | `PROMPTENVY_OLLAMA_PORT` |
| LM Studio | 1234 | `PROMPTENVY_LMSTUDIO_PORT` |
| llama.cpp | 8080 | `PROMPTENVY_LLAMACPP_PORT` |

1. Review the prompt and candidate tags. The panel starts with up to 32 recommendations from enabled sources. You can enter your own comma-separated tags or leave them blank for expansion.
2. Optionally select an embedding model and click **Rank tags**. This reorders candidates by cosine similarity to the prompt and displays the top eight scores. You can switch servers and rediscover models without losing the tag order.
3. Select a chat model and optionally a second model on that server. **Expand prompt** sends each the same prompt and first eight tags in sequence. Results show elapsed request time and output tokens when reported. Loading time may be included.
4. Edit a result and click **Replace template** to apply it to that side. Check LoRA weights, wildcards and macros before resolving. Closing the panel discards drafts. A running request may finish on the provider after closing.

The ComfyUI server connects to `127.0.0.1` using `/v1/models`, `/v1/embeddings` and `/v1/chat/completions` without authentication. Each model must support its selected endpoint. For llama.cpp, serve an embedding model with embeddings enabled for ranking. Short, non-thinking chat models work best with the 512 output token limit. The provider manages VRAM and model unloading.

**Server privacy** — external discovery requests only model IDs. Ranking and expansion send the visible prompt and candidate tags to the selected server. Check provider logging and cloud forwarding before using private text. Anyone with access to these ComfyUI routes can request inference, so use a trusted installation.

### Train personal suggestions

Open **Resolve & Preview → Suggestions → Personal → Train personal** beside either template. Repeat on the other side to train it separately. This is independent of the recent-history slider. Type a tag prefix or press Ctrl+Space. Suggestions and autocomplete tooltips label personal frequency, overlap and learned similarity separately from community wording. The preference multiplier is the average weight of distinct sets containing the proposed tag.

Training uses the newest 500 eligible runs across models in the current history database. Ratings of 1 or 2 are excluded. Each distinct tag set starts at weight one, with one extra point each for a favorite, a rating of 4 or 5, and winning at least one comparison. Duplicate sets keep their highest weight. A tag must recur in distinct sets. At ten or more sets the trainer also attempts weighted embeddings on the CPU. When evidence is sparse, the Personal section explains why only statistics are available.

Training runs on the ComfyUI server without external calls. Only the selected node and side use the resulting index in this browser session. **Personal training influence** defaults to 50 and zero mutes it. **Forget personal** discards the index without deleting history. Reloading the page, editing or deleting history, importing history, restoring a profile or changing comparison votes in this tab clears personal indexes. Retrain to include new runs or changes made elsewhere.

### Community suggestions in the editor

![After a comma, the menu mixes wording from your history with wording from the community, shown in blue](docs/community-suggestions.png)

With an embedding in use, [next words and phrases](#next-words-and-phrases) and the **Suggestions** panel add wording that goes with your positive prompt. Community wording is marked in blue in the menu. Hover it to see which part of your prompt it goes with.

The slider in the Community window, also **Personal ↔ community balance** in settings, sets roughly how many of the suggestions for a new part of the prompt come from each side, from 100% your history to 100% community. It starts at 50%. An embedding pauses when the workflow's model belongs to another family, unless it is Mixed. Negative prompts always use your history alone. Typing makes no Civitai requests.

Suggestions also checks the ten LoRA versions used most in the collection against installed files matched by SHA-256 in the LoRA browser. Known family conflicts are skipped. Click one to insert the average weight people used, or 1 when none was recorded. Check compatibility before generating.

### Contextual suggestions

Set **History influence** above zero, then open **Resolve & Preview → Suggestions** beside either template. Click a suggestion to append it to that side. This uses the same local history signal as tag autocomplete. Hover a history-backed autocomplete entry for its evidence. No language model or external lookup is involved.

- The panel checks the last 20 recorded entries. It counts distinct runs containing each simple tag on the selected side, skips ratings of 1–2 and omits tags already present. “Liked” counts runs with a favorite, a 4–5 rating or an A/B win. The counts describe your history, not a prediction of quality.
- A shared prompt tag or connected input tag boosts a run's contribution. The reader checks referenced `caption` and `input_1` inputs and applicable PromptEnvy Input chains for literal text widgets. It cannot see text generated only during execution.
- An exact checkpoint or UNet path match gets a larger boost than a family match. Runs identified solely with a different recognized family are skipped unless the exact model matches. Unknown models remain eligible.
- The editor follows downstream links to sampler or guider model inputs and looks for a single checkpoint or UNet. Multiple detected models are shown as ambiguous. The active Director default family takes priority over filename hints. Unusual loaders, custom routing and runtime switches can make detection incomplete. Check the indicated model before relying on the suggestions.

### Prompt dashboard

Open **Prompt History → Dashboard** to see what your recorded prompts are made of, including imports. Pick the last 7 days, last 30 days or all time, and positive or negative prompts. It reads up to the latest 3,000 runs and says so when there are more. Everything is worked out on your computer from the history you already have. Use **Refresh** after more runs.

![The Words page listing phrases, words and tags with what usually comes next](docs/dashboard-words.png)

- **Overview** shows runs, different prompts, different words and days used, a chart of runs per day (UTC) and your latest images. Rated images come first. All time charts the last 30 days.
- **Words** lists your most used phrases, words and comma-separated tags. Choose a phrase or word to see what usually comes next and what it is **often paired with**: "57% vs 40%" means it is in 57% of prompts with that word and 40% of all prompts. Phrases have two to six words, appear in at least two different prompts and work for sentences as well as tags. Weights, LoRA tags and very common words such as "the" are left out. Repeated runs of one prompt count once for phrases and words. Tags count every run.
- **Learning** shows how [predictions](#next-words-and-phrases) improve as history grows. It hides your newest tenth of prompts, learns from more and more of the older ones, then counts how often the right next word is offered after two typed letters. It uses all recorded prompts and templates in the latest 3,000 runs, whatever period is chosen, and needs 20 different prompts.

  ![The Learning page with a bar for each step of history learned](docs/dashboard-learning.png)

- **Setup** lists the models, LoRAs, text encoders and wildcard picks you use most. Model and LoRA lists cover both prompt sides.
- **Try wording** checks a draft for repeated tags and possible replacements. See [Explore wording](#explore-wording).

**Rank by → Most liked** appears once a run in the period is a favorite, rated 4–5 or an A/B winner. Counts describe what appeared together, not the effect of a word.

New unlocked runs record the selected wildcard list lines before nested expansion and cleanup, up to 32 per side with names and lines up to 128 characters each. These selections travel with history JSON exports. Older or locked runs have no inferred picks.

### Explore wording

Drag the lower-right corner of **Prompt History** or **Dashboard** to resize. Each remembers its own size and position in this browser. Double-click the header to center it.

In **Resolve & Preview**, click **Wording** beside a template or editable preview to check that field against up to 1,000 recent history entries on the same prompt side. Underlines mark phrases with suggestions. Each choice shows the proposed change, supporting context and before/after token counts when available. Click a choice to apply it or **Dismiss** to keep the text. Changing a template requires resolving again. A preview edit leaves the template intact and supports **Undo**. For templates containing wildcards or other syntax, check the resolved preview if it contains plain text.

Choose **Explore wording** on a history entry or paste plain comma-separated text into **Dashboard → Try wording**. Select the period and positive or negative side, then click **Find alternatives**. **Try in draft** lets you review a change and run the analysis again. **Copy draft** copies the result. Closing discards the draft and leaves history and workflow prompts unchanged.

PromptEnvy checks for repeated tags and compares the surrounding tags of phrases in the latest 1,000 runs for the selected period. For example, if both “early morning light” and “dawn” appear alongside “forest” and “river” in separate prompts, it can suggest exchanging them. The local comparison uses cosine similarity of tag co-occurrence counts, requires two shared tags and excludes phrases seen together. Similar contexts can include opposites. Review the wording before using it.

Up to three candidates are compared using full prompt counts from the selected text encoder. If the tokenizer is unavailable, suggestions remain visible without savings estimates. Repetition can affect emphasis. Analysis accepts up to 64 plain phrases of 96 characters each. Use resolved text for prompts with wildcards, weights or other syntax.

### Personal vocabulary

Open **Wording → Vocabulary** in the editor or **Dashboard → Try wording → Vocabulary**. Choose the positive or negative side, enter an original phrase and an alternative, then select **Save rule**. These rules work with recording disabled and no existing runs.

For example, save **boy → man** as a positive rule. Type `There was a boy` and click **man** or press **Tab** to change just that word without adding a comma. Continue typing to leave the text unchanged. In **Resolve & Preview**, click inside an underlined phrase to see its alternatives, or click **Wording** to review them. The match also works in `There was a boy working on a car` and skips `cowboy`, LoRA tags and wildcard names.

- **Prefer** prioritizes a replacement, for example “early morning light” → “dawn”.
- **Synonym** offers an additional alternative without giving it priority.
- **Hide** suppresses that specific replacement. The reverse direction stays independent.

You can also choose **Prefer** or **Hide** directly beside a suggestion. Select a saved rule in Vocabulary to change its preference or remove it. Matching ignores case and treats underscores as spaces. Each phrase must be plain text up to 96 characters. Applying suggestions always requires an explicit choice.

Rules live in the current ComfyUI user's history database. **Export JSON** downloads only vocabulary rules for both sides. **Import JSON** merges a backup, keeping existing pairs and skipping duplicates. An invalid rule cancels the entire import. Each database supports up to 500 rules.

### Preview controls
Drag the middle divider to give more room to the template or preview. Both prompt rows stay aligned. Double-click the divider to reset it, or focus it and use the arrow keys or Home. The Library has a separate adjustable divider and resizes from the lower-right corner. Both windows remember their layouts independently. On narrow screens the columns stack.

The editor opens centered the first time. Drag the title bar to move it, double-click to recenter, or resize from the lower right. Click the positive or negative heading to collapse that section. This browser remembers the layout. **Focus** temporarily expands the window.

The tools sit in four groups: insert, saved work, cleanup and checks, and Director. Tab enters the row once, then the arrow keys, Home and End move between buttons. Actions on the current preview stay at the bottom.

### Token counter

Select **Settings → PromptEnvy → Tokens → Text encoder family**. This changes the four editor counters only. Your workflow still chooses the actual encoder. Select by family regardless of parameter count, precision or quantization.

| Setting | Typical encoder | Text budget |
| --- | --- | --- |
| CLIP-L (default) | Standard CLIP | 75 per 77-position chunk |
| LongCLIP | Extended CLIP with 248 positions | 246 per chunk |
| Qwen 2.5 / 3 / VL / Krea 2 | Qwen 2.5-VL, Qwen 3, Qwen 3-VL, Krea 2 | User-defined |
| Qwen 3.5 | Qwen 3.5 including 9B variants | User-defined |
| T5-XXL | Standard T5-XXL | User-defined |
| UMT5-XXL | Wan multilingual T5-XXL | User-defined |
| Gemma 2 | Gemma 2 2B | User-defined |

**Non-CLIP text token budget** defaults to zero for counts only. Set a positive content budget for your workflow to enable warnings. Amber begins at 86% and red indicates overflow or multiple CLIP chunks. Check the resolved preview to include expanded wildcards.

For Gemma 2 and UMT5, PromptEnvy looks for a matching local safetensors filename beginning with `gemma2` or `umt5` (ignoring underscores and hyphens) and reads only its embedded `spiece_model`. To override discovery, set **SentencePiece encoder filename** to the exact filename relative to the ComfyUI text encoder directory. Clear it when switching families. Other profiles use ComfyUI's bundled tokenizer files. If a tokenizer is missing, the counter displays **unavailable**.

Counting sends the four fields to your ComfyUI server after a typing pause. Counts exclude special tokens, padding, chat templates, image inputs and custom embedding expansion. Custom vocabularies and workflow-specific processing can change the final encoder length.

### Local variables and conditions

A declaration is silent. It samples its right-hand side once per prompt resolution. Put declarations before their uses. Positive, negative and client templates have separate scopes. For values shared across nodes use Director variables.

```text
${value={apples|pears|peaches}}
I like ${value}, because ${value} is my favorite thing.
My best friend's favorite thing is also ${value}.
${if value==pears?A green pear|__lighting__}
```

Use `${light=__lighting__}` to draw a wildcard once. Comparisons use exact, case-sensitive text. Only the chosen branch runs. Duplicate definitions, self-references and unknown variables raise an error. Type `${` for suggestions from earlier declarations. For function arguments use `${value}` directly or inside a double-quoted string.

### Micro-scripts

#### Generate text locally

Select a ComfyUI TextGen encoder or a local GGUF chat model in Zen and click **Use for scripts**. Each backend keeps its own default under **Settings → PromptEnvy → Scripts**. Alternatively pass the installed model name as argument three. With no selection, a single eligible model is picked automatically. GGUF defaults to CPU. Set GPU layers to -1 for full offload.

```text
${subject={a fox|a hare}}
${scene={local.textGen("Write one cinematic sentence", "${subject} crossing a frozen lake")}}
${scene}
```

```text
{local.ggufGen("Add soft morning light", "a cabin, snow", "chat.gguf", 42, 256, 0.8)}
```

Both functions take `instructions, text, model, seed, max_length, temperature, top_k, top_p` in that order. Only the first two are required. Use `""` for the saved model and `-1` to draw a seed from the prompt. Remaining defaults are 512 tokens, 0.7, 40 and 0.95. TextGen accepts an optional final encoder type. GGUF accepts GPU layers and context size (default 2048) after top_p. Quote arguments containing commas. The final answer is inserted literally. Reuse a variable to avoid running the model again. Up to four local calls can run per prompt. Resolving imported templates may load installed models and consume GPU memory.

#### Resolution order

Choose **Settings → PromptEnvy → Scripts → Resolution order**. **As written** (default) preserves the existing left-to-right order. **Local text first** gives choices and wildcards priority over independent functions at the same nesting level. **Functions first** reverses that priority. Changing the order can change which operation uses each seeded draw. Conditional choices still see earlier output, and unselected branches stay inactive.

```text
{api.civitai.getRandomPrompt(krea2, man, {close-up|wide shot})}
```

All three modes resolve a choice or wildcard used as a complete argument before calling its function. In this example Civitai receives the tag for man and exactly one shot tag. A wildcard such as `__shot__` also works. A comma inside its selected value stays part of one argument. Function results remain literal.

In Resolve / Preview, parentheses share a color by nesting depth. Put the caret next to a parenthesis to highlight its partner. A red wavy underline marks an unmatched parenthesis.

Use these in a template, Director variable, client or wildcard list. **Resolve** previews the result. **Lock preview** keeps the exact text for later generations.

```text
Light strength {round(rand.float(2,4))}
{round(2.1655516)}
{api.civitai.getRandomPrompt(krea2, outdoors, sky)}
{api.civitai.getRandomPrompt(krea2, 111763, 8447)}
```

Type `{rand.` or `{api.` to see registered functions. Click a match or use ↑/↓ and Tab or Enter. After `(`, the menu shows the active parameter and offers example numbers, nested functions, families or tags. Try `{api.civitai.getRandomPrompt(krea2, outd`, select **outdoors**, type a comma for another tag or finish with `)}`. Tag search accepts fragments in any order or a numeric ID. Escape dismisses the menu. Suggestions use the local catalog without contacting Civitai.

- `rand.int(low, high)` picks a seeded whole number including both endpoints. For a six-sided die, use `{rand.int(1, 6)}`.
- `rand.float(low, high)` draws from the prompt's seeded random stream. Each call consumes a draw. `round(value)` defaults to two decimal places, so the second example yields `2.17`. An optional second argument sets 0–15 places.
- The last two examples request the same tag intersection. Families are `krea2`, `flux1`, `flux2`, `qwenimage`, `zimage`, `moss`, `illustrious`, `pony`, `sdxl` and `sd1x`. Each covers its variants, such as Krea 2 Turbo. Names ignore case and treat underscores as spaces. Use double quotes around names containing commas or parentheses. Unknown tags produce an error before any request. To extend or override the bundled tag catalog, place a UTF-8 CSV in `user/krea2_image_tags.csv` with `id` and `name` columns. Extra columns are ignored.
- Resolving a selected API expression sends family names and numeric tag IDs to [Civitai's images endpoint](https://developer.civitai.com/site/reference/images). This includes expressions in imported templates. The server uses the active profile’s saved **Civitai API key** if present and **Maximum Civitai rating** (default PG), including lower ratings. Anonymous requests remain subject to Civitai’s public limits. The key entered only in the Community panel stays there. The surrounding prompt is never sent. Cached results are separated by profile, key fingerprint and rating. Queued jobs keep the settings selected at submission.
- One request covers **Krea 2** and **Krea 2 Turbo**. PromptEnvy checks up to 200 Most Collected images for the family, rating, every tag and a nonempty prompt. It discards duplicate text and makes one seeded choice. Returned text is inserted without evaluating scripts or wildcards inside it. Review the result before using it downstream.
- The server caches up to 16 searches for 15 minutes each (one minute for empty searches). Rerolls reuse that pool. Results may change after expiration or a restart. Lock the preview for long-term reproducibility.

#### Inspect a Civitai response

Open **API debug** on EnvyInfo or in **Resolve & Preview**. Switch from **Selected image** to **Response within rating** for the returned image records, including records without usable prompt text. Refresh reads local data without repeating the search. Results are separated by profile, API key and rating and expire after 15 minutes or a server restart. The latest lookup may come from another node or tab. It never supplies metadata for an unrelated generation.

For a previously locked prompt, restore the original templates, resolve the API expression again and lock the new preview. Only the selected records are saved with the workflow. Jobs submitted without workflow metadata cannot recover locked source records.

#### Civitai images endpoint

Type `{api.civitai.images.` for the [images endpoint](https://developer.civitai.com/site/reference/images) parameters. The editor reads the same [provider definition](providers/civitai.json) that validates requests. Type a dot after a setter for the next option.

```text
{api.civitai.images.limit(150).page(2).modelId(827184).fetchUrl()}
{api.civitai.images.limit(100).sort(Newest).getRandomPrompt(krea2, sky)}
{api.civitai.images.baseModels("Krea 2", "Krea 2 Turbo").tags(outdoors, sky).fetchUrl()}
```

- `images.fetchUrl()` selects a prompt from the returned images. Its defaults are 50 results, Most Reactions and AllTime. Omit the family for an unrestricted base model search.
- `images.getRandomPrompt()` builds on the same request with 200 results and Most Collected by default. Explicit setters win. Both actions request images with metadata and tags and enforce the profile rating. Read the selected image URL from EnvyInfo.
- `page` starts at 1. Civitai honors it only for imageId or modelId without modelVersionId. Elsewhere, use `.cursor("...")` with the exact `nextCursor` from EnvyInfo’s `api_sources`. A cursor takes precedence over page.
- `limit` accepts 0–200. Civitai documents special behavior for 0, including potentially unlisted results. The legacy `max_results` helper accepts 1–200.
- A standalone setter such as `{api.civitai.images.limit(150)}` emits no text. It applies to later calls in the same prompt field, including shorthand calls.

To add an ordinary query parameter, edit the endpoint’s `parameters` in [providers/civitai.json](providers/civitai.json) and restart ComfyUI. For example, `"page": {"type":"integer","min":1}` creates the validator and suggestion. Omit `default` to leave an unused parameter out of the query. New services still require a registered Python adapter for transport, authentication and response handling.

#### Compatible shorthand

```text
{api.civitai.max_results(150).sort(Newest).getRandomPrompt(krea2, sky)}
{api.civitai.family(krea2).tags(outdoors, sky).period(Week).fetchUrl()}
```

Each example returns one seeded prompt. A chain ending in `getRandomPrompt` or `fetchUrl` applies its options only to that call. Both actions fetch from the fixed Civitai images endpoint. Connect EnvyInfo’s **source_url** for the image URL.

```text
{api.civitai.max_results(150).sort(Newest)}
{api.civitai.getRandomPrompt(krea2, sky)}
```

A chain without a fetch sets defaults for later expressions in that prompt field. It inserts no text and makes no request. Defaults reset for each field and resolution. Use `max_results` or `limit` for 1–200 candidates. For other [images API query parameters](https://developer.civitai.com/site/reference/images), use the exact API spelling, e.g. `.modelVersionId(12345)` or `.param("modelVersionId", 12345)`. Unknown parameters may be ignored or rejected by Civitai. Never put credentials in an expression. Options are URL-encoded and sent to Civitai. Routing, authentication, rating and required metadata options remain managed by PromptEnvy.

#### Define your own functions

Copy [user/functions.example.txt](user/functions.example.txt) to `user/functions.txt`. Edit it in a text editor, restart ComfyUI and refresh the browser. Type `{user.` to see your functions and their parameters.

```python
def dice(sides):
    return rand.int(1, sides)

def scene(subject, setting):
    return text.concat(subject, " in ", setting)

def strength(low, high):
    return round(rand.float(low, high), 2)
```

Try `{user.scene(fog, the forest)}` for “fog in the forest” or `{user.dice(6)}` for a seeded roll. A function receives each argument once, even if it uses that parameter twice.

The file uses a subset of Python syntax. Each definition takes plain positional parameters and one return expression with numbers, quoted strings, parameters, registered functions or earlier helpers such as `user.dice(6)`. Use `text.concat(...)` to join values. Imports, loops, assignments and arbitrary Python execution are unavailable. If a definition is invalid, the server logs an error and skips the whole document. Built-in functions stay available. These definitions are shared by all users of this installation.

#### Dangerous Python mode for local testing

Disabled by default. Only enable this on a trusted local installation. **Every user and imported workflow can trigger any approved snippet.** The separate Python process runs with the server account’s permissions and has access to files, environment variables and the network. It is not a security sandbox. Only approve code you have reviewed and would be comfortable running repeatedly. Avoid secrets, side effects and untrusted inputs.

Copy [user/dangerous_python.example.txt](user/dangerous_python.example.txt) to `user/dangerous_python.txt`. Each line containing just `# %%` starts one approved snippet. Restart ComfyUI after changing the file and refresh the browser. Rename the file and restart to disable. The local file supplies the code. Workflow text must match a listed snippet after trimming and dedenting. No approval list is sent to the browser.

With the example file installed, `{python.eval(2 + 3)}` returns `5`. A triple-backtick block can contain multiple statements, with an optional python or py language label.

~~~~text
```python
import math
radius = 3
round(math.pi * radius ** 2, 2)
```
~~~~

The block returns `28.27`. Use a final expression or assign `result`. Printed output is discarded. Each selected snippet runs in a fresh Python process with isolated startup and site packages disabled. Each prompt allows four runs, three seconds each. Exceptions, timeouts and unapproved snippets produce empty text and a console message. Try `{python.eval(1 / 0)}` with the example file to test error handling. When disabled, the syntax stays literal. Locked previews skip execution.

#### Extending the function registry

Trusted server code can register a callable during module initialization. The first argument receives the seeded random generator. For example, add the following inside a PromptEnvy module and use `{text.upper("blue sky")}` to produce `BLUE SKY`.

```python
from .microscript import register

def upper(rng, text):
    return str(text).upper()

register("text.upper", upper)
```

Only registered functions can run. Templates cannot import modules or execute Python. Reserve the `api.` prefix for network functions and keep service URLs fixed in server code. Each resolved prompt allows 128 calls including up to four API calls. Individual expressions allow 2,048 characters and 12 levels of nesting. Braces and vertical bars remain reserved for template syntax.

### Wildcard lists

For extra wildcard folders, copy [wildcard_paths.example.txt](user/wildcard_paths.example.txt) to `user/wildcard_paths.txt`. Enter one absolute server folder per line. Blank lines and lines starting with `#` are ignored. Use dedicated wildcard folders only, since all ComfyUI users can read supported files in them. The built-in folder wins duplicate names, followed by extra folders in listed order. Reopen the editor to refresh. External lists are read-only and excluded from full library backups. Individual prompt exports include referenced lists.

**Search wildcards** matches every space-separated fragment anywhere in the folder path or list name, in any order. For example, type `at d brigh` in the Wildcards window and press Enter to open the first match. Use **Test draft** to sample it. In a template or list draft, type `__at d brigh__` and accept a suggestion such as `__atmospheric_details_bright__`. Suggestions start after the opening `__`. Accept the full name before resolving.

**Wildcards** opens existing lists in the extension's shared wildcards folder. Edit the original file using its [wildcard format](#wildcard-file-formats). **Test draft** samples without saving and advances the test seed. **Save shared list** replaces that file for all users of this server after confirmation. Reopen the list if another edit changed it. Resolve again to see changes. The editor accepts up to 65,536 characters. Only expose this feature to trusted users with permission to edit these shared files.

**Watch wildcard files** is optional and off by default. Enable it in ComfyUI settings under PromptEnvy, then reopen the editor. Every three seconds while the editor is open and the tab is visible, PromptEnvy checks the server's wildcard folder for changed names, modification times and sizes. The browser receives the list of names only when the catalog changes. The selected file also gets a content hash check, which detects edits even if its size and timestamp stayed the same.

- Add, rename or remove a file to update the list picker and editor autocomplete.
- Edit a file externally to reload its contents in **Wildcards**. An unsaved draft stays in place and saving is blocked on conflict. Copy the draft before choosing **Reload from disk** or leaving a deleted list.
- The watcher leaves prompt text, previews and seeds alone. Click **Resolve** to refresh a preview or queue the workflow to use updated lists. Locked text remains locked. Closing the editor stops polling.

Restart ComfyUI and refresh the browser after updating. With local inputs, opening the editor resolves the current templates on the ComfyUI server. **Reroll** advances the preview seed by one. **Resolve** retries the current seed. Undo and redo navigate up to 30 recent resolutions within the dialog. Closing discards uncommitted changes.

**Lock preview** writes both results and the local preview seed into the node, enables literal output and saves the original fields in workflow properties. Reopen the editor and click **Restore templates** to return to the original text, seed, cleanup and lock settings. Switching off the lock manually leaves the current text in place. Workflow files can contain both versions.

With linked inputs, you can edit templates and insert snippets. Click **Resolve** to evaluate upstream inputs. Saving or locking preserves the external seed connection.

### Editing prompts

- Click **Edit Prompt** on the canvas node to work in a small editor. Highlight a range before opening it to edit that selection.
- Select text in Resolve & Preview and choose **Add to stash** to cut it into browser-stored working notes. Open **Stash** and choose **Insert at cursor** to reuse it.
- Edit either template in the left column. **Save templates** writes the templates and current local seed to the node and turns off locking. To keep a fixed result instead, click **Resolve**, edit the preview and choose **Lock preview**. Restoring brings back the edited templates.
- Type `__` in a standard PromptEnvy node text box or in the preview editor’s template column to suggest local wildcard files, including subfolders. Narrow the list by typing, move with the arrow keys and accept with Tab, Enter or a click. Escape dismisses suggestions. Leave the field and return to refresh the list. Suggestions include `wildcards/` and configured extra folders. The resolved preview column accepts literal text only.
- Select text in any editable field and press Ctrl+↑ or Ctrl+↓ (⌘ on Mac) to adjust emphasis by 0.1. Selecting a complete expression such as `(cat:1.2)` adjusts its existing weight.
- Hover over highlighted wildcards, inputs, weights, LoRA tags and comment lines for hints. Lines beginning with `#` after optional spaces or tabs are highlighted and skipped during resolution, including API calls, random draws and wildcard lookups. Inline hashes remain literal. Wildcard files still skip comment lines.

### LoRA search and controls

In **Resolve & Preview**, click **+ LoRA** beside either template to open the [LoRA browser](#visual-lora-browser), or type `<lora:` in a template or node prompt box to search in place. The search uses the relative paths returned by ComfyUI's LoRA index, including extra LoRA roots configured in ComfyUI. It caches the list for one minute. Refresh ComfyUI's model list after installing files.

Try `krea sli light` or `light KREA sli`. Every fragment must occur somewhere in the path, in any order and without regard to case. Both queries match `Krea2/Sliders/lighting.safetensors` and exclude `SDXL/Sliders/lighting.safetensors`. Slash and backslash both separate search terms. Narrow the query to see more specific matches.

- Select with ↑ or ↓. Click or press **Tab** to insert `<lora:Krea2/Sliders/lighting.safetensors:1.0>, `. **Enter** omits the comma. The original relative path, separators, extension and underscores are preserved.
- Each `<lora:path:weight>` tag gets a row under its template with its picture and name. Use the switch to turn it off or on. Drag the slider or type a weight. Negative weights are allowed, and typed weights can go past the ends of the slider. Click the name to open its details, or **×** to remove it.
- Trigger words that are not in the prompt yet appear under each active LoRA. Click one to add it after the tag.
- To change a name inside an existing tag, edit it and pick a match. The weight after the `:` stays as it is.
- Select one or more LoRA loaders on the canvas, right-click one of them, and choose **Copy LoRA tags** to paste their names and strengths into a prompt. Standard loaders and rgthree Power LoRA Loader are supported. Separate model and CLIP strengths use two values, and disabled LoRAs use `<lora-off:...>`. Connected values that are only known when queued are skipped.
- Drag the bar above the LoRA list to change its height, or click **Collapse** to hide it. After **Lock preview**, editing the node text directly brings that side’s edited text into the left template on reopening. **Restore templates** still recovers the original pair.
- Drag **⠿** to reorder, or focus it and press ↑ or ↓. Open **⋯** for **Sort LoRAs A–Z**, **Strip paths** and **Save as stack**. Reordering moves only the tags, leaving surrounding words in their original positions. **Strip paths** keeps the folder when another LoRA has the same filename.
- **Save templates** retains disabled entries as `<lora-off:path:weight>`. **Resolve** omits them. **Lock preview** uses the literal preview. Manually locking an unresolved template also passes through its literal markers.

### Global window and LoRA settings

Under **ComfyUI Settings → PromptEnvy**, **Remember window size** and **Remember window placement** are independently enabled by default. Changes apply when you reopen a window.

- **Magnify text while selecting** is on by default. Drag to select text in a PromptEnvy window and an enlarged view of it follows the pointer. Touchscreens keep their own magnifier.
- **Force LoRA populate** starts a full background refresh and switches off when finished. Use it after replacing files or changing sidecars under existing filenames.
- **Display LoRAs loaded** is off by default. Enable it to print a line such as `[EnvyPrompt] loaded: Krea2/lighting.safetensors:0.75` in the ComfyUI server and browser consoles when PromptEnvy Apply LoRAs or EnvyAdaptation Loader applies a LoRA. The number is the model weight. Reusing a cached loader result does not run the loader again.
- Startup silently restores saved settings. Changing a PromptEnvy boolean setting or the node’s **Locked** or **Broadcast** switch reports **ACTIVATED** or **DEACTIVATED** in both consoles. The purple `[EnvyPrompt]` prefix identifies these messages. Set `NO_COLOR` to disable terminal coloring. The LoRA logging switch controls load messages independently of these confirmations.

### Visual LoRA browser

![The Browse page with a LoRA's details open beside the grid](docs/lora-browse.png)

The window has three pages. **Browse** finds and adds LoRAs, **Stacks** holds saved sets, and **Manage** refreshes the library, finds duplicates and lists your LoRA folders.

Click **+ LoRA** beside a template. The browser opens with the cursor in its search box. Click a card to add that LoRA, and click it again to remove it. Adding it back restores its last weight. Press **Enter** in the search box to add the first match. **Save templates** commits the edits to the node.

- Choose a folder on the left to see only its LoRAs and subfolders. Scroll down to load more.
- Sort by **Name A–Z**, **Newest first** (file date) or **Most used** (your last 1,000 recorded runs). **List** shows one LoRA per line. Both choices are remembered.

- Open **ⓘ** on a card, or click a LoRA's name under the template, to show its details beside the grid. Trigger words and your usual weight come first, and one click puts either in the prompt. **Your stats** shows runs, average weight, weight range, last use, usual weights, models and the share of rated runs you liked, from your last 1,000 recorded runs. Stats stay on your computer. Press **Esc** to close the details.
- **My notes** holds your notes, trigger words, display name and web page for the LoRA. **Save** stores all four.
- Search by relative path, title, author, family or trigger phrase in any word order. Indexing starts in the background at startup. On the first scan, filenames appear first and the family dropdown becomes available when indexing completes. Closing the browser does not interrupt the scan. The latest completed catalog is cached in browser storage where available. Reopening checks for added or removed filenames. Full metadata refreshes run on startup or opening if the catalog is over a day old. The previous results stay available during refresh. The family filter groups known base model labels and keeps missing metadata under **Unknown**. A family label does not guarantee compatibility.
- Select **★** to favorite a LoRA. Check **Favorites** to show only starred entries. **Manage → Check for new files** finds added or removed LoRAs. **Reload all details** also reads every file's metadata again.
- Place a local image beside a model, for example `lighting.preview.png` or `lighting.jpg` next to `lighting.safetensors`. The browser supports PNG, JPEG and WebP previews up to 32 MiB and 24 megapixels. It generates thumbnails locally. Cards without usable previews still support search and insertion.
- On **Stacks**, name the LoRAs in your prompt and choose **Save current stack**. This captures up to 64 literal tags in order, including weights and disabled states. Using an existing name asks before replacing that stack.
- Each stack is a card listing its LoRAs and weights. **Add** puts them at the end of the prompt and skips LoRAs already there, unless you clear **Skip LoRAs already in the prompt when adding**. **Replace** swaps the prompt's LoRAs for the stack and keeps your other text. LoRAs missing from your folders are marked. Stacks are saved in the active ComfyUI profile.

  ![Saved stacks as cards with Add and Replace](docs/lora-stacks.png)

- In the prompt editor's LoRA list, open **⋯**. **Strip paths** removes folders from LoRA tags and **Save as stack** opens the **Stacks** page. Filenames must uniquely identify installed LoRAs when their folders are omitted.
- Favorites and named stacks are stored in the active ComfyUI user's history database, independent of recording. They are excluded from history JSON exports.

#### Friendly names and optional online lookup

Cards use the model name in a local Civitai sidecar when available, then the filename with underscores replaced by spaces. Embedded training titles remain searchable. **ⓘ** shows the original path and embedded title.

Use **Manage → Find duplicates** in the LoRA browser to group identical files and populate `user/lora_hashes.sqlite3` in the PromptEnvy extension folder. Later scans reuse fingerprints for unchanged files. Local tags can use a unique filename without a folder. Civitai prompt imports reuse indexed SHA-256 hashes and can match remote tag names with different folders, separators or Krea2/KR2 spelling. Ambiguous and unresolved imports appear in API debug. Run the duplicate scan again after adding or replacing LoRAs to make their hashes available to imports.

Open **ⓘ** on a card and choose **Look up** under **Online details** to save a verified match. Browsing and refreshing stay local. The server reads the file to compute SHA-256. It never uploads the model, local path or prompt.

- **civitai.com** and **civitai.red** receive the hash. PromptEnvy checks it against the returned files and saves the published model name and version notes, falling back to the model description. The selected host must support the public by-hash API. API redirects and sign-in are unsupported.
- **huggingface.co** requires a public `owner/repository`. PromptEnvy compares the repository’s LFS hashes locally and uses the repository name, README excerpt and available cover, preview and sample images, including files in the samples, examples and images folders. Repositories with multiple models share the same title and notes.

Fill in **Display name** and choose **Save** to set a personal name. Save a blank name to restore automatic naming. Both names stay searchable. Your custom name survives new lookups and clearing a match.

A verified lookup downloads up to six sample thumbnails, even when a local preview exists. Click a sample in the details to make it the card thumbnail. **Use default thumbnail** restores the local preview or the first available sample. Repeat **Look up** for matches saved before sample support. Civitai thumbnails can follow HTTPS redirects between trusted Civitai image and storage hosts. Videos and inaccessible images are skipped. If no images load, the details show the reason and keeps any cached gallery for the same file. A successful lookup replaces the gallery and keeps the selected image if still available.

Names, notes and thumbnails are cached in your user history database and ignored if file size or modification time changes. **Clear match** removes the online details and samples. Model files, local images, tags and stacks stay unchanged.

### LoRA triggers and recommendations

Select a LoRA with **+ LoRA** or template autocomplete. Up to five personal or declared triggers appear under its row. Click a phrase to insert it after the tag. Click the LoRA's name to open its full details, including title, author and base model where available.

- **Trigger words** come from explicit fields in local safetensors headers or a neighboring `name.civitai.info` or `name.safetensors.civitai.info` file. PromptEnvy reads headers up to 8 MiB and sidecars up to 1 MiB. It does not download metadata or load weights for this lookup.
- **My triggers** stores up to 32 comma-separated plain phrases per relative LoRA path in your current history database. Save a blank field to clear them. This works with history recording off. Personal triggers are separate from history JSON exports.
- **Frequent training tags** summarizes the 12 most frequent remaining tags in `ss_tag_frequency`. These are caption statistics and may have no special activation effect.
- **Often used with** checks the latest 1,000 history records and keeps those with the selected LoRA in their loader context, skipping ratings of 1–2. It shows up to six other installed LoRAs ranked by liked runs, then total shared runs. A favorite, rating of 4–5 or A/B win counts once as liked. The most frequent observed single weight gets suggested, with liked runs counting twice. A partner without a recorded weight defaults to 1. Click a suggestion to apply it to the template.
- **Often used with** compares local or previously matched base metadata for each suggested pair with the target family when available. A known conflict shows **Potential mismatch** and cannot be clicked. Missing or ambiguous metadata stays **Unverified**. A pair can match even if the target is unknown. These are family hints only. They do not validate tensor shapes, guarantee results or block manual LoRA selection.

### Apply a LoRA stack

The original `positive`, `negative` and `metadata` sockets keep their positions. The three new outputs follow them. If a saved node does not show the new sockets after a restart and hard refresh, try adding a fresh PromptEnvy node.

1. Connect **PromptEnvy → lora_stack** to **PromptEnvy Apply LoRAs → lora_stack**.
2. Connect your checkpoint or diffusion **MODEL** and optionally your **CLIP** to **PromptEnvy Apply LoRAs**.
3. Send the modified **MODEL** to the sampler. If you connected **CLIP**, use the returned **CLIP** for both text encoders. With model-only loading, keep your existing encoder wiring.
4. Connect **positive_clean** and **negative_clean** to the respective text encoders. These outputs omit recognized LoRA tags. Avoid applying the same tags again with a separate text parser.

The `LORA_STACK` is a list of `(relative filename, model strength, CLIP strength)` triples. For `<lora:Krea2/Sliders/lighting.safetensors:0.7>` both strengths are 0.7. For separate strengths, type `<lora:Krea2/Sliders/lighting.safetensors:0.7:0.3>` manually. The editable control rows support single weights. Tags are read after resolution and cleanup, or from the literal locked prompts. Disabled and all-zero tags are omitted. Positive tags run first, then negative tags. Both affect the shared model. A negative prompt does not reverse the weight. Repeated tags in the resolved text apply repeatedly. An empty stack passes the inputs through unchanged.

The companion node checks all names against ComfyUI's index before loading. Use a full relative filename to avoid ambiguity. A missing or ambiguous name stops the loader. When history recording is enabled, applied filenames are included in the generation details when ComfyUI returns the loader's execution output.

### LoRA directories

Open **Resolve & Preview → + LoRA → Manage**. ComfyUI's registered roots appear in lookup order with their availability on the **server**. Identical relative paths share one search entry and the first matching root wins. Different subfolders remain distinct. **Check for new files** checks the folders and reloads the index.

ComfyUI's existing `extra_model_paths.yaml` entries are included automatically. To add more roots through PromptEnvy, enter absolute server paths under **Add folders** and select **Download lora_paths.txt**, or copy [lora_paths.example.txt](user/lora_paths.example.txt) to `user/lora_paths.txt`. Example file contents on Windows are shown below.

```text
D:\Models\LoRAs
E:\Shared models\LoRAs
```

Use one unquoted directory per line. Append to an existing file to keep earlier paths. Restart ComfyUI and reload the browser. This registers the roots globally for all ComfyUI users and loaders. The browser can list registered paths and download a configuration file. Only someone with server file access can install it. Use trusted folders and remember that users with access to the folder panel can see absolute server paths.

### Local prompt suggestions

Start a comma-separated tag with two letters, or press **Ctrl+Space** after a comma to browse suggestions. Try `portrait, so` and `landscape, so` to see how the other tags affect the order. Use the arrow keys and **Tab** or click a suggestion. **Escape** dismisses it. **Enter** still inserts a newline for ordinary tags.

#### Next words and phrases

![A menu under the prompt offering the next word and a whole phrase, with how many recorded prompts used each](docs/next-words.png)

With **Record executed prompts** on, the editor learns your wording and offers the next word as you type, inside sentences as well as tags. Press **Tab** to accept it. A space is added and the word after it is offered, so you can keep pressing Tab. When your prompts agree on a longer phrase, it appears last: press **↑** once to reach it. The number shows how many of your recorded prompts used it. **Ctrl+Space** also shows weaker guesses.

![After a comma the menu offers wording that goes with the rest of the prompt](docs/paired-words.png)

Start a new part of the prompt, after a comma, period or line break, and the menu offers wording that goes with what you have already written. After "shot from behind" it might offer "looking back", which it would not for "portrait photo". It finds the 80 earlier prompts sharing the most unusual words and phrases with yours, then favors wording that appears in them more than it usually does. The label names the wording each suggestion goes with.

Predictions come from your latest 3,000 runs, separately for positive and negative prompts, and skip runs rated 1–2. Each distinct prompt counts once. New runs are learned right away and deleted runs are forgotten. Code blocks, script expressions, comments, wildcards, macros and LoRA tags are never learned, and nothing is offered while you type inside them. Everything stays on your ComfyUI server and in this browser. Turn this off with **Predict next words** in **Settings → PromptEnvy → Autocomplete**.

Predictions appear in **Resolve & Preview** and the quick prompt editor. Text boxes on the nodes themselves only suggest wildcards.

#### Tags

Suggestions combine a tag dictionary, built-in context hints and simple tags from the last 30 saves or locks per prompt side on this node. **Save templates** teaches the template tags and **Lock preview** teaches the final tags. Learned terms appear in lowercase. Editing a field alone does not train suggestions. This history stays in browser memory and clears on page reload. The default dictionary works offline. Suggestions leave queued output unchanged unless you accept an edit.

#### Autocomplete settings

Under **Settings → PromptEnvy → Autocomplete**, adjust **Max suggestions** from 1 to 50 (default 6) for next words, tags, wildcards and LoRAs. When both match, tags come first and next words follow. Enable **Auto remove underscores** to display and insert `long_hair` as `long hair`. This option starts off and always preserves wildcard names.

Click or press Tab to insert a tag followed by a comma and space. Existing commas are reused. For a wildcard inside a sentence or choice, press Enter to insert it without a comma.

#### Personal dictionary

Open **Resolve & Preview → Dictionary**. Search the bundled tags and click a match to add it, or enter your own words and phrases, one per line or separated by commas. Click **Save dictionary**. Remove lines and save to delete entries. You can also edit the comma-separated list in **Settings → PromptEnvy → Autocomplete → Personal dictionary**.

Personal matches appear first in both prompt fields, in the order you saved them. Capitalization, spaces and underscores are ignored when checking for duplicates. The editor keeps the original spelling so you can switch underscore removal on and off. Your personal list is stored in your ComfyUI settings and stays active when you switch remote dictionaries.

#### Choose a tag dictionary

PromptEnvy ships with 100,000 rows in `web/autocomplete.txt`. Try typing `long ha` or `long_ha` to find `long_hair`. The underscore setting controls both the menu and inserted text. Higher counts rank first among dictionary entries. Context and learned tags can rank above them.

In **Settings → PromptEnvy → Autocomplete**, set **Remote tag dictionary URL** to a direct HTTPS text file. Clear the setting to restore the bundled file. The remote list replaces the file-based suggestions for both prompt sides. Context hints and learned tags stay available.

Use UTF-8 with one tag per line, optionally followed by a comma and an integer frequency. For example,

```text
soft_window_light,250
soft_shadows,120
golden_hour
```

The browser downloads the file on startup or when the setting changes. Use a trusted public URL without secrets. The host must allow cross-origin browser requests (CORS). PromptEnvy sends no prompt text or cookies to the dictionary host. Files are limited to 8 MiB and 250,000 entries. Unsupported rows such as markup and wildcard syntax are skipped. If the download fails or contains no usable rows, PromptEnvy warns you and tries the bundled dictionary.

### Template reference

- Use `{2::red|1::blue}` for relative weights. Plain choices have weight 1. Nest choices directly, as in `{2::{red|blue}|1::green}`, or reference a file inside a choice.
- Add UTF-8 files such as `wildcards/styles/night.txt` and reference them with `__styles/night__`. In TXT files each nonblank line is an option. Lines starting with # are ignored. Lines can reference other lists or contain inline choices.
- Connect strings to `caption` or `input_1` and insert them with `{{caption}}` or `{{input_1}}`. Unconnected values become empty strings. Inserted text participates in expansion.
- Choose **+ Add cleanup → Basic cleanup** in the desired prompt header to trim comma-separated tags and remove empty tags and exact duplicates in first-seen order. Keep it off for prose or intentional repetition.

### Wildcard file formats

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

### Conditional wildcards

Try `{portrait|landscape}, {if portrait?__lighting__|wide angle}`.
A portrait gets one of the bundled lighting options. A landscape gets “wide angle”.
The condition checks whole words or phrases in the text already resolved on that side of the prompt, ignoring case. Only the chosen branch runs. Conditions also work inside wildcard files. Use a nested choice such as `{if portrait?{soft|dramatic}|wide}` for multiple alternatives.

### Named inputs

1. Connect a string output (including another PromptEnvy node's positive output) to **PromptEnvy Input → text**.
2. Name it `subject`, select **replace** and choose **positive**. Connect the node's **inputs** output to the main PromptEnvy node's **inputs** socket.
3. Try `{{subject}}, {if portrait?__lighting__|wide angle}` as the positive template.
4. To add another name, insert another PromptEnvy Input or [Envy Image Traits](#envy-image-traits) in the chain. Each node accepts the previous bundle through **inputs**.

**Replace** fills matching placeholders. **Prepend** and **append** add comma-separated text in chain order without a placeholder. Target either prompt or both. Each input's cleanup runs before merging. The main cleanup runs after expansion. Locking bypasses the whole chain's effect on the prompts.

Use unique names like `style_2`. The built-in names `caption` and `input_1` are reserved. Unknown placeholders stay visible so you can spot typos. Expansion is limited to 32 levels, 1,024 expansion steps and 65,536 characters per prompt.

Run tests from the repository root with `python -m unittest discover -s tests`.

## Roadmap

### Implemented capabilities

| Area | Available now |
| --- | --- |
| Prompt editing | [Resolve, Reroll, edit, lock, and undo](#preview-controls), [syntax highlighting and weight shortcuts](#editing-prompts), a [live token counter](#token-counter), [wording suggestions](#explore-wording), and [prompt checks](#check-prompts). |
| Templates and cleanup | [Nested, weighted, and conditional choices](#template-reference), a [wildcard manager with search, test drafts, and file watching](#wildcard-lists), [named upstream text inputs](#named-inputs), and [ordered cleanup recipes with drag-and-drop, regex, and per-step dry runs](#cleanup-recipes). |
| History and storage | [Search, ratings, favorites, tags, image previews, and A/B comparisons](#prompt-history-and-learning), a [history dashboard](#prompt-dashboard), [session, project, and global memory](#memory), [snippets](#snippet-library-and-macros), [prompt pairs](#prompt-pairs), and [portable prompt bundles and profile backups](#portable-prompts-and-profile-backups). |
| Suggestions and AI | [Next-word predictions](#next-words-and-phrases), [contextual prompt suggestions](#contextual-suggestions), [personal tag rankings and embeddings](#train-personal-suggestions), [community embeddings with a curated gallery and training vaults](#community-embeddings), [LoRA recommendations](#lora-triggers-and-recommendations), and [selected-text rewriting in Zen](#rewrite-highlighted-text) with local models or [external inference servers](#external-inference-servers). |
| API and scripting | [Civitai prompt lookup, image metadata, and provider endpoint schemas](#civitai-images-endpoint), [Civitai prompt collections by model family](#community-embeddings), and [user-defined template functions](#define-your-own-functions). |
| Images and workflow | [Embedded workflow inspection and an import gallery](#import-prompts-from-an-image), [PNG metadata output](#saving-png-metadata), [sweeps and comparison grids](#comparison-grids), [conditional switches](#conditional-workflow-controls), [branch queue buttons](#envytrigger), and a [per-workflow seed and cache dashboard](#seed-and-cache-inspector). [Director broadcasts](#director-and-envyous-clients) and [EnvySeed](#envyseed-and-external-previews) share prompt settings and seeds across nodes. |

### Planned capabilities

- **Context-aware wildcard picks.** Let earlier prompt choices or a mood description influence seeded wildcard draws.
- **Recipe and preset extensions.** Add starter cleanup recipes for different model families, YAML recipe exchange, custom cleanup steps, and model- or project-scoped instruction presets.
- **Broader extension support.** Add a module manifest and documented resolution hooks for drop-in readers and provider connectors beyond the existing Civitai schema and local function registry.
- **More history analysis.** Compare tag and wildcard combinations across rating groups and flag weaker patterns when enough runs are available.
- **Reference-to-template conversion.** Import a prompt directly from a Civitai image page and help turn its specific details into reusable wildcards.
- **Scoped memory and sharing.** Give templates access to saved memory by scope and add a way to discover and share recipes and wildcard packs.

## Windows GGUF startup diagnostics

If Windows reports an illegal instruction (0xc000001d) during llama_backend_init, test the backend independently of any model. From the ComfyUI_windows_portable root in PowerShell, run

~~~powershell
.\python_embeded\python.exe .\ComfyUI\custom_nodes\ComfyUI-PromptEnvy\native_ai.py --check-gguf
~~~

This prints CPU, Python and backend information and attempts initialization without opening a GGUF. If it fails, check CPU instruction compatibility of the installed llama-cpp-python build and its native libraries. GPU layer settings take effect later. As an alternative, load the GGUF in LM Studio, start its local server on port 1234, and select LM Studio in the rewrite model picker.

### Isolated llama-cpp-python installation

To keep a tested wheel separate from other custom nodes, put the absolute path of its pip target directory in `user/gguf_backend.txt`. Use only trusted local packages. This directory contains executable Python and native libraries. The GGUF worker and diagnostic use the override on their next launch. Removing the file restores the default backend.

For an existing installation in `envy_test`, run in PowerShell from the portable root

~~~powershell
$node = '.\ComfyUI\custom_nodes\ComfyUI-PromptEnvy'
(Resolve-Path .\envy_test).Path | Set-Content "$node\user\gguf_backend.txt" -Encoding UTF8
.\python_embeded\python.exe "$node\native_ai.py" --check-gguf
~~~

Verify the printed path and version. Select CPU for CPU builds.

### Optional NVIDIA backend for Windows portable

For a compatible NVIDIA GPU and CUDA 12.4 driver, run this from the portable root in PowerShell. The installer displays the GPU and driver, downloads a checksum-pinned llama-cpp-python 0.3.22 CUDA wheel into a new private directory under python_embeded, and adds NVIDIA runtime packages if PyTorch lacks the CUDA 12 DLLs. Allow space for several hundred MB of downloads.

~~~powershell
.\python_embeded\python.exe .\ComfyUI\custom_nodes\ComfyUI-PromptEnvy\native_ai.py --setup-cuda
~~~

Only a successful initialization and GPU capability check enables the new directory in `user/gguf_gpu_backend.txt`. This check does not load model weights. Use --check-gpu to repeat the check. In the rewrite toolbar choose Model and select Full GPU or Partial GPU. Verify GPU memory use with nvidia-smi during a rewrite. Select CPU to use your original CPU backend. Each setup run creates a fresh folder, including failed attempts.

## EnvyTrigger

Connect any output to **source** on a root workflow EnvyTrigger. Click **Queue branch** to run its upstream dependencies with normal ComfyUI caching. Ordinary queues leave the trigger passive. Set a unique **trigger_id** or leave it blank to use the node number. Browser scripts can list IDs with `window.EnvyTrigger.ids()` and queue one with `await window.EnvyTrigger.run("detail")`.

**Envy GO** runs the same branch from a large canvas button. Set its ID in node properties. In **Resolve & Preview**, choose a **Trigger ID** and click **Execute** to queue that branch.

Uncheck **Move to trigger on execute** to keep the current canvas view when executing from the GUI. The choice is stored on the PromptEnvy node.

## Envy Thief receivers

On the Thief node, right-click → **Properties** → **Appearance** switches between the supplied Thief and Cat artwork. **Size** offers Small, Medium, and Large presets. Drag the node's resize corner for a Custom size. Both appearance and size are saved with the workflow; clicking the artwork opens the source-data inspector.

Connect Envy Thief to the node whose widgets you want to read. Optionally set the Thief's **Name or ID** in its properties. Add **Envy Thief · Receiver** and leave its **thief** field blank for automatic lookup, or enter a name or canvas node ID to select a specific Thief. An optional **source** connection from the Thief takes priority. Named receivers search their own graph first, then the workflow's instantiated subgraphs. Use a full node path such as `12:34:77` when a node number appears in multiple subgraphs.

Connect the receiver's **data** output to any number of small readers:

- **Envy Thief · Widget** has a single **widget name / type** row and one typed output. Choose INT, FLOAT, STRING, BOOLEAN, or JSON; JSON returns JSON text as a string.
- **Widget → Rules** enables Python regex name matching, ordered fallback patterns, and chained string replacements with capture groups such as `\1`. Match rules stop at the first pattern finding a widget; multiple matches count as unreadable (see below). Replacements run in order on STRING outputs only. **Strip paths** and **Strip extension** append ready-made replacements. Rules are stored in the node and saved with the workflow. For example, `^.*_name$` matches `checkpoint_name`, `diffusion_model_name`, and `ckpt_name`; add `^unet_net$` as a fallback for that alias.
- **Envy Thief · KSampler** exposes seed, steps, CFG, sampler name, scheduler, and denoise as separate outputs.

Leave the receiver's **thief** field blank for automatic lookup: each Widget reader uses the sole Thief broadcasting its requested widget name, including across subgraphs. One receiver can serve readers targeting different Thieves. If more than one Thief has that widget, specify a name/ID or connect the receiver to a Thief. KSampler automatically selects the sole Thief containing all six sampler settings together. Readers share the receiver's snapshot and require no duplicate source configuration. The earlier combined nodes remain supported as legacy nodes in existing workflows.

A reader that can't find or convert its value doesn't stop the workflow. It continues with an empty value and warns you with a short notice in ComfyUI, in yellow in the terminal, and in the browser console. The warning names the node, the widget and the reason, such as a mistyped name or two Thieves with the same widget.

| Output | Value when it can't be read |
| --- | --- |
| STRING | `""` |
| JSON | `null` |
| INT, FLOAT | `0` |
| BOOLEAN | `False` |
| KSampler reader | ComfyUI's defaults for the settings it can't read: seed 0, 20 steps, CFG 8, euler, simple, denoise 1 |

A string replacement that fails is skipped and the text read so far is kept. The next node can still reject an empty value, for example when a model loader receives `""` as a file name.

Receivers capture the visible widget values when the workflow is queued. A connected widget can display a stored value that differs from its upstream input. Reading a snapshot leaves the watched node passive. Save the workflow to preserve the receiver and reader settings.

## Code layout for maintainers

The Python files hold the nodes, prompt logic and server routes. The interface is plain JavaScript in `web/`, split in two:

- **Logic** — `*_store.js` and a few rule files such as `predictions.js` and `seeds.js`. They hold state, calculations and server requests, and never touch the page.
- **Windows and controls** — every other script. They draw the interface and call the logic files.

`node tests/separation.mjs` fails if a logic file touches the page or a window file sends its own server request. Run it with the other `tests/*.mjs` files after changing `web/`.
