[← PromptEnvy](../README.md) · [All guides](README.md)

# Director, clients, and seeds

Share one set of choices across a whole workflow.

![Side by side: changing two words in four plain prompts takes 16 clicks and 66 keys. With shared words it takes 8 clicks and 15 keys](compare-director.webp)

The shared words on the right were set up beforehand as [variables](#shared-variables).

## Director and Envyous Clients

Give a **PromptEnvy** node a unique `director` name (default `Main`). Set its seed control to fixed for repeatable previews. Add **Envyous Client** nodes anywhere in the same graph, with matching director names. No cable to the director is needed.
1. Open **Resolve & Preview** and turn on **Director broadcast** in the row under the title. The switch updates the node immediately. Enable it on just one director per group, including when reopening an older workflow.
2. Eligible clients appear automatically. **Fetch clients** beside the client count refreshes the list while retaining drafts for clients still present. Standalone, muted, bypassed and other groups’ clients are excluded.
3. Expand a client below **Negative prompt** to edit its template and preview its seed and resolved text. **Save templates** or **Lock preview** saves the client templates alongside the main prompts. Locking only freezes the main prompts. Closing discards template drafts.

![Envy Seed, a PromptEnvy node with broadcast on, and two Envyous Clients, with no wires between them](node-director.png)

![A shared variable and the Hair client, each with its resolved result](director-editor.png)

Each client shows whether it follows its Director. Click that line to see where its seed, model, CLIP and LoRAs come from. Anything missing is named on the line itself. Click those rows or **Client Info** for the details, such as **Receiving sdxl_base from Main** or **Overriding Main with clip_detail**. The window also lists the variables and clients its text uses and what its outputs feed. **Show node** finds each source on the canvas. If nothing broadcasts under the client’s Director name, choose one of the **Follow** buttons to switch to a Director that does. To use a different model or CLIP, see [adapters](workflow.md#optional-model-and-conditioning-adapters).

![Client Info showing a model received from the Director and a CLIP overridden on the client](client-info.png)

### LoRAs on a client

![An Envyous Client with its LoRA list open under its text](client-loras.png)

The **LoRAs** bar under a client’s text shows how many LoRAs that text uses. Click **⌃** to open the list upward over the text, then turn LoRAs on or off, change weights, reorder or remove them. **Strip** shortens the tags to their filenames, which leaves more room for words. **Add LoRA** opens your LoRA library. The list edits the tags in the client’s own text, so both always agree, and other clients aren’t affected.

For more room to write, drag a bottom corner of the node. The extra height goes to the text. With Nodes 2.0, you can also drag the bottom edge of the text box itself.

### See who is broadcasting

A broadcasting PromptEnvy node has a softly breathing light, and its clients glimmer in the same color. Each Director name gets its own color, so you can tell groups apart.

![Two PromptEnvy nodes, one green and one blue, sending signals to their clients during a run](broadcast-lights.gif)

- While a workflow you queued runs, rings spread from the broadcaster, signals travel to each client, and the meter on the client’s card moves.
- Colors stay the same while a group is broadcasting. They are chosen again when you reload the page. With more than eight groups, colors repeat.
- Only nodes in the running job light up. Standalone, muted and bypassed clients stay dark, and so do two broadcasters that share a name.
- Choose **Still** under **Settings → PromptEnvy → Broadcast lights** to keep the colors without movement, or **Off** to hide them. If your system asks for reduced motion, the lights stay still.

Turning broadcast off hides the rows and stops directing that group. Switch clients to Standalone if they need to run without a broadcasting director.

Try these four clients with one director.

| Name | Template | Seed mode |
| --- | --- | --- |
| Hair | `{silver\|black\|auburn}` | derived |
| Light | `__lighting__` | derived |
| Base | `portrait, {{Hair}} hair, {{Light}}, <lora:portrait_xl:0.8>` | inherit |
| Upscale | `fine {{Hair}} hair, {{Light}}, <lora:portrait_krea:0.6>` | offset |

Replace the example LoRAs with installed files. Connect Base and Upscale to their respective branches. Use **text** for the full prompt, or **clean_text** for an encoder and **lora_stack** for PromptEnvy Apply LoRAs. Connect **seed** to a sampler's converted seed input. Leave the internal **snapshot** socket disconnected.

- Client references are case-sensitive and work in client templates. Use unique names like `Hair_Color` without spaces. A missing, duplicate or circular reference reports an error. The main positive and negative templates can’t reference clients.
- Use `{{Main.prompt}}` in an Envyous Client template to insert its Director’s resolved positive prompt. Replace `Main` with the matching Director name. For example, `{{Main.prompt}}, fine detail` appends text for an upscale pass. The client’s [LoRA mapping rules](#model-aware-lora-mappings) can replace or omit any matching LoRA tags in that text.
- Use `{{Main.text}}` for the positive prompt with LoRA tags removed or `{{Main.loras}}` for just its active LoRA tags. Click **Add LoRA** (the purple stack icon) in a client template inside Resolve & Preview, type `<lora:` in the client template to search and insert a LoRA, or use the [LoRA list on the client](#loras-on-a-client).
- **derived** hashes the master seed and client name. Renaming changes the derived seed. **inherit** copies the master. **offset** adds seed_value modulo 2⁵³. **fixed** uses seed_value independently, though references can still change. Standalone clients use seed_value and their own template without joining a director. The node shows **Seed Value** only when the chosen mode uses it.
- Each ComfyUI prompt submission resolves shared values once. Every image in a single batch shares the snapshot. Queue separate prompts to reroll. The preview uses current widget values, so changing seeds or wildcard files before queueing can change results.
- Keep client names and Director settings local. Connected seeds resolve when their upstream nodes run. API submissions must include the director and referenced clients in the prompt. Preview supports up to 256 clients. Use the standard ComfyUI prompt server and keep a group in one graph.
- With local seeds, only a client’s resolved text and seed enter its snapshot. Connected seeds can also add dependencies on referenced clients. Editing Upscale leaves Base's inputs unchanged. ComfyUI decides cache reuse and can still evict results. A fixed seed does not freeze wildcard files or model weights.

### Envy Seed and external previews

Add **Envy Seed** and give it an identity such as `EnvySeed 01`. PromptEnvy and Envyous Client automatically follow the first available source in the graph. Pick another under **Seed source**, or choose **Local** to use the original seed controls and client modes. A direct seed wire takes priority. The standard INT output can also feed a sampler.

- **🎲 Randomize each time** sets `-1`. Each queue draws one shared value per source.
- **⏸️ New Fixed Random Seed** draws once and keeps the value. You can also type a fixed integer from 0 to 9007199254740991.
- **♻️ Use Last Seed** starts disabled on Envy Seed. While the seed field stays at `-1`, the button shows the latest random draw as soon as the server prepares the queue, even for wireless broadcasts. You do not need to wait for the image to finish. Click it to fix that seed and reset the button until the next random draw. Use this after a random preview to repeat it on the next run.

**Resolve & Preview** shows the same source, seed and three actions above the prompts, so you can change a broadcast seed without going back to the node.

![Seed source, broadcast seed and the three seed actions above the prompts in Resolve & Preview](seed-bar.png)

Editing a broadcast from a receiver changes the source immediately for everyone, even if you close the editor without saving templates. Connected and broadcast clients use the supplied seed directly.

**Resolve** and **Reroll** request a fresh evaluation of connected inputs. The editor shows **External Seed** and compares successive results. A repeated value suggests a fixed source. A changed value could also come from a counter. The source controls whether its value advances. Standard seed controls advance before the preview is submitted. Resolve and Reroll copy the returned seed back to supported writable seed widgets on the connected node, including through simple reroutes. The rgthree Seed node keeps its random (`-1`), increment (`-2`) or decrement (`-3`) mode. Its last-seed display shows the draw used by the preview. Read-only outputs and edits made while waiting are left alone.

A connected preview submits a separate ComfyUI queue job for the required upstream inputs, including external seeds of fetched clients. It leaves out downstream generation and saving. Expensive upstream nodes can still run, and the preview appears in ComfyUI history.

### Envy Seed Repeater

Select an Envy Seed under **Source** and connect the repeater’s **seed** output to a sampler or another integer input. Each repeater follows the same draw as its selected source, including random draws. A direct wire takes priority. Choose **Local** to enter an independent seed.

| Mode | Source seed 42 and offset 5 |
| --- | --- |
| Fixed | 42 |
| Offset + | 47 |
| Offset - | 37 |

**Fixed** passes through the received seed unchanged. The two offset modes reveal **Offset value** and a read-only **Adjusted seed**. Arithmetic wraps modulo 2⁵³. The display shows pending until the first random draw is known.

### Shared variables

With **Director broadcast** on, expand **Variables** and choose **+ Add variable**. For example, name one `Eyes` and enter `{green|blue|brown}` as its template. Use `{{Eyes}} eyes` in the main positive or negative prompt, a client template, or another variable. Variables can use wildcard files. Only clients can reference other clients. Use unique names across variables, clients and named inputs. Up to 64 variables are supported.

To share an editable part of the prompt, put it in a Director variable named `SharedPrompt`. Use `{{SharedPrompt}}` in the main positive template and `{{SharedPrompt}}, fine detail` in the client template. Both receive the same variable value and can apply their own template text and LoRA mappings.

- **Lock** holds the displayed result across seed changes. **Unlock** returns to the template.
- **Reroll** advances just that variable's random stream. Dependent values update too. Random choices may repeat.
- **Save templates** commits the definitions, locks and rerolls to the workflow. Closing without saving discards variable edits. Use **Restore snapshot** in recorded history to restore these workflow settings.
- Click **Resolve** to refresh wired seeds after fetching clients.

### Model-aware LoRA mappings

Turn on **Director broadcast** and expand **LoRA mappings**. Add a rule with a name, target family, source LoRA, replacement LoRA, and weight. Set the client’s **Target family** (**LoRA Family** on the node) to match the rule. **Default family** is used when the client leaves its target blank.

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

### Director snapshots in prompt history

Enable **Record executed prompts** in the PromptEnvy history settings, turn on **Director broadcast** and queue a workflow that executes the main PromptEnvy node. After the job succeeds, open **Prompt History** and expand **Director** on its card. The connected browser reads the submitted job from ComfyUI history. Jobs that execute only clients, older entries and jobs without accessible queue history may have no snapshot.

Review the variable values, client prompts, effective seeds and mappings. **Restore snapshot** prompts before replacing the main prompt pair, recipe, lock state, master seed, variable definitions, rerolls, locks, LoRA mappings and matching client templates, seed modes, seed values and families. The same director name and one active Envyous Client per saved name are required. Missing or ambiguous clients stop the restore before edits. Extra clients keep their own settings but share the restored Director values.

Leave **Lock all recorded variable values** unchecked to restore the original locks. Check it to freeze the recorded values, then unlock individual variables in the editor to try variations. Client text is regenerated from templates on the next queue. The snapshot does not recreate graph wiring, external wildcard files, macro libraries, model weights or sampler settings. Changes to them can change results.

Snapshots are saved with history and included in JSON exports, including client text and relative LoRA paths. Review exports before sharing. When ComfyUI reports a cached main result with different client settings, the new snapshot gets its own entry.
