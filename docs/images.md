[← PromptEnvy](../README.md) · [All guides](README.md)

# Working with images

Steer prompts with images, and read or save prompt metadata.

## Envy Load Image URL

Paste a direct public HTTP or HTTPS image link into **url** or connect **EnvyInfo → source_url**. Connect **image** to **Preview Image**. The **mask** output marks transparent areas in white.

Enable **save_original** to keep the original file in `input/PromptEnvy/`. Identical downloads share one file. Supports PNG, JPEG, WebP and GIF up to 32 MiB and 32 megapixels. Animated images use the first frame. Avoid private links or tokens because workflows can store URLs.

## Envy Image Traits

Use a reference image to steer a prompt by style, theme, number of people and more. A vision model describes the traits you choose, and you place them in your template.

![Envy Image Traits connected to the PromptEnvy inputs socket](image-traits.png)

1. Connect **Load Image** or **Envy Load Image URL** to **image**, and the node’s **inputs** output to **PromptEnvy → inputs**.
2. For Krea 2, connect the **CLIP** your workflow already loads and keep **model** on **Connected CLIP**. No second model is loaded. The encoder file must include its vision weights, such as `qwen3vl_4b_fp8_scaled.safetensors`.
3. Turn on the traits you want and insert them by name, for example `{{people}} in a night market, {{theme}}, {{style}}`.

| Trait | Describes |
| --- | --- |
| `{{people}}` | How many people or human-like characters are visible, or `no people` |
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

## Krea 2 reference images

Krea 2’s text encoder can see, so it can read a reference image directly instead of a description. Set up the [adapter route](workflow.md#optional-model-and-conditioning-adapters) and connect one or two images to **image** and **image_2** on PromptEnvy.

![A reference image connected to PromptEnvy through the adapter route](reference-images.png)

| Method | Connect | Good for |
| --- | --- | --- |
| Vision only | Images, with no VAE or LoRA | Loose likeness and theme |
| Style reference | Images, a VAE on **EnvyLoad Adapter → vae** and [Ostris’s style reference LoRA](https://huggingface.co/ostris/krea2_turbo_style_reference) in the prompt, such as `<lora:krea2_style_reference:1>` | Applying an image’s style to a new prompt |

- Connect **model** and **condition** from **EnvyAdaptation - Loader** to the sampler.
- Refer to the images as `Picture 1` and `Picture 2`, for example `two friends in a night market, in the style of Picture 1`. An image used alone is always `Picture 1`.
- Load the encoder with type **krea2**. The file must include its vision weights.
- The style LoRA was trained for Krea 2 Turbo with one or two images. This method needs ComfyUI 0.29.0 or later. Leave **vae** empty when you aren’t using a reference LoRA. If the style LoRA runs without a VAE, PromptEnvy shows a warning, because the style comes out weaker.
- For a fixed prompt, set PromptEnvy’s **Seed Control** to **fixed**. A new prompt seed makes ComfyUI repeat the encoding and sampling even when the text stays the same.
- References apply only to the positive prompt. Broadcast clients don’t receive them.
- PromptEnvy’s text outputs can’t carry images, so connecting an image without an adapter stops the run with an explanation.
- Image masks are not supported.

## Envy Identity Edit

Change a photo while keeping the person recognizable, or place a person into a scene. This uses the [Krea 2 Identity Edit LoRAs](https://huggingface.co/conradlocke/krea2-identity-edit) and needs ComfyUI 0.29.0 or later. No other node pack is required.

![Envy Identity Edit between PromptEnvy and EnvyAdaptation - Loader](identity-edit.png)

1. Set up the [adapter route](workflow.md#optional-model-and-conditioning-adapters) and connect your photo to PromptEnvy’s **image**. For two images, connect the scene to **image** and the person to **image_2**.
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

### Compare several edits in one run

![One photo edited with a red raincoat, a denim jacket and a green wool coat](identity-edit-sweep.png)

1. Add **PromptEnvy Sweep**. Set **mode** to **values**, enter `{{variant}}` as its **positive** and one phrase per line under **values**, such as `a red raincoat`.
2. Connect Sweep’s **positive** to PromptEnvy’s **input_1**, and use it in the prompt: `Dress her in {{input_1}}. <lora:krea2_identity_edit_v2:1>`.
3. Set **Seed Control** to **fixed** on PromptEnvy and KSampler.
4. Connect the decoded images and Sweep’s **labels** to **PromptEnvy Comparison Grid**, then its **grid** to Preview Image.

Each phrase takes as long as a separate edit. See [Comparison grids](workflow.md#comparison-grids) for the other modes.

The image fitting, placement and fidelity follow [comfyui-krea2edit](https://github.com/lbouaraba/comfyui-krea2edit) (Apache-2.0).

## Import prompts from an image

Drop a PNG, WebP, JPG or JPEG file onto the open PromptEnvy editor, or click **Import image** to open the local image reader, then **Choose image**. Choose a source, review the two text fields and check the templates you want to replace. **Apply to templates** edits the draft. Use **Resolve** to preview or **Save templates** to commit. Empty fields start unchecked, and closing the window leaves your draft alone.

![The image reader showing the prompts found in a saved image](import-image.png)

Expand **Embedded workflow · JSON** to inspect the formatted workflow or API prompt, even if a custom node has no recognized prompt fields. **Pop out JSON** opens it in a separate window. Select text, choose **Positive** or **Negative**, then insert at the saved cursor, replace the template, or append. The selection is copied literally, including any quotes or JSON escapes you highlight. Workflow JSON can contain private paths or credentials, so review it before sharing.

- PromptEnvy records offer resolved text and original templates, including individual comparison tiles.
- ComfyUI prompt graphs can supply PromptEnvy node text or positive and negative text from standard sampler connections to CLIP Text Encode. For workflow-only files, individual supported text nodes appear as fallback choices. Custom conditioning chains may be unreadable.
- A1111 generation parameters can come from PNG text, EXIF UserComment or JPEG comments. The settings line is excluded.

The browser reads metadata from files up to 64 MiB. In ComfyUI, the importer also sends the image and extracted metadata to the server to store a reduced WebP preview and metadata in the active profile’s `PromptEnvy/imports.sqlite3`. Imports with identical original bytes share one record. Open **Gallery** to search by filename, hash, or metadata. Click an image to open its preview.

![Imported images in a grid under the search box](import-gallery.png)

Imported text follows normal template syntax when resolved. If an image was re-encoded or shared without its metadata, try the original.

## Standalone image prompt reader for Windows

Download [PromptEnvy.html](../standalone/PromptEnvy.html) using GitHub’s **Download raw file** button. Keep the `.html` extension. Double-click the file to open it in a current Edge or Chrome browser. You can move it anywhere or create a desktop shortcut. No installation, server, internet connection or ComfyUI workflow is needed.

Drop a PNG, JPEG or WebP file into the window or use **Choose image**. Choose a source to inspect a template, resolved prompt or grid tile, then copy either prompt or save both as UTF-8 text. **Clear** removes the current image and prompts from the page. The same metadata limitations as the editor apply.

## Saving PNG metadata

Use **PromptEnvy Save Image** in place of Save Image for outputs you want to annotate. Connect the decoded **IMAGE** to **images** and the matching PromptEnvy **metadata** output to **metadata**. Optionally wire the same integer that feeds KSampler's seed to **sampler_seed**. The prompt seed alone cannot identify the sampler seed.

The PNG contains a JSON text field called `promptenvy` alongside ComfyUI's usual prompt and workflow fields. The main node records the submitted templates, resolved positive and negative text, prompt seed, wildcard picks, Director values, family and cleanup settings. Locked runs record the literal text submitted to the node. Review these details before sharing. ComfyUI's `--disable-metadata` suppresses all of these fields.

For individual sweep images, wire Sweep's **metadata** directly to the saver alongside VAE Decode's images. Sweep records include the row, label and configured sampler seed. Connect that seed to KSampler to keep the record accurate.

For comparison sheets, also connect Sweep's **metadata** to Comparison Grid's **metadata**. Pair **grid** with **grid_metadata** to save the column count and ordered tile records, or pair **selected_image** with **selected_metadata** to save just the chosen run. Keep one decoded image per sweep row.
