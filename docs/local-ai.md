[← PromptEnvy](../README.md) · [All guides](README.md)

# Zen and local AI

Rewrite text and read images with models on your computer.

## Rewrite highlighted text

In **Resolve & Preview**, highlight words in a positive or negative template or editable preview. Choose **Model** to discover and select a local chat model. Choosing a chat model in the Local AI playground also sets this browser’s default. For fast repeated edits, try a non-thinking 4B chat model kept loaded in Ollama or LM Studio.

Choose **Rewrite**, **Expand**, **Condense**, **Alternatives** or **Custom**. Custom instructions can be saved in your ComfyUI user profile. Ctrl+Shift+R requests Rewrite while text is selected if the browser passes the shortcut through. Use the toolbar if your browser reserves it for reload.

The menu opens beside the highlighted words. Pick an action or one of your presets on the left, then use a button on the right:

![The selection menu, with its action list beside large Stash, Launch and Zen buttons](selection-menu.png)

- **Stash** moves the words out of the prompt and keeps them in your Stash.
- **Launch** runs the chosen action at once.
- **Zen** opens the roomy workspace described below.

The button underneath shows your model and lets you choose another. With **Show all tools as icons** on, the menu shows icons without names too.

Close it with **✕**, Escape or a click elsewhere, and your words stay highlighted.

Review the original and suggested text with the full prompt's word or token count before and after. **Replace** changes the selection, **Append** inserts a comma and the suggestion immediately after it, and **Regenerate** retries. Cancel leaves the prompt alone. Use Ctrl+Z for native text undo in Chromium. Preview changes also support the editor’s Undo button.

Selecting text alone sends nothing to the model. Rewrites send only the selected prompt text by default. Enable **Let the model read the text around it** in Zen to send up to 240 characters on either side for context. The option resets when you leave Zen. Check server forwarding before using private text. Include entire LoRA tags, wildcards, variables and weighted groups when highlighting. PromptEnvy masks these expressions in the selection and rejects missing or reordered placeholders. Append is hidden for protected selections to avoid duplicating them.

### Zen

Zen puts your text, images and instructions on the left and the result on the right. Narrow windows stack them.

![Zen with the original text and instructions on the left and the rewrite on the right](zen.png)

**Choose a model** with the button at the top. It opens a dashboard of your GGUF files, model folders and ComfyUI text encoders, grouped by family. Click a model to choose it and see its details. **Can’t write text** holds embedding models and other formats that Zen is unlikely to run. Use the first menu, which starts on **This computer**, to list Ollama, LM Studio or llama.cpp instead. **Run on** sets CPU, partial GPU or full GPU for GGUF, and **Encoder type** is remembered separately for each ComfyUI encoder. **Rescan** looks for new files. **Use for scripts** saves the model as the default for local script calls. **Script defaults** at the top names the default for each call, or says **Not set**, and those models carry a **Script default** badge in the list. **Choose again** means the saved model is missing or its name matches more than one file. The selection menu uses the same dashboard.

![The model list grouped by family, with details for the chosen model](local-models.png)

- **What it’s good at** — A general note about the family, plus labels from the file, its name and its Hugging Face tags. Models marked **Sees images** can read reference images now. **Needs a projector to see images** means the mmproj file published with the model is missing. Badges on each row show quantization, MTP, vision, thinking you can switch off, reasoning that is always on, and tool calling. Hover one for an explanation. Thinking and tool badges come from the model’s chat template, so a file without one shows none. Zen itself doesn’t use tools.
- **Speed on this computer** — Average time per reply, tokens per second and loading time, kept separately for speed tests, text, images, Thinking and device. Finished replies from Zen, Local AI and scripts count. **Test speed** loads the model, warms it up, then times the same request with a reply of up to 128 tokens. Rows show tokens per second when known, preferring a speed test. Servers such as Ollama are not timed.
- **Analytics** — Each chart opens with its answer in a sentence, such as which model writes fastest. It compares every model unless you chose a family. Click **Filter** to narrow it by ability, file type or family, and the button names what is active. Searching works too. Bars rank the models, and lines on a bar mark up to 30 recent runs. The scatter chart compares speed with file size. Color shows whether a model ran on the GPU, in ComfyUI or on the CPU. Everyday replies differ in length, so use speed tests to compare models. **Test models** runs the missing speed tests one at a time and skips model folders, which run on CPU. **Stop testing** or closing the dashboard ends it.

  ![Analytics naming the fastest model, above ranked bars and a chart of speed against file size](model-analytics.png)

- **Average reply length** — In words and characters, counting only finished answers and not thinking. Speed tests are left out because their length is capped. The text isn’t kept. Compare models under **Analytics › Reply length**.
- **Average think time** — How long a thinking model thinks before it answers, by level, and how often it had to be stopped at the limit. Compare models under **Analytics › Think time**.
- **Hugging Face** — **Look up** hashes the file on your computer and searches huggingface.co by its file and folder name. It accepts only a repository that lists the same SHA-256, then shows its licence, downloads and an excerpt from the model card. A quantized model shows the original model’s description when one is available. The file, its hash and your prompts are never sent. Model folders are matched by their first weights file. **Look up all** checks every model without a saved result. Nothing is looked up until you click.
- **Vision tensors** — How many tensors in the file have “visual” or “vision” in their names. For GGUF models this counts the matching projector file. Quantized files can store extra tensors per layer, so compare counts only between files in the same format.
- **Lock and Delete** — **Delete…** asks first, then moves the model to the Recycle Bin on Windows. On other systems it deletes permanently, and the question says so. Click **Unlocked** to lock a model. The server refuses to delete a locked model, one that is generating, or a folder that also holds other models. A lock applies only to deletion in PromptEnvy. A GGUF model’s projector file is kept.
- **Filters** — Check abilities, such as Sees images or Thinking, and file types, such as GGUF. Models must have every checked ability and match any checked file type. The charts, speed tests and prompt tests use the same filters. In Analytics they are behind **Filter**.
- **Didn’t follow instructions** — Appears under a Zen reply. It saves the reply, the exact messages sent, the settings and a reason. Zen counts every finished reply by its settings without saving the text, so **Analytics › Error rate** can compare models, instructions, temperature, Thinking and more. Click the bell button again to remove a record. Only you decide what counts as an error.
- **Analytics › Kept** — Shows which models write replies you use. Each Zen generation counts once, however many choices it had, and pressing **Replace** or **Append** marks it as kept. Copying text by hand doesn’t count, and undoing doesn’t take it back. **Compare by › Instructions** shows whether a model suits tags better than prose. Models with few generations rank lower until there is more to go on. Beside it, replies are flagged automatically when they seem to refuse, repeat your text unchanged or add text such as “Here is…”. Counting starts with this version, covers models on this computer and saves only the counts and settings, never the text.

  ![Analytics naming the model kept most often, above ranked bars and the replies that were flagged](model-kept.png)

- **Analytics › Prompt tests** — Saves prompts with the result you expect and runs them on the models shown, with the temperatures and Thinking modes you choose. An embedding GGUF, such as `bge-small-en-v1.5`, scores each reply by cosine similarity to the expected result. Similarity measures meaning, so ⚠ separately marks replies that seem to add text such as “Here is…”. Use **Load file…** for a JSON list: `[{"name": "", "system_prompt": "", "instructions": "", "prompt": "", "expected": ""}]`. Name and system prompt are optional. Editing a test clears its results.

  ![Two prompt tests, with four models ranked by how close their replies are to the expected results](prompt-tests.png)

- Double-click a bar, dot or card in Analytics to open that model’s details.
- **A−** and **A+** change the dashboard’s text size.

Speeds, hashes, lookups and locks are saved in `user/local_models.sqlite3` in the PromptEnvy extension folder. Delete that file to clear them.

Resize Zen from the lower-right corner. Zen follows **Remember window size** and **Remember window placement** independently of the compact toolbar. Drag the full title bar to move the window, including partially off-screen. Double-click it to recenter. Zen also remembers the heights of its text boxes. If the browser is too small for the saved position, windows move into view and return to their place when there is room again. In the dashboard, search all families with space-separated fragments in any order. For example, `q4 qwen 8b` matches a path containing all three fragments. Press Enter to choose the first match. The Local AI chat, comparison and embedding pickers support the same search. **Runs** makes 1–8 sequential requests. Zen Alternatives runs at least three independent requests with one seed per choice. Incomplete replies are skipped and reported. Text appears in the result as the model writes it. **Cancel** stops the model and keeps it loaded.

**Thinking** in Zen and Local AI requests reasoning from compatible models. In Zen, the slider sets how long a model may think: **Light** (512 tokens), **Medium** (1,536), **Heavy** (4,096) or **Cram session** (12,288). At the limit, GGUF models, model folders and ComfyUI encoders stop thinking and answer from the thoughts they have. Local AI and prompt tests use Medium. Servers such as Ollama get the extra tokens but can’t be stopped early. The allowance is added to Max length and increases native context if necessary, so higher levels take longer, use more VRAM and may reload the model. The checkbox is off for models that can’t think and stays on for models that always do. Thoughts appear in their own collapsed box above the result, with a word count while the model thinks. Zen remembers whether you keep it open, and it follows the previewed choice. Replace and Append use only the final answer. Providers that do not expose reasoning have no panel. If a reply is cut off, cancelled or rejected, Zen keeps what was written and says why, but only a finished reply can be applied. If the answer itself is cut off, increase Max length in Generation settings.

**AI seed** is independent of workflow seeds. Check **Random** or enter -1 to draw a new starting seed on every generation. The AI seed field shows the actual starting value. Uncheck Random to reuse it, or type a fixed seed from 0–2147483647. Each run increments the seed and wraps to zero. Each card and its preview show the run seed. Seeded wording variation is on by default. When sampling, it uses the seed to choose a phrasing hint alongside the model’s sampler. Disable it under Generation settings to keep the instructions identical across seeds. Repeated wording is flagged on the card. Fixed seeds can help reproduce a result with the same backend and settings. Turning off **Sample** requests greedy decoding, which can produce duplicates.

**Generation settings** controls generated length in tokens, temperature, top K, top P, min P, repetition and presence penalties. Minimum length suppresses the GGUF end token, but other stop sequences may still end output. External servers receive seed, temperature, max tokens, top P and presence penalty, with support depending on the server. MTP and reusable inference state are unavailable. Zen saves sampling settings in this browser.

Highlight a phrase in Resolve & Preview and choose **Zen**. The larger, resizable workspace shows an editable **Your text** draft beside the result. Edit that draft before generating, or click **Apply text** to replace the original selection directly without AI. Surrounding text stays intact; closing Zen discards unapplied edits. Editing the draft clears previous generated choices. You can also shrink Zen with the **Compact** icon in its title bar and open it again with the lotus icon after generating to review the same suggestions.

Choose a template such as **Cinematic**, **Prompt tags** or **Natural language**, or type your own instructions. **Save preset** stores instructions in your ComfyUI profile under `PromptEnvy/ai_presets.json` by default. Instructions support multiple lines without a PromptEnvy character cap. Model context and server request limits still apply.

To replace Zen's own system message, open **Generation settings** and check **Enable custom system prompt**. Zen shows a warning first, because this isn't recommended for most people. Choose **Enable**, then write yours under **System prompt**. Uncheck the box to go back to Zen's message and keep your text, or choose **Restore default** to clear it. A saved prompt does nothing while the box is unchecked. The model still receives your editing instructions and selected text.

**Save system prompt** writes the custom system prompt to `PromptEnvy/ai_system_prompt.txt` in the active ComfyUI profile by default. Zen shows the full path after saving. The previous saved copy is kept as `ai_system_prompt.txt.bak`. An existing browser-stored prompt appears as a draft until you save it to the profile.

Zen keeps its size while sections such as **Generation settings** slide open, and scrolls to show them. Drag its bottom-right corner to resize it. What the model is doing shows beside the title. The model button, Compact and **Debug** (the bug icon) sit at the right of the title bar. Debug shows the latest batch of model inputs, including system instructions, protected placeholders and any surrounding text you enabled. It shows messages before backend chat formatting and tokenization. The debug view stays in memory for this editor session.

Click **Generate** or press Ctrl+Enter in the instructions box. **Alternatives** requests at least three versions. Hover over a choice to preview it and click to keep it selected. Moving away from the choices restores the selected result.

**Replace** and **Append** use the selected result.

## Zen reference images

To use an image inside a workflow instead of by hand, see [Envy Image Traits](images.md#envy-image-traits).

### ComfyUI Text Generation with safetensors

Click **Vision** (the purple eye icon) and open the model list. Under **ComfyUI text encoders**, choose one marked **sees images**, such as `qwen3vl_4b_bf16.safetensors` with **krea2** on a recent ComfyUI build. Keep **Use default template** enabled. Attach one to four images, select **Describe image** or supply instructions, and click **Generate**. No GGUF projector is needed.

Some encoders only prepare prompts for an image model, such as the shortened Qwen3-VL 32B for MiniMax H3. ComfyUI also can’t generate text with Qwen 2.5 VL. Both are listed under **Can’t write text**, and still work in your image workflows.

Every ComfyUI TextGen request, including text-only Zen and `{local.textGen(...)}`, runs in a separate Python process. The first request loads the encoder, which needs enough free VRAM alongside ComfyUI. Later requests reuse it while it stays loaded. A failed request never retries inside the server. **Force eject** stops the worker. Zen requires an idle workflow queue. Scripts can run within their own queued workflow.

With references attached, Zen refuses to generate if the tokenizer omits image tokens. Debug shows the image dimensions and encoder type.

### GGUF

1. Place a vision-capable GGUF and its matching **mmproj** GGUF together in a dedicated directory such as `ComfyUI/models/LLM/Qwen2.5-VL/`. Keep `mmproj` in the projector filename. Text-only models cannot interpret images.
2. Click **Vision** (the purple eye icon) next to a prompt field, including an empty field, or open **Images** inside Zen. Choose a GGUF marked **sees images** in the model list.
3. Add up to four PNG, JPEG, WebP or GIF references by file, drop, clipboard or direct public image URL. The ComfyUI server downloads URLs. Auto reads each projector’s type and width to find one built for the model, preferring one beside it. Older projectors without this information need to be the only one beside the model. Otherwise click **Rescan** in the model list and choose the file under **Advanced image options**.
4. Choose **Describe image**, **Extract style**, **Extract subject**, **Merge references**, **Reverse prompt**, **Compare prompt** or custom instructions. Generate, review and choose **Replace** to insert at the cursor or replace the selection.

Auto recognizes Qwen2.5-VL by filename, Qwen3-VL and Qwen3.5 by filename or model type, and tries generic MTMD when a dedicated handler is unavailable. Select a handler manually for renamed models. Select LLaVA 1.5 or 1.6 explicitly. Run the `native_ai.py --check-gpu` or `--check-gguf` diagnostic to list handler classes. Model architecture, projector and chat template support depend on the installed llama-cpp-python build. Version 0.3.19 lacks the generic MTMD handler. No automatic backend upgrades are performed.

Images are converted to JPEG and sent to the ComfyUI host for local inference. Zen keeps attachments in memory until you leave Zen. Debug shows dimensions, handler and projector. Lower **Max edge** or use fewer images if context or VRAM runs out. Zen requests at least 4,096 context tokens per attached image.

### Optional private Qwen vision backend

**Default GGUF** uses your existing CPU or GPU backend. If it already provides the Qwen handler you need, you don’t need to install anything else. **Private · JamePeng** uses a separate Python package directory. **Auto** uses that directory for Qwen3-VL and Qwen3.5 images when configured. Qwen3.5 text also uses it, because older builds cannot load that model. Other text-only runs use your normal backend. Debug shows the actual handler, backend and version after a successful run.

For Windows portable, choose a [JamePeng wheel](https://github.com/JamePeng/llama-cpp-python/releases) compatible with your embedded Python, GPU, CUDA and driver. From the portable root, substitute your downloaded wheel path below and use a fresh target directory. Skip the pip line if you already have the fork in a separate directory and point the setup command there.

~~~powershell
$py = ".\python_embeded\python.exe"
$node = ".\ComfyUI\custom_nodes\ComfyUI-PromptEnvy"
& $py -m pip install --no-deps --target .\envy_vision "C:\Downloads\YOUR_WHEEL.whl" diskcache
& $py "$node\native_ai.py" --set-vision-backend .\envy_vision --gpu
~~~

The probe checks initialization, Qwen handler availability and GPU offload before writing `user/gguf_vision_backend.txt` in PromptEnvy. Omit `--gpu` for CPU builds. A successful probe does not guarantee compatibility with a particular model or projector. Select **Default GGUF** to bypass the private build. No weights are downloaded.

To inventory existing safetensors without loading weights, run the following from the same PowerShell session.

~~~powershell
& $py "$node\vision.py" .\ComfyUI\models\text_encoders
~~~

The report counts common vision tensor names per file and flags missing nearby configuration files. Shards may contain only part of a model. Use the ComfyUI Text Generation engine to try supported vision encoders.

## Native model status and Force eject

GGUF and ComfyUI TextGen models stay loaded for five minutes after a request, so the next one skips loading. Change this in **Settings → PromptEnvy → Keep local model loaded**. Use 0 to unload right away. **Free VRAM** in the status row unloads the model now. Queueing a workflow, choosing another model or changing its context or GPU layers also unloads it. Only one model is kept at a time.

The rewrite toolbar and Local AI panel show the active native model, elapsed seconds, CPU or requested GPU layers, and progress through loading, generating or embedding, and unloading. A star at the start of the status stays in one place, turns while the model works and changes color: amber while loading, green while generating, blue when loaded and ready, red while stopping and a small gray star when idle. Ollama, LM Studio and llama.cpp servers don’t report their progress, so a green star turns beside the waiting message instead.

![The model status while loading in amber, generating in green and loaded in blue](model-status.png)

Open **Model** in the toolbar to choose CPU, Partial GPU with a layer count, or Full GPU. Use Full GPU with a GPU-enabled llama-cpp-python build and enough free VRAM.

**Force eject** stops the displayed PromptEnvy native worker and discards its result. Wait for **Idle** before retrying. Text appears as it is generated. **Cancel** or closing the panel stops the model within about two seconds and normally keeps it loaded. Ollama, LM Studio and llama.cpp servers show text only when finished and may keep running after you cancel. The worker is shared across users of the ComfyUI host, so check which job is active. Ejection leaves image generation models and external inference servers alone.

## Local AI playground

Open **Resolve & Preview → Suggestions → Local AI** on either side. **ComfyUI folders** scans automatically when opened. Expand **Model folders and backends** to see scanned roots, missing paths and access errors. Discovery works without loading weights or starting another server.

![The Local AI window with two chat models’ versions of a prompt under the model choices](local-ai-playground.png)

### Native model files

PromptEnvy searches ComfyUI’s models directory and registered model roots (including extra model paths, excluding custom nodes and configs). For additional locations, copy [ai_paths.example.txt](../user/ai_paths.example.txt) to `user/ai_paths.txt`. Add one absolute folder per line, such as `D:\Models\LLM`, then click **Discover models**. Nested directory links are skipped. A linked folder can be added explicitly as a root.

- **GGUF** needs the optional `llama-cpp-python` package in ComfyUI’s Python environment. For Windows portable, run the following from the folder containing `python_embeded` and restart ComfyUI. Use a compatible GPU wheel instead if you want offloading.
  ```powershell
  .\python_embeded\python.exe -m pip install --only-binary=llama-cpp-python --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/cpu llama-cpp-python
  ```
- **Hugging Face** uses the local Transformers and PyTorch installation on CPU. Choose a complete directory with `config.json`, tokenizer files and `model.safetensors` or its shard index. Chat requires a supported causal language model and chat template. Ranking uses mean pooling. Custom Python model code is disabled. Individual ComfyUI text encoder files are insufficient.
- **Role labels** are filename hints. Both pickers show all candidates with likely matches first. Image generation GGUFs, unsupported architectures and incomplete models may appear but cannot perform these tasks.
- **Context** defaults to 2,048 tokens. **GGUF device** defaults to CPU. Choose Partial GPU with a layer count or Full GPU with a GPU-enabled build. Start small if image models are already loaded. Native requests keep one model loaded at a time. Timings include loading.

Use trusted model directories only. Any user with access to this ComfyUI instance can see scanned paths and run these models.

### External inference servers

Alternatively, start an OpenAI-compatible server on the same machine as ComfyUI. Select a provider and click **Discover models**. These providers list only served models and need no additional PromptEnvy dependencies.

| Provider | Default port | Optional server environment variable |
| --- | --- | --- |
| Ollama | 11434 | `PROMPTENVY_OLLAMA_PORT` |
| LM Studio | 1234 | `PROMPTENVY_LMSTUDIO_PORT` |
| llama.cpp | 8080 | `PROMPTENVY_LLAMACPP_PORT` |

1. Review the prompt and candidate tags. The panel starts with up to 32 recommendations from enabled sources. You can enter your own comma-separated tags or leave them blank for expansion.
2. Optionally select an embedding model and click **Rank tags**. This reorders candidates by cosine similarity to the prompt and displays the top eight scores. You can switch servers and rediscover models without losing the tag order.
3. Select a chat model and optionally a second model on that server. **Expand prompt** sends each the same prompt and first eight tags in sequence. Results show elapsed request time and output tokens when reported. Loading time may be included.
4. Edit a result and click **Replace template** to apply it to that side. PromptEnvy masks LoRA tags, wildcards, variables and weighted groups before sending the prompt. A reply that loses one can’t replace the template. Check any syntax the model added before resolving. Closing the panel discards drafts. A running request may finish on the provider after closing.

The ComfyUI server connects to `127.0.0.1` using `/v1/models`, `/v1/embeddings` and `/v1/chat/completions` without authentication. Each model must support its selected endpoint. For llama.cpp, serve an embedding model with embeddings enabled for ranking. Short, non-thinking chat models work best with the 512 output token limit. The provider manages VRAM and model unloading.

**Server privacy** — external discovery requests only model IDs. Ranking and expansion send the visible prompt and candidate tags to the selected server. Check provider logging and cloud forwarding before using private text. Anyone with access to these ComfyUI routes can request inference, so use a trusted installation.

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

Only a successful initialization and GPU capability check enables the new directory in `user/gguf_gpu_backend.txt`. This check does not load model weights. Use --check-gpu to repeat the check. In the rewrite toolbar choose Model and select Full GPU or Partial GPU. Verify GPU memory use with nvidia-smi during a rewrite. CPU uses your original CPU backend, or this one without the GPU when no other is installed. Each setup run creates a fresh folder, including failed attempts.
