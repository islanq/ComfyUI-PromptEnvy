# PromptEnvy

> *Make every other prompt box green with envy.*

PromptEnvy is a prompt workspace for [ComfyUI](https://github.com/comfyanonymous/ComfyUI). Write one template with choices and wildcards, see exactly what it becomes before you generate, and let your own history help you write the next one.

![The PromptEnvy editor, with prompt templates on the left and the resolved prompts on the right](docs/editor.png)

## Highlights

- **See the prompt before you queue it.** Resolve a template, reroll it, edit the result, and lock the version you like.
- **Templates that do more.** Combine weighted choices, nested wildcards, conditions, variables, and reusable snippets.
- **Suggestions that learn from you.** Next words, tags, and LoRA pairings come from your own recorded prompts.
- **A visual LoRA browser.** Search by any word, see trigger words and your usual weights, and save sets as stacks.
- **Local AI built in.** Rewrite text or describe an image with GGUF models, ComfyUI text encoders, Ollama, LM Studio, or llama.cpp.
- **One director, many prompts.** Share seeds, variables, and LoRA choices across every stage of a workflow.
- **Find tools by color.** Icons on the node and in the editor are green for writing, blue for saved work, amber for cleanup and checks, and violet for Director. Colors follow ComfyUI's light and dark themes, and you can show [icons, text or both](docs/editor.md#global-window-and-lora-settings).

## Change it once, everywhere

One PromptEnvy node can direct prompts anywhere in the graph, with no wires. Change a shared word, and every stage that uses it follows. Shared seeds keep the stages in step, and matching lights show which prompts belong together. [Read the director guide](docs/director.md).

![Side by side: changing two words in four plain prompts takes 16 clicks and 66 keys. With shared words it takes 8 clicks and 15 keys](docs/compare-director.webp)

## It learns how you write

A tag list offers everyone the same words. PromptEnvy also learns from the prompts you run, so its ideas sound like you. It all stays on your computer.

### Suggestions made for you

Write a subject, and the menu offers what you usually pair with it. Change the subject, and the ideas change too. Keep pressing **Tab** to finish the thought. [Read the suggestions guide](docs/suggestions.md).

![Typing a prompt about a lighthouse keeper and accepting ideas from past prompts, then getting different ideas for a clockmaker](docs/demo-suggestions.webp)

### Your own embedding, in seconds

Collect well-loved public prompts for your model, pick the ones you like, and train. In our test, 661 prompts took about 3 seconds on the CPU. Then slide between your style and the community's, and watch the suggestions change. [Read the community guide](docs/community.md).

![Training an embedding, sliding the balance between personal and community wording, and using the result while typing](docs/demo-embedding.webp)

### Analytics about your own work

See which words you lean on, which models and LoRAs you rate highest, and how your habits change from day to day. [Read the history guide](docs/history.md).

![The prompt dashboard showing runs per day, common phrases, and the most used models and LoRAs](docs/demo-dashboard.webp)

Suggestions and analytics start once you turn on **Settings → PromptEnvy → History → Record executed prompts**. The demos use made-up prompts.

## Install

1. Clone this repository into ComfyUI's `custom_nodes` folder:

   ```bash
   cd ComfyUI/custom_nodes
   git clone https://github.com/islanq/ComfyUI-PromptEnvy.git
   ```

2. Restart ComfyUI and refresh your browser.

The core features need no extra Python packages. GGUF models need `llama-cpp-python`, and some Krea 2 features need ComfyUI 0.29.0 or later. The guides list what each optional feature needs.

## Quick start

1. Add a **PromptEnvy** node and connect **positive** to the text input of a **CLIP Text Encode** node. For a negative prompt, right-click the node, choose **Show negative prompt**, then connect **negative** to a second one. Nodes 2.0 always shows the negative outputs.
2. Keep the example prompt, `a {red|blue} bicycle, __lighting__`, and click **Resolve & Preview** or press **Ctrl+Alt+P**.
3. Click **Reroll** for another version. Choose **Lock preview** to keep one exactly as shown, or **Save templates** to keep it changing with the seed. A fixed seed repeats a result.
4. Queue your workflow.

![The PromptEnvy node connected to two CLIP Text Encode nodes](docs/node-promptenvy.png)

![Rerolling one template into four different prompts](docs/demo-reroll.webp)

To get suggestions based on your own prompts, turn on **Settings → PromptEnvy → History → Record executed prompts**. Recording is off by default.

## Template syntax

| Write | To get |
| --- | --- |
| `{red\|blue}` | One choice at random |
| `{2::red\|1::blue}` | A weighted choice, here twice as likely to be red |
| `__lighting__` | A random line from `wildcards/lighting.txt` |
| `{if portrait?soft light\|wide angle}` | A choice that depends on the prompt so far |
| `${color={red\|blue}}` then `${color}` | One pick, reused wherever you need it |
| `{{caption}}` | Text from a connected input |
| `{{@studio_light}}` | A saved snippet |
| `<lora:style.safetensors:0.8>` | A LoRA, applied by **PromptEnvy Apply LoRAs** |

Learn more in [Templates and wildcards](docs/templates.md) and [Micro-scripts](docs/scripts.md).

## A closer look

### Find the right LoRA

Browse with thumbnails, trigger words, and stats from your own runs. Click a card to add it to the prompt. [Read the LoRA guide](docs/loras.md).

![The LoRA browser with one LoRA's trigger words, usual weight and stats open beside the grid](docs/lora-browse.png)

### Clean up every prompt the same way

Build ordered recipes that remove duplicates, fix weights, and replace text, and see what each step changes. [Read the recipe guide](docs/recipes.md).

![A cleanup recipe with each change highlighted in the color of its step](docs/recipe-result.png)

### Rewrite with local AI

Open Zen to expand, restyle, or condense any part of a prompt with a model on your own computer. Compare the result with your text before you use it. [Read the local AI guide](docs/local-ai.md).

![Zen with the original text and instructions on the left and the rewrite on the right](docs/zen.png)

## Nodes

| Node | What it does |
| --- | --- |
| **PromptEnvy** | Resolves positive and negative templates |
| **PromptEnvy Input** | Adds named text to a template |
| **Envyous Client** | Gives another part of the workflow its own prompt, driven by a shared director |
| **Envy Seed**, **Envy Seed Repeater** | Share one seed without wires |
| **PromptEnvy Apply LoRAs** | Loads the LoRAs named in a prompt |
| **Envy Load Adapter**, **Envy Adaptation Loader** | Load LoRAs and encode the prompt in one route |
| **Envy Load Image URL** | Loads an image from a web address |
| **Envy Image Traits** | Describes an image's style, subject, lighting, and more for use in a prompt |
| **Envy Identity Edit** | Edits a photo with Krea 2 while keeping the person recognizable |
| **PromptEnvy Sweep**, **PromptEnvy Comparison Grid** | Compare variations side by side |
| **PromptEnvy Condition**, **PromptEnvy Switch** | Choose a branch based on the prompt |
| **Envy Trigger**, **Envy GO** | Run one branch with a button |
| **Envy Thief** | Reads widget values from another node |
| **Envy Info**, **PromptEnvy Save Image** | Inspect generation details and save them in a PNG |

See most of them wired up in [Workflow nodes](docs/workflow.md).

## Guides

| Guide | What it covers |
| --- | --- |
| [Prompt editor](docs/editor.md) | Write templates, preview results, and reuse text. |
| [Templates and wildcards](docs/templates.md) | Choices, wildcard files, conditions, and named inputs. |
| [Micro-scripts](docs/scripts.md) | Random numbers, local text generation, Civitai prompts, and your own functions. |
| [Cleanup recipes](docs/recipes.md) | Ordered cleanup steps for finished prompts. |
| [Suggestions](docs/suggestions.md) | Autocomplete, next words, and wording ideas from your history. |
| [Community embeddings](docs/community.md) | Learn wording from well-loved public prompts. |
| [Prompt history](docs/history.md) | Record, search, compare, and analyze your prompts. |
| [LoRAs](docs/loras.md) | Find, organize, and apply LoRAs. |
| [Zen and local AI](docs/local-ai.md) | Rewrite text and read images with models on your computer. |
| [Working with images](docs/images.md) | Steer prompts with images, and read or save prompt metadata. |
| [Director, clients, and seeds](docs/director.md) | Share one set of choices across a whole workflow. |
| [Workflow nodes](docs/workflow.md) | Compare, branch, inspect, and connect. |
| [Storage and backups](docs/storage.md) | Where your data lives, and how to move it. |
| [Development](docs/development.md) | Code layout, tests, and extension points. |

There is also a [standalone prompt reader](docs/images.md#standalone-image-prompt-reader-for-windows): one HTML file that shows the prompts saved in an image, with no ComfyUI or internet connection needed.

## Privacy

Your prompts, history, and trained suggestions are stored in your own ComfyUI installation and browser. PromptEnvy goes online only for features you choose to use, such as Civitai prompts, LoRA and model lookups, image links, or a custom tag dictionary.

Workflows and saved images can contain your prompts and settings, so review them before sharing. If other people can reach your ComfyUI server, read [Storage and backups](docs/storage.md) first.

## Good to know

- The Krea 2 Identity Edit V2 LoRAs are a separate download. They are free for personal, non-commercial use, and commercial use needs a license from their author. See [Envy Identity Edit](docs/images.md#envy-identity-edit).
- Envy Identity Edit builds on methods from [comfyui-krea2edit](https://github.com/lbouaraba/comfyui-krea2edit) (Apache-2.0).

## Help and contributing

Found a bug or have an idea? [Open an issue](https://github.com/islanq/ComfyUI-PromptEnvy/issues). To work on the code, start with the [development guide](docs/development.md).

## License

PromptEnvy is available under the [MIT License](LICENSE). The bundled fonts and icons keep their own licenses, listed in [Third-party notices](THIRD_PARTY_NOTICES.md).
