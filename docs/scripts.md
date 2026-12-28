[← PromptEnvy](../README.md) · [All guides](README.md)

# Micro-scripts

Random numbers, local text generation, Civitai prompts, and your own functions.

## Generate text locally

Select a ComfyUI TextGen encoder or a local GGUF chat model in Zen and click **Use for scripts**. The model dashboard shows the current choice under **Script defaults**. Each backend keeps its own default under **Settings → PromptEnvy → Scripts**. Alternatively pass the installed model name as argument three. With no selection, a single eligible model is picked automatically. GGUF defaults to CPU. Set GPU layers to -1 for full offload.

```text
${subject={a fox|a hare}}
${scene={local.textGen("Write one cinematic sentence", "${subject} crossing a frozen lake")}}
${scene}
```

```text
{local.ggufGen("Add soft morning light", "a cabin, snow", "chat.gguf", 42, 256, 0.8)}
```

Both functions take `instructions, text, model, seed, max_length, temperature, top_k, top_p` in that order. Only the first two are required. Use `""` for the saved model and `-1` to draw a seed from the prompt. Remaining defaults are 512 tokens, 0.7, 40 and 0.95. TextGen accepts an optional final encoder type. GGUF accepts GPU layers and context size (default 2048) after top_p. Quote arguments containing commas. The final answer is inserted literally. Reuse a variable to avoid running the model again. Up to four local calls can run per prompt. Resolving imported templates may load installed models and consume GPU memory.

## Resolution order

Choose **Settings → PromptEnvy → Scripts → Resolution order**. **As written** (default) resolves from left to right. **Local text first** gives choices and wildcards priority over independent functions at the same nesting level. **Functions first** reverses that priority. Changing the order can change which operation uses each seeded draw. Conditional choices still see earlier output, and unselected branches stay inactive.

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

## Inspect a Civitai response

Open **API debug** on Envy Info or in **Resolve & Preview → More**. Switch from **Selected image** to **Response within rating** for the returned image records, including records without usable prompt text. Refresh reads local data without repeating the search. Results are separated by profile, API key and rating and expire after 15 minutes or a server restart. The latest lookup may come from another node or tab. It never supplies metadata for an unrelated generation.

![Details of the last image that Civitai returned, with its prompt, rating and settings](api-debug.png)

For a previously locked prompt, restore the original templates, resolve the API expression again and lock the new preview. Only the selected records are saved with the workflow. Jobs submitted without workflow metadata cannot recover locked source records.

## Civitai images endpoint

Type `{api.civitai.images.` for the [images endpoint](https://developer.civitai.com/site/reference/images) parameters. The editor reads the same [provider definition](../providers/civitai.json) that validates requests. Type a dot after a setter for the next option.

```text
{api.civitai.images.limit(150).page(2).modelId(827184).fetchUrl()}
{api.civitai.images.limit(100).sort(Newest).getRandomPrompt(krea2, sky)}
{api.civitai.images.baseModels("Krea 2", "Krea 2 Turbo").tags(outdoors, sky).fetchUrl()}
```

- `images.fetchUrl()` selects a prompt from the returned images. Its defaults are 50 results, Most Reactions and AllTime. Omit the family for an unrestricted base model search.
- `images.getRandomPrompt()` builds on the same request with 200 results and Most Collected by default. Explicit setters win. Both actions request images with metadata and tags and enforce the profile rating. Read the selected image URL from Envy Info.
- `page` starts at 1. Civitai honors it only for imageId or modelId without modelVersionId. Elsewhere, use `.cursor("...")` with the exact `nextCursor` from Envy Info’s `api_sources`. A cursor takes precedence over page.
- `limit` accepts 0–200. Civitai documents special behavior for 0, including potentially unlisted results. The `max_results` helper accepts 1–200.
- A standalone setter such as `{api.civitai.images.limit(150)}` emits no text. It applies to later calls in the same prompt field, including shorthand calls.

To add an ordinary query parameter, edit the endpoint’s `parameters` in [providers/civitai.json](../providers/civitai.json) and restart ComfyUI. For example, `"page": {"type":"integer","min":1}` creates the validator and suggestion. Omit `default` to leave an unused parameter out of the query. New services still require a registered Python adapter for transport, authentication and response handling.

## Compatible shorthand

```text
{api.civitai.max_results(150).sort(Newest).getRandomPrompt(krea2, sky)}
{api.civitai.family(krea2).tags(outdoors, sky).period(Week).fetchUrl()}
```

Each example returns one seeded prompt. A chain ending in `getRandomPrompt` or `fetchUrl` applies its options only to that call. Both actions fetch from the fixed Civitai images endpoint. Connect Envy Info’s **source_url** for the image URL.

```text
{api.civitai.max_results(150).sort(Newest)}
{api.civitai.getRandomPrompt(krea2, sky)}
```

A chain without a fetch sets defaults for later expressions in that prompt field. It inserts no text and makes no request. Defaults reset for each field and resolution. Use `max_results` or `limit` for 1–200 candidates. For other [images API query parameters](https://developer.civitai.com/site/reference/images), use the exact API spelling, e.g. `.modelVersionId(12345)` or `.param("modelVersionId", 12345)`. Unknown parameters may be ignored or rejected by Civitai. Never put credentials in an expression. Options are URL-encoded and sent to Civitai. Routing, authentication, rating and required metadata options remain managed by PromptEnvy.

## Define your own functions

Copy [user/functions.example.txt](../user/functions.example.txt) to `user/functions.txt`. Edit it in a text editor, restart ComfyUI and refresh the browser. Type `{user.` to see your functions and their parameters.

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

## Dangerous Python mode for local testing

Disabled by default. Only enable this on a trusted local installation. **Every user and imported workflow can trigger any approved snippet.** The separate Python process runs with the server account’s permissions and has access to files, environment variables and the network. It is not a security sandbox. Only approve code you have reviewed and would be comfortable running repeatedly. Avoid secrets, side effects and untrusted inputs.

Copy [user/dangerous_python.example.txt](../user/dangerous_python.example.txt) to `user/dangerous_python.txt`. Each line containing just `# %%` starts one approved snippet. Restart ComfyUI after changing the file and refresh the browser. Rename the file and restart to disable. The local file supplies the code. Workflow text must match a listed snippet after trimming and dedenting. No approval list is sent to the browser.

With the example file installed, `{python.eval(2 + 3)}` returns `5`. A triple-backtick block can contain multiple statements, with an optional python or py language label.

~~~~text
```python
import math
radius = 3
round(math.pi * radius ** 2, 2)
```
~~~~

The block returns `28.27`. Use a final expression or assign `result`. Printed output is discarded. Each selected snippet runs in a fresh Python process with isolated startup and site packages disabled. Each prompt allows four runs, three seconds each. Exceptions, timeouts and unapproved snippets produce empty text and a console message. Try `{python.eval(1 / 0)}` with the example file to test error handling. When disabled, the syntax stays literal. Locked previews skip execution.

To register functions from Python, see [Development](development.md#extending-the-function-registry).
