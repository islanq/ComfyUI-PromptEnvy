[← PromptEnvy](../README.md) · [All guides](README.md)

# Workflow nodes

Compare, branch, inspect, and connect.

## Optional model and conditioning adapters

Connect **Envy Load Adapter** to the optional **adapter** input on PromptEnvy. Connect PromptEnvy’s **adapter** output to **Envy Adaptation Loader**. This route can replace separate Apply LoRAs and CLIP Text Encode nodes.

```text
Checkpoint MODEL + CLIP → Envy Load Adapter → PromptEnvy → Envy Adaptation Loader → model, clip, condition
                                                ⋮
                                  Director broadcast (Main)
                                                ⋮
                                       Envyous Client → Envy Adaptation Loader → model, clip, condition
```

- Use **model** for the sampler. The loader applies active LoRAs from the resolved prompt in stack order, then encodes the cleaned text with the resulting CLIP. Both active and disabled LoRA tags are stripped before encoding. Leave the separate Apply LoRAs node out of this route to avoid applying weights twice.
- **condition** defaults to the main positive prompt. For both sampler inputs, connect a second loader to the same adapter output and choose **negative**. Each loader applies the same branch stack independently. A client always encodes its single text.
- Enable **Director broadcast** and give the client the same Director name. With its **adapter** output connected, the client inherits the Director’s model and CLIP at queue time. For example, a main prompt with a lighting LoRA and a client with a detail LoRA each start from the same source. Only lighting affects the main result and only detail affects the client. Standalone clients need their own input.
- **Override** the model, the CLIP or both by connecting an Envy Load Adapter to the client’s **adapter** input. Whatever you leave empty still comes from the Director. Use a separate Envy Load Adapter for clients of different Directors.
- **Chaining** an adapter into Envy Load Adapter replaces what you connect, inherits the rest and keeps earlier LoRA instructions. A subsequent prompt appends its own LoRAs and replaces the text. Use a fresh source for independent branches or incompatible model families.
- **Prompt side** is hidden on Envy Adaptation Loader while it is positive. Right-click the node and choose **Show prompt side** to change it. It stays visible while set to negative.
- **Model only** works without CLIP. In that case leave **clip** and **condition** disconnected. An adapter passed directly from source to loader has no prompt to encode.

### Attach adapters to a node

Both adapter nodes can shrink to a slim vertical tab on the side of the node they serve. Envy Load Adapter sits on the left, and Envy Adaptation Loader sits on the right.

![Envy Load Adapter and Envy Adaptation Loader attached to PromptEnvy and to an Envyous Client](attached-adapters.png)

- Connect the adapter, then click **Attach to PromptEnvy** on it or collapse it. This also works on Envyous Client, Envy Identity Edit and another Envy Load Adapter.
- The tab lists what is connected, moves with its node and is saved with the workflow. Several loaders on one output stack downwards.
- Click the tab to open the adapter where it was before. In Nodes 2.0, click its arrow.
- To lay tabs out in a row instead, choose **Horizontal** under **Settings → PromptEnvy → Attached adapter tabs**.
- Drag the tab away to detach it, or choose **Detach** in its right-click menu.

## Envy Info

Connect PromptEnvy’s **info** output to **Envy Info**. Connect **all_info** to a text display to inspect the full JSON.

![Envy Info reading a prompt and seed, and PromptEnvy Save Image storing the metadata](node-info.png)

| Outputs | Contents |
| --- | --- |
| prompt, negative, positive_clean, negative_clean | Resolved prompts and versions with LoRA tags removed |
| loras, lora_stack | Active tags as text and a reusable stack, including inherited adapter weights |
| seed, sampler_seed | Prompt expansion seed and separately identified sampling seed |
| scheduler, sampler, steps, cfg, denoise | Sampling settings |
| resolution, width, height, batch_size | Dimensions and batch size from the connected latent source when known |
| model, all_info | Model filename and JSON with templates, picks, variables, LoRA weights and configured passes |

For live API calls, **source_url**, **source_resolution**, **source_tags** and **source_loras** describe the first selected image. Tags and LoRA resources are JSON arrays. Source LoRAs are informational and are never automatically loaded from these records. **api_sources** lists each selection in positive then negative order, including its provider, prompt side and complete returned image object. The same array appears in **all_info** when available. The API can omit fields. **Lock preview** preserves selected source records in the workflow for matching prompt text. Old locks and manually entered plain text have no source lookup. Review these outputs before sharing because they may contain creator names, URLs and generation metadata.

Envy Info reads the queued graph without running extra samplers. Individual sockets use the nearest downstream sampling pass, with ties ordered by node ID. **all_info** lists the other passes under **passes**. These are configured settings. A conditional branch may never execute. Dynamic values produced only at runtime may be unavailable. Missing numeric settings return `-1` and missing text returns an empty string. Check these before wiring them into other nodes.

## Comparison grids

Add **PromptEnvy Sweep** and **PromptEnvy Comparison Grid** to a standard text-to-image workflow. Start with the defaults to compare golden hour, soft window light and moonlight on the same bicycle.

![A sweep over three lighting options shown as one labeled grid.](node-comparison.png)

In this picture, three loaded images stand in for the sampler’s results.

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

Sweeps support up to 32 rows. Start small because decoded images stay in memory. Grid also accepts an ordinary IMAGE batch of up to 64 frames without labels. To compare edits of one photo, see [Compare several edits in one run](images.md#compare-several-edits-in-one-run). Selection does not record a history vote. Existing history votes compare PromptEnvy seeds and cannot verify sampler wiring.

## Conditional workflow controls

Use **PromptEnvy Condition** to turn a resolved prompt or a Director value into a Boolean and an integer index. Each node evaluates one rule. To skip a face detailer unless the prompt mentions a portrait, wire the graph as follows.

![A condition choosing between two images](node-condition.png)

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

Test results do not record a generation. PromptEnvy metadata includes resolved Director values, the default family and recorded wildcard picks. Review metadata before sharing.

## Envy Trigger

Connect any output to **source** on a root workflow Envy Trigger. Click **Queue branch** to run its upstream dependencies with normal ComfyUI caching. Ordinary queues leave the trigger passive. Set a unique **trigger_id** or leave it blank to use the node number. Browser scripts can list IDs with `window.EnvyTrigger.ids()` and queue one with `await window.EnvyTrigger.run("detail")`.

![Envy Trigger and Envy GO connected to the same image](node-trigger.png)

**Envy GO** runs the same branch from a large canvas button. Set its ID in node properties. In **Resolve & Preview**, choose a **Trigger ID** and click **Queue branch**.

Uncheck **Move to its trigger** to keep the current canvas view when you queue from the editor. The choice is stored on the PromptEnvy node.

## Envy Thief receivers

![A Thief sharing a sampler’s settings, with a reader showing the step count](node-thief.png)

On the Thief node, right-click → **Properties** → **Appearance** switches between the supplied Thief and Cat artwork. **Size** offers Small, Medium, and Large presets. Drag the node's resize corner for a Custom size. Both appearance and size are saved with the workflow; clicking the artwork opens the source-data inspector.

Connect Envy Thief to the node whose widgets you want to read. Optionally set the Thief's **Name or ID** in its properties. Add **Envy Thief · Receiver** and leave its **thief** field blank for automatic lookup, or enter a name or canvas node ID to select a specific Thief. An optional **source** connection from the Thief takes priority. Named receivers search their own graph first, then the workflow's instantiated subgraphs. Use a full node path such as `12:34:77` when a node number appears in multiple subgraphs.

To read just one widget, skip the receiver: connect the Thief's **value** output straight to **data** on **Envy Thief · Widget**. Use a receiver for several readers, for lookup by name, or for the KSampler reader.

Connect the receiver's **data** output to any number of small readers:

- **Envy Thief · Widget** has a single **widget name / type** row and one typed output. Choose INT, FLOAT, STRING, BOOLEAN, or JSON; JSON returns JSON text as a string.
- **Widget → Rules** enables Python regex name matching, ordered fallback patterns, and chained string replacements with capture groups such as `\1`. Match rules stop at the first pattern finding a widget; multiple matches count as unreadable (see below). Replacements run in order on STRING outputs only. **Strip paths** and **Strip extension** append ready-made replacements. Rules are stored in the node and saved with the workflow. For example, `^.*_name$` matches `checkpoint_name`, `diffusion_model_name`, and `ckpt_name`; add `^unet_net$` as a fallback for that alias.

  ![Regex rules that find a widget by name, then strip the path and extension from its text](thief-rules.png)

- **Envy Thief · KSampler** exposes seed, steps, CFG, sampler name, scheduler, and denoise as separate outputs.

Leave the receiver's **thief** field blank for automatic lookup: each Widget reader uses the sole Thief broadcasting its requested widget name, including across subgraphs. One receiver can serve readers targeting different Thieves. If more than one Thief has that widget, specify a name/ID or connect the receiver to a Thief. KSampler automatically selects the sole Thief containing all six sampler settings together. Readers share the receiver's snapshot and require no duplicate source configuration.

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

## Seed and cache inspector

![Two runs compared, showing that only the Upscale client and the node after it ran again](seed-cache-inspector.png)

Click **Seed & Cache Inspector** on a PromptEnvy node, choose **Start monitoring**, then close the inspector and queue two jobs. For a controlled test, fix the master seed and change only the Upscale client template between runs. Reopen the inspector when both finish. Choose a **Workflow**, **Run**, and **Compare with** baseline. Filter by **Changed** to see which inputs differ or **Seeds and clients** to review shared seeds.

- **Seed** shows the queued seed, a client’s effective seed and mode, or the client seed feeding a sampler directly. The arrow points to its source node ID. Other linked seed sources show Unknown. Numeric values outside JavaScript’s safe integer range are flagged.
- **Observed** uses ComfyUI events. Cached means the server reported a cache hit. Started means the node began execution, even if the job later failed. Unknown can indicate an unused branch or a missing event. A cache hit alone does not prove the output was consumed.
- Click a column heading to sort. **Sequence** is the observed start order. **Timestamp** and **Execution time** depend on the events available for that run.
- **Input changes** compares queued input signatures, resolved client text, variable values and upstream graph links. Upstream IDs identify branches to investigate. A changed input does not prove why a node executed. Unchanged inputs can still run after cache eviction, file changes or custom node invalidation.
- Monitoring is independent of prompt history recording. Completed, failed, and interrupted jobs are saved when job history is available. PromptEnvy uses ComfyUI’s workflow ID when present and uses the graph’s structure otherwise. Saved runs live in `PromptEnvy/inspector.sqlite3` in the active profile. **Clear live** clears the tab’s live records. To monitor at startup, enable **Start seed and cache monitoring automatically** in ComfyUI settings.
- **Dashboard** shows daily runs, cache hits, node timings, and recurring patterns for the latest 100 saved runs per workflow. Timing and cache totals use completed runs.

  ![The Seed & cache dashboard with run counts, cache hits and the slowest nodes](seed-cache-dashboard.png)
